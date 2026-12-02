// The real Worker with Photon and Open-Meteo mocked, so tests never hit the network.
import app from "../src/index";
import type { Env } from "../src/env";

const calls: string[] = [];
const feature = (name: string, state: string | undefined, country: string, lat: number, lon: number) => ({ properties: { name, state, country }, geometry: { coordinates: [lon, lat] } });
const FEATURES: Record<string, unknown[]> = {
  "pune, india": [feature("Pune", "Maharashtra", "India", 18.52043, 73.85674)],
  pune: [feature("Pune", "Maharashtra", "India", 18.52043, 73.85674)],
  springfield: [feature("Springfield", "Illinois", "United States", 39.799, -89.644), feature("Springfield", "Missouri", "United States", 37.2082, -93.2923), feature("Springfield", "Oregon", "United States", 44.0462, -123.022), feature("Springfield", "Ohio", "United States", 39.9, -83.8)],
  "no state": [feature("Singapore", undefined, "Singapore", 1.2833, 103.85)],
  "no zone": [feature("Nowhere", "Sea", "Ocean", 89.9, 0)],
};
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  calls.push(url.hostname);
  if (url.hostname === "photon.komoot.io" && url.pathname === "/reverse") {
    const lat = Number(url.searchParams.get("lat"));
    return Response.json({ features: lat > 89 ? [] : [lat > 50 ? feature("London", "England", "United Kingdom", 51.5, -0.13) : lat > 18.8 ? feature("Mumbai", "Maharashtra", "India", 19, 72.9) : feature("Pune", "Maharashtra", "India", 18.5, 73.9)] });
  }
  if (url.hostname === "photon.komoot.io") {
    const q = url.searchParams.get("q")!.trim().toLowerCase();
    if (q === "down") return new Response("nope", { status: 503 });
    if (q === "garbage") return new Response("<html>");
    if (q === "timeout") throw new DOMException("t", "TimeoutError");
    return Response.json({ features: FEATURES[q] ?? [] });
  }
  if (url.hostname === "api.open-meteo.com") {
    const lat = Number(url.searchParams.get("latitude")), lon = Number(url.searchParams.get("longitude"));
    if (lat > 89) return Response.json({ timezone: "Not/AZone" });
    return Response.json({ timezone: lon > 100 ? "Asia/Singapore" : lon > 0 ? "Asia/Kolkata" : lon < -100 ? "America/Los_Angeles" : "America/Chicago" });
  }
  throw new Error(`unexpected fetch to ${url.hostname}`);
}) as typeof fetch;

const points: unknown[] = [];
const realNow = Date.now.bind(Date);
let frozen: number | null = null, closed: string | undefined, plugin2: string | undefined, widget: string | undefined, compare: string | undefined;
Date.now = () => frozen ?? realNow();

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url);
    if (pathname === "/__now") { frozen = Number(new URL(request.url).searchParams.get("ms")) || null; return new Response("ok"); }
    if (pathname === "/__closed") { closed = new URL(request.url).searchParams.get("key") || undefined; return new Response("ok"); }
    if (pathname === "/__plugin2") { plugin2 = new URL(request.url).searchParams.get("on") ?? undefined; return new Response("ok"); }
    if (pathname === "/__widget") { widget = new URL(request.url).searchParams.get("on") ?? undefined; return new Response("ok"); }
    if (pathname === "/__compare") { compare = new URL(request.url).searchParams.get("on") ?? undefined; return new Response("ok"); }
    if (pathname === "/__sql") return request.json<{ sql: string; args: unknown[] }>().then(async ({ sql, args }) => Response.json(await env.DB.prepare(sql).bind(...(args ?? [])).all().catch((e) => ({ error: String(e) }))));
    if (pathname === "/__as") return app.fetch!(new Request(new URL(request.url).searchParams.get("u")!, { redirect: "manual" }) as never, env, ctx).then((r) => Response.json({ status: r.status, location: r.headers.get("location"), hsts: r.headers.get("strict-transport-security") }));
    if (pathname === "/__cron") return Promise.resolve(app.scheduled!({} as never, env)).then(() => new Response("ok"));
    if (pathname === "/__test") return Response.json({ calls, points });
    const EVENTS = { writeDataPoint: (p: unknown) => void points.push(p) } as unknown as AnalyticsEngineDataset;
    return app.fetch!(request as never, { ...env, EVENTS, CLOSED_KEY: closed, PLUGIN_V2: plugin2, CHART_WIDGET: widget, COMPARE_CHARTS: compare }, ctx);
  },
};
