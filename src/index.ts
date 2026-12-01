import { KEEP_DELETED } from "./collections";
import type { Env } from "./env";
import { handleAccountMcp, handleOpenMcp } from "./mcp";
import { authorizationServerMetadata, cleanUp, protectedResourceMetadata, register, revoke, token } from "./oauth";
import { collectionPage, manage } from "./web/collection";
import { claim } from "./web/claim";
import { authorize, reviewerSignIn } from "./web/connect";
import { sitePage } from "./web/site";

const notAllowed = (allow: string) => new Response("Method Not Allowed", { status: 405, headers: { Allow: allow } });
const post = (request: Request, handle: () => Promise<Response>) => (request.method === "POST" ? handle() : notAllowed("POST"));

/** The bare # drops any secret after a mistyped private link. */
const home = () => new Response(null, { status: 302, headers: { Location: "/#", "Cache-Control": "no-store" } });

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url), path = url.pathname;
  if (url.hostname.endsWith("dasha.fm") && (url.protocol === "http:" || url.hostname === "www.dasha.fm")) {
    url.protocol = "https:";
    if (url.hostname === "www.dasha.fm") url.hostname = "dasha.fm";
    return new Response(null, { status: 301, headers: { Location: url.toString() } });
  }

  // The move is checked at the real address before anyone else gets in, while it can still be undone.
  if (env.CLOSED_KEY && request.headers.get("X-Dasha-Check") !== env.CLOSED_KEY) {
    return new Response("Dasha.fm is moving. Please try again in a few minutes.", { status: 503, headers: { "Retry-After": "120", "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
  }

  switch (path) {
    case "/mcp": return handleOpenMcp(request, env, ctx);
    case "/mcp/me": return handleAccountMcp(request, env, ctx);
    case "/oauth/authorize": return authorize(request, env);
    case "/oauth/token": return post(request, () => token(request, env));
    case "/oauth/revoke": return post(request, () => revoke(request, env));
    case "/oauth/register": return post(request, () => register(request, env));
    case "/reviewer_session/new": case "/reviewer_session": return reviewerSignIn(request, env);
    case "/claim": return claim(request, env);
    case "/up": return new Response("ok");
  }

  if (path.startsWith("/.well-known/")) {
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
    switch (path) {
      case "/.well-known/oauth-protected-resource": case "/.well-known/oauth-protected-resource/mcp/me": return json(protectedResourceMetadata(url.origin));
      case "/.well-known/oauth-authorization-server": return json(authorizationServerMetadata(url.origin));
      case "/.well-known/openid-configuration": return json({ error: "not_found" }, 404);
      // Public proof of domain ownership for the OpenAI plugin, not a secret.
      case "/.well-known/openai-apps-challenge": return new Response("iDZVxG4A7LhKtBHAxDE-h50juQoEbG24nw6fgvpnaIw", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
  }

  const c = path.match(/^\/c\/([a-z0-9]+)(\/manage)?\/?$/i);
  if (c?.[2]) return manage(request, env, c[1].toLowerCase());
  if (request.method !== "GET" && request.method !== "HEAD") return home();
  if (c) return collectionPage(request, env, c[1].toLowerCase());

  const page = sitePage(url, env.ANALYTICS_TOKEN, env.PLUGIN_V2 === "true");
  if (page) return page;
  const asset = await env.ASSETS.fetch(request);
  // Unknown addresses go home.
  return asset.status === 404 ? home() : asset;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    try {
      const res = await route(request, env, ctx);
      if (!request.url.startsWith("https:") && env.NOINDEX !== "true") return res;
      const out = new Response(res.body, res);
      if (request.url.startsWith("https:")) out.headers.set("Strict-Transport-Security", "max-age=31536000");
      if (env.NOINDEX === "true") out.headers.set("X-Robots-Tag", "noindex, nofollow");
      return out;
    } catch (e) {
      // The name only: messages can quote what someone sent.
      console.error(`${request.method} ${new URL(request.url).pathname.replace(/^\/c\/.*/i, "/c/…")} failed: ${(e as Error).name}`);
      return new Response("Something went wrong. Please try again.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
  },
  async scheduled(_event, env) {
    if (env.CLOSED_KEY) return;
    await cleanUp(env.DB, KEEP_DELETED);
  },
} satisfies ExportedHandler<Env>;
