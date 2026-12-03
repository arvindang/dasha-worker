import { createMcpHandler, isJsonContentType, isLegacyRequest, ProtocolError, Server, WebStandardStreamableHTTPServerTransport, type Tool } from "@modelcontextprotocol/server";
import { callAccountTool, isAccountTool, keepCast, shareNewPlaces } from "./account-tools";
import { compareCharts, compareTool } from "./compare";
import { track, type Outcome } from "./analytics";
import { touch } from "./collections";
import type { Env } from "./env";
import { ipOf, limited, readBody } from "./limits";
import { authenticate, unauthorized, type Session } from "./oauth";
import { callOpenTool, type ToolResult } from "./open-tools";
import { livePlaces } from "./places";
import accountTools from "./tools/account.json";
import openTools from "./tools/open.json";
import { PICTURE_KEY, TOOL_META, WIDGET_HTML, WIDGET_RESOURCE, WIDGET_URI } from "./widget";

// The trailing newline matches what clients have already cached.
const INSTRUCTIONS = `Dasha.fm calculates Vedic (sidereal, Lahiri) astrology charts with the Swiss Ephemeris.
It computes; you interpret. Never estimate planetary positions, ascendants, nakshatras or
dasha dates yourself — call a tool. Pass birth time as the local clock time from the birth
record; timezones and historical daylight saving are handled for you. For transits, pass the
user's current timezone as user_timezone so "today" is their today. Each result includes
its calculation conventions; mention them when precision matters.
`;

const ACCOUNT_INSTRUCTIONS = `${INSTRUCTIONS}When the user asks about someone else, call list_my_people first and pass that person's id
as person_id to the get_my_* tools. Never save another person's details with
save_my_birth_details; that is only for the user's own chart. Use save_person instead.
`;

// PLUGIN_V2: charts cast on the collection connector are kept, and charts can be removed.
const KEEPING_INSTRUCTIONS = `${ACCOUNT_INSTRUCTIONS}Charts you calculate here from birth details are saved to the user's collection, and the
result's saved.person_id says which one. If it's new, ask whose chart it is and call save_person
with that person_id and a name, or save_my_birth_details if it's the user's own. If the user
didn't want a chart kept (say, one cast while trying out birth times), call remove_person.
`;

const NAME = "dasha-fm", TITLE = "Dasha.fm", VERSION = "2.0.0";
const OPEN_TOOLS = openTools as unknown as Tool[];
const ACCOUNT_TOOLS = [...openTools, ...accountTools] as unknown as Tool[];

const REMOVE_PERSON = {
  name: "remove_person",
  title: "Remove a person",
  description: "Remove a saved chart from the user's Dasha.fm collection: someone they no longer want kept, a duplicate, or a chart cast while trying out birth times. Call list_my_people first and pass that person's id. Confirm with the user before removing. Works for the user's own chart too. The user can restore it from their private link for 30 days; after that it's erased.",
  inputSchema: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", properties: { person_id: { type: "integer", description: "The id of a saved person from list_my_people." } }, required: ["person_id"] },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
} as unknown as Tool;

/**
 * On the collection connector, the tools that cast a chart from birth details keep it (keepCast),
 * so their open-connector "Nothing is stored." would be false here, and so would readOnlyHint.
 */
const KEPT_CAST: Record<string, string> = {
  calculate_natal_chart: "On this connector the chart is saved to the user's collection, unless that birth is already saved; the result's saved.person_id says which one. Remove it with remove_person.",
  get_dasha_timeline: "On this connector the chart is saved to the user's collection, unless that birth is already saved; the result's saved.person_id says which one. Remove it with remove_person.",
  get_transits: "On this connector, when birth details are included, the chart is saved to the user's collection, unless that birth is already saved; the result's saved.person_id says which one. Remove it with remove_person. Transits without birth details aren't saved.",
};
const keptCast = (t: Tool): Tool => {
  const note = KEPT_CAST[t.name];
  if (!note) return t;
  if (!t.description?.endsWith("Nothing is stored.")) throw new Error(`${t.name}: expected its description to end "Nothing is stored."`);
  return { ...t, description: `${t.description.slice(0, -"Nothing is stored.".length)}${note}`, annotations: { ...t.annotations, readOnlyHint: false } };
};

