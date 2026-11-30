import crypto from "node:crypto";
import fs from "node:fs";
export const base = process.argv[2] ?? "http://localhost:8799";
export const origin = new URL(base).origin;
let pass = 0; const fails = [];
export const ok = (cond, name, detail = "") => { if (cond) pass++; else { fails.push(name); console.log(`✗ ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`.slice(0, 700)); } return !!cond; };
export const finish = (label) => { console.log(`${label}: ${pass} passed, ${fails.length} failed`); process.exit(fails.length ? 1 : 0); };
export const golden = (f) => JSON.parse(fs.readFileSync(new URL(`../goldens/${f}`, import.meta.url)));
export const sql = async (q, ...args) => (await (await fetch(`${base}/__sql`, { method: "POST", body: JSON.stringify({ sql: q, args }) })).json());
export const rows = async (q, ...args) => (await sql(q, ...args)).results;
export const freeze = (ms) => fetch(`${base}/__now?ms=${ms ?? ""}`);
export const verifier = "v".repeat(64);
export const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
export const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

export const post = (path, params, headers = {}) => fetch(base + path, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(params) });
export const register = async (body = { client_name: "Claude", redirect_uris: [CALLBACK] }) => (await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json()).client_id;
export const authParams = (cid, o = {}) => Object.fromEntries(Object.entries({ client_id: cid, redirect_uri: CALLBACK, response_type: "code", scope: "mcp", state: "st", code_challenge: challenge, code_challenge_method: "S256", resource: `${origin}/mcp/me`, ...o }).filter(([, v]) => v != null));

/** A browser with a cookie jar. */
export class Browser {
  cookies = new Map();
  async go(path, { method = "GET", params, headers = {} } = {}) {
    const url = new URL(path, base);
    if (method === "GET" && params) url.search = new URLSearchParams(params);
    const res = await fetch(url, { method, redirect: "manual", headers: { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...(method === "POST" && { "Content-Type": "application/x-www-form-urlencoded" }), ...headers }, body: method === "POST" ? new URLSearchParams(params) : undefined });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); this.cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
    return { status: res.status, headers: res.headers, location: res.headers.get("location"), html: await res.text() };
  }
}
const unescape = (s) => s.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
/** Hidden fields of the first form on a page. */
export const fields = (html) => Object.fromEntries([...(html.match(/<form[\s\S]*?<\/form>/)?.[0] ?? "").matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], unescape(m[2])]));
export const linkOn = (html) => unescape(html.match(/id="private-link"[^>]*/)?.[0] ?? html.match(/value="([^"]*#[^"]*)"/)?.[0] ?? "") && unescape(html.match(/value="([^"]*\/c\/[^"]*#[^"]*)"/)[1]);

/** Connects an assistant. Returns its tokens and the collection's link. */
export async function connect({ link, cid, resource } = {}) {
  const b = new Browser();
  cid ??= await register();
  const page = await b.go("/oauth/authorize", { params: authParams(cid, resource !== undefined ? { resource } : {}) });
  const f = fields(page.html);
  let res;
  if (link) res = await b.go("/oauth/authorize", { method: "POST", params: { ...f, action: "link", link } });
  else {
    const save = await b.go("/oauth/authorize", { method: "POST", params: { ...f, action: "start" } });
    link = linkOn(save.html);
    res = await b.go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), saved: "yes", action: "create" } });
  }
  const code = res.location && new URL(res.location).searchParams.get("code");
  const t = code && await (await post("/oauth/token", { grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: cid, code_verifier: verifier })).json();
  return { cid, link, res, code, ...t };
}

export const mcp = async (token, method, params, headers = {}) => {
  const r = await fetch(`${base}/mcp/me`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token && { Authorization: `Bearer ${token}` }), ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const t = await r.text(); let body; try { body = JSON.parse(t); } catch { body = t; }
  return { status: r.status, www: r.headers.get("www-authenticate"), body };
};
export const tool = async (token, name, args = {}) => {
  const r = await mcp(token, "tools/call", { name, arguments: args });
  return { status: r.status, isError: r.body.result?.isError, content: r.body.result?.content.map((c) => { try { return JSON.parse(c.text); } catch { return c.text; } }), structured: r.body.result?.structuredContent, error: r.body.error };
};
export const manage = async (link, action, extra = {}, headers = {}) => {
  const u = new URL(link);
  const r = await fetch(`${base}${u.pathname}/manage`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ secret: u.hash.slice(1), action, ...extra }) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
export const PUNE = { date: "1990-03-14", time: "06:40", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata", place: "Pune, India" };
export const MUMBAI = { date: "1990-03-15", time: "06:30", latitude: 19.076, longitude: 72.8777, timezone: "Asia/Kolkata", place: "Mumbai, India" };