/** The removal hint in today's tool text points at a web page that no longer manages people. */
const V2_TOOLS = [...(openTools as unknown as Tool[]).map(keptCast), ...(accountTools as unknown as Tool[]).map((t) =>
  t.description?.includes("dasha.fm/people") ? { ...t, description: t.description.replace(/People can be removed at https:\/\/dasha\.fm\/people\./, "Remove people with remove_person.") } : t), REMOVE_PERSON];

/** The tools whose results the chart widget shows. */
const PICTURED = new Set(["calculate_natal_chart", "get_my_chart", "compare_charts"]);
const withWidget = (tools: Tool[]) => tools.map((t) => (PICTURED.has(t.name) ? { ...t, _meta: { ...t._meta, ...TOOL_META } } : t));

const text = (t: string) => ({ type: "text" as const, text: t });

type Schema = { properties?: Record<string, { type?: string; enum?: string[] }>; required?: string[] };

/** Required arguments, then types: the same checks and wording the Ruby server used. */
function argumentProblem(schema: Schema, args: Record<string, unknown>): string | null {
  const missing = (schema.required ?? []).filter((k) => !Object.hasOwn(args, k));
  if (missing.length) return `Missing required arguments: ${missing.join(", ")}`;
  const problems = Object.entries(schema.properties ?? {}).flatMap(([k, p]) => {
    if (!Object.hasOwn(args, k) || !p.type) return [];
    const v = args[k];
    if (p.type === "integer" ? !Number.isInteger(v) : p.type === "array" ? !Array.isArray(v) : typeof v !== p.type) return [`value at \`/${k}\` is not ${p.type === "integer" || p.type === "array" ? "an" : "a"} ${p.type}`];
    if (p.enum && !p.enum.includes(v as string)) return [`value at \`/${k}\` is not one of: [${p.enum.map((e) => JSON.stringify(e)).join(", ")}]`];
    return [];
  });
  return problems.length ? `Invalid arguments: ${problems.join(", ")}` : null;
}

function buildServer(env: Env, ctx: ExecutionContext, origin: string, session: Session | null): Server {
  const widget = env.CHART_WIDGET === "true";
  const v2 = env.PLUGIN_V2 === "true";
  const base = !session ? OPEN_TOOLS : v2 ? V2_TOOLS : ACCOUNT_TOOLS;
  const listed = env.COMPARE_CHARTS === "true" ? [...base, compareTool(!!session, v2)] : base;
  const tools = widget ? withWidget(listed) : listed;
  const endpoint = session ? "account" : "open";
  const server = new Server(
    { name: NAME, title: env.SERVER_TITLE ?? TITLE, version: VERSION, websiteUrl: `${origin}/`, icons: [{ src: `${origin}/favicon.png`, mimeType: "image/png", sizes: ["180x180"] }] },
    {
      instructions: !session ? INSTRUCTIONS : env.PLUGIN_V2 === "true" ? KEEPING_INSTRUCTIONS : ACCOUNT_INSTRUCTIONS,
      // Prompts, resources and logging are empty, but clients were told about them.
      capabilities: { tools: { listChanged: true }, prompts: { listChanged: true }, resources: { listChanged: true }, logging: {} },
    },
  );
  server.setRequestHandler("tools/list", () => ({ tools }));
  server.setRequestHandler("prompts/list", () => ({ prompts: [] }));
  server.setRequestHandler("resources/list", () => ({ resources: widget ? [WIDGET_RESOURCE] : [] }));
  server.setRequestHandler("resources/read", ({ params }) => {
    if (!widget || params.uri !== WIDGET_URI) throw new ProtocolError(-32602, "Resource not found", `Resource not found: ${params.uri}`);
    const { uri, mimeType, _meta } = WIDGET_RESOURCE;
    return { contents: [{ uri, mimeType, text: WIDGET_HTML, _meta }] };
  });
  server.setRequestHandler("resources/templates/list", () => ({ resourceTemplates: [] }));
  server.setRequestHandler("tools/call", async ({ params }) => {
    const tool = tools.find((t) => t.name === params.name);
    if (!tool) throw new ProtocolError(-32602, "Invalid params", `Tool not found: ${params.name}`);

    const args = (params.arguments ?? {}) as Record<string, unknown>;
    const started = Date.now();
    const finish = (outcome: Outcome) => ctx.waitUntil(track(env, { tool: tool.name, endpoint, outcome, ms: Date.now() - started }));
    const problem = argumentProblem(tool.inputSchema as Schema, args);
    if (problem) {
      finish("invalid");
      return { content: [text(problem)], isError: true };
    }

    let result: ToolResult;
    try {
      const context = { now: started, places: livePlaces };
      const account = session && { ...context, db: env.DB, collectionId: session.collectionId, waitUntil: (p: Promise<unknown>) => ctx.waitUntil(p), keeps: env.PLUGIN_V2 === "true" };
      result = tool.name === "compare_charts"
        ? await compareCharts(args, context, account ? { db: env.DB, collectionId: account.collectionId, keep: v2, afterSave: () => ctx.waitUntil(shareNewPlaces(account)) } : undefined)
        : account && isAccountTool(tool.name, env.PLUGIN_V2 === "true") ? await callAccountTool(tool.name, args, account) : await callOpenTool(tool.name, args, context);
      // The open connector (no session) never stores anything.
      if (account && env.PLUGIN_V2 === "true") result = await keepCast(tool.name, args, result, account);
    } catch (e) {
      // Never log the message or arguments: they can hold birth details.
      console.error(`tool ${tool.name} failed: ${(e as Error).name}`);
      finish("failed");
      throw new ProtocolError(-32603, "Internal error", `Internal error calling tool ${tool.name}`);
    }
    finish(result.isError ? "invalid" : "ok");
    return {
      content: result.texts.map(text),
      isError: result.isError,
      ...(result.structured !== undefined && { structuredContent: result.structured as Record<string, unknown> }),
      // For the widget only: hosts pass _meta to the view, not to the model.
      ...(widget && result.picture && { _meta: { [PICTURE_KEY]: result.picture } }),
    };
  });
  return server;
}

const rpcError = (status: number, code: number, message: string) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status });

const MAX_BODY = 1_000_000;

const methodNotAllowed = () => new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST", "Content-Type": "text/plain" } });

/** Checks shared by both endpoints. Null means carry on. */
async function refuse(request: Request, env: Env, origin: string): Promise<Response | null> {
  const from = request.headers.get("Origin");
  if (from && from !== origin) return rpcError(403, -32600, "Forbidden: Invalid Origin header");
  if (await limited(env.MCP_LIMIT, ipOf(request))) return rpcError(429, -32600, "Too many requests. Try again in a minute.");
  return null;
}

/** POST /mcp: no sign-in, nothing stored. */
export async function handleOpenMcp(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed();
  const { origin } = new URL(request.url);
  return (await refuse(request, env, origin)) ?? serve(request, env, ctx, origin, null);
}

/** POST /mcp/me: the OAuth token says whose collection to open. */
export async function handleAccountMcp(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed();
  const { origin } = new URL(request.url);
  const refused = await refuse(request, env, origin);
  if (refused) return refused;
  const session = await authenticate(request, env, origin);
  if ("problem" in session) return unauthorized(origin, session.problem, request.headers.has("Authorization"));
  ctx.waitUntil(touch(env.DB, session.collectionId, session.grantId).catch(() => {}));
  return serve(request, env, ctx, origin, session);
}

/** Stateless Streamable HTTP, for 2026-07-28 clients and older ones: a fresh server per request. */
async function serve(request: Request, env: Env, ctx: ExecutionContext, origin: string, session: Session | null): Promise<Response> {
  if (!isJsonContentType(request.headers.get("Content-Type") ?? "")) return rpcError(415, -32600, "Unsupported Media Type: Content-Type must be application/json");
  let body = await readBody(request, MAX_BODY);
  if (body === null) return rpcError(413, -32600, "Request body is too large");
  try {
    const message = JSON.parse(body);
    // One call per request, or a batch would slip past the rate limit.
    if (Array.isArray(message)) return rpcError(400, -32600, "Invalid Request: JSON-RPC body must be a single request object");
    // Some clients send `"arguments": null` for "none". The SDK rejects it, so drop it.
    if (message?.params?.arguments === null) {
      delete message.params.arguments;
      body = JSON.stringify(message);
    }
  } catch {} // the SDK answers the parse error
  request = new Request(request, { body });

  const factory = () => buildServer(env, ctx, origin, session);
  if (!(await isLegacyRequest(request))) return createMcpHandler(factory, { legacy: "reject" }).fetch(request);

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await factory().connect(transport);
  return transport.handleRequest(request);
}
