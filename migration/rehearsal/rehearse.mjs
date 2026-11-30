// The same assistants before and after the move, on the same address.
//   node rehearse.mjs http://localhost:3190 before|after DIR
import fs from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Client as Client1 } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as Transport1 } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { authParams, base, Browser, CALLBACK, connect, fields, finish, freeze, linkOn, manage, mcp as rawMcp, ok, post, rows, verifier } from "../../test/lib.mjs";
import { claimToken } from "../transform.mjs";

const [, , , phase, dir] = process.argv;
const seed = JSON.parse(fs.readFileSync(`${dir}/seed.json`));
const STATE = `${dir}/state.json`;
const CALL = "http://localhost:3199/callback";
let n = 0;
const run = Math.floor(Math.random() * 250);
const viaOwnAddress = () => { const ip = `10.${run}.200.${++n}`; return (u, o = {}) => { const h = new Headers(o.headers); h.set("X-Forwarded-For", ip); return fetch(u, { ...o, headers: h }); }; };

/** What an assistant keeps between sessions. Being asked to authorize again is the failure we're looking for. */
class Provider {
  constructor(saved = {}) { Object.assign(this, { info: undefined, saved: undefined, verifier: undefined, asked: 0, url: null }, saved); }
  get redirectUrl() { return CALL; }
  get clientMetadata() { return { client_name: this.label ?? "Assistant", redirect_uris: [CALL], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "mcp" }; }
  clientInformation() { return this.info; }
  saveClientInformation(i) { this.info = i; }
  tokens() { return this.saved; }
  saveTokens(t) { this.saved = t; }
  redirectToAuthorization(u) { this.asked++; this.url = String(u); }
  saveCodeVerifier(v) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
  json() { return { label: this.label, info: this.info, saved: this.saved, verifier: this.verifier }; }
}
const KINDS = { v1: [Client1, Transport1, {}], v2: [Client, StreamableHTTPClientTransport, {}], v2auto: [Client, StreamableHTTPClientTransport, { versionNegotiation: { mode: "auto" } }] };
async function session(kind, provider, use) {
  const [C, T, options] = KINDS[kind];
  const client = new C({ name: `rehearsal-${kind}`, version: "0" }, options);
  await client.connect(new T(new URL(`${base}/mcp/me`), { authProvider: provider, fetch: viaOwnAddress() }));
  try { return await use(client); } finally { await client.close(); }
}
const people = (kind, provider) => session(kind, provider, async (c) => (await c.callTool({ name: "list_my_people", arguments: {} })).structuredContent.people);

/** Ana's browser on the Rails site: sign in by emailed link, then allow. */
const railsFields = (html, marker) => {
  const form = [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.includes(marker)) ?? "";
  return Object.fromEntries([...form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)].map(([i]) => [i.match(/name="([^"]+)"/)?.[1], (i.match(/value="([^"]*)"/)?.[1] ?? "").replaceAll("&amp;", "&")]).filter(([k]) => k));
};
const browsers = {};
async function signedIn(key) {
  if (browsers[key]) return browsers[key];
  const b = browsers[key] = new Browser(), h = { "X-Forwarded-For": `10.${run}.201.${++n}` };
  const page = await b.go("/session/link", { params: { token: seed.signin[key] }, headers: h });
  const done = await b.go("/session/link", { method: "POST", params: railsFields(page.html, "token"), headers: h });
  if (done.status !== 302) throw new Error(`sign-in failed for ${key}: ${done.status}`);
  return b;
}
async function allow(key, url) {
  const b = await signedIn(key), page = await b.go(url.replace(base, ""));
  const res = await b.go("/oauth/authorize", { method: "POST", params: railsFields(page.html, "Allow access") });
  return new URL(res.location).searchParams.get("code");
}
async function connectSdk(key, kind, label) {
  const p = new Provider({ label });
  const [C, T, options] = KINDS[kind];
  const t = new T(new URL(`${base}/mcp/me`), { authProvider: p, fetch: viaOwnAddress() });
  await new C({ name: `rehearsal-${kind}`, version: "0" }, options).connect(t).catch(() => {});
  await t.finishAuth(await allow(key, p.url));
  return p;
}
async function connectRaw(key, label) {
  const reg = await (await viaOwnAddress()(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: label, redirect_uris: [CALLBACK] }) })).json();
  const url = `${base}/oauth/authorize?${new URLSearchParams(authParams(reg.client_id))}`;
  const code = await allow(key, url);
  const t = await (await post("/oauth/token", { grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: reg.client_id, code_verifier: verifier })).json();
  return { cid: reg.client_id, ...t };
}
// Spread over addresses, to stay under Rails' rate limit.
let calls = 0;
const mcp = (token, method, params) => rawMcp(token, method, params, { "X-Forwarded-For": `10.${run}.${Math.floor(++calls / 200)}.1` });
const tool = async (token, name, args = {}) => {
  const r = (await mcp(token, "tools/call", { name, arguments: args })).body.result;
  return { isError: r?.isError, structured: r?.structuredContent, content: r?.content.map((c) => { try { return JSON.parse(c.text); } catch { return c.text; } }) };
};
const refresh = async (cid, rt) => { const r = await post("/oauth/token", { grant_type: "refresh_token", refresh_token: rt, client_id: cid }); return { status: r.status, ...(await r.json()) }; };

const AS_OF = "2026-11-24";
/** Everything the account tools say about every person in a collection. */
async function readings(token) {
  const list = (await tool(token, "list_my_people")).structured;
  const out = { list, each: {} };
  for (const p of list.people) out.each[p.id] = [
    (await tool(token, "get_my_chart", { person_id: p.id })).content,
    (await tool(token, "get_my_dasha_timeline", { person_id: p.id, as_of: AS_OF })).structured,
    (await tool(token, "get_my_transits", { person_id: p.id, on: AS_OF, user_timezone: "Asia/Kolkata" })).structured,
  ];
  return out;
}

if (phase === "before") {
  const s = { providers: {}, raw: {}, readings: {} };
  for (const [name, key, kind] of [["ana_v1", "ana", "v1"], ["ana_v2", "ana", "v2"], ["ben", "ben", "v2auto"], ["gus", "gus", "v1"]]) {
    const p = await connectSdk(key, kind, name);
    const got = await people(kind, p);
    ok(Array.isArray(got) && p.asked === 1, `${name} (${kind}) connects to Rails`, got?.length);
    s.providers[name] = { kind, ...p.json() };
  }
  for (const key of ["cy", "di", "ed"]) { s.raw[key] = await connectRaw(key, key); ok((await mcp(s.raw[key].access_token, "ping")).status === 200, `${key} connects to Rails`); }
  // cy's refresh reply got lost; di's was used; ed disconnected.
  s.raw.cy_new = await refresh(s.raw.cy.cid, s.raw.cy.refresh_token);
  s.raw.di_new = await refresh(s.raw.di.cid, s.raw.di.refresh_token);
  ok((await mcp(s.raw.di_new.access_token, "ping")).status === 200, "di uses the refreshed token");
  const b = await signedIn("ed"), page = await b.go("/settings"), action = page.html.match(/action="(\/settings\/connected_apps\/\d+)"/)?.[1];
  ok((await b.go(action, { method: "POST", params: railsFields(page.html, action) })).status < 400 && (await mcp(s.raw.ed.access_token, "ping")).status === 401, "ed disconnects on Rails");
  // Registered but not yet used, and a connection left half-made.
  const reg = await (await viaOwnAddress()(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Waiting", redirect_uris: [CALLBACK] }) })).json();
  s.waiting = reg.client_id;
  s.halfCode = await allow("ana", `${base}/oauth/authorize?${new URLSearchParams(authParams(reg.client_id))}`);
  for (const u of seed.bulk) s.readings[u.id] = await readings(u.access);
  s.readings.ana = await readings(s.providers.ana_v1.saved.access_token);
  s.guy = { mine: (await readings(seed.direct.guy.access)).list };
  ok(Object.keys(s.readings).length === 26, "recorded every collection");
  fs.writeFileSync(STATE, JSON.stringify(s), { mode: 0o600 });
  finish("before (Rails)");
}

const s = JSON.parse(fs.readFileSync(STATE));
const key = fs.readFileSync(`${dir}/claim.key`, "utf8").trim();
const restore = (name) => new Provider(s.providers[name]), after = {};

// Nobody is asked to reconnect: first with the tokens they hold, then after a refresh.
for (const name of ["ana_v1", "ana_v2", "ben", "gus"]) {
  const p = after[name] = restore(name), { kind } = s.providers[name];
  const first = await people(kind, p).catch((e) => String(e));
  ok(Array.isArray(first) && p.asked === 0, `${name} carries on without reconnecting`, first);
  const held = p.saved.access_token;
  await freeze(Date.now() + 2 * 3600e3);
  const later = await people(kind, p).catch((e) => String(e));
  ok(Array.isArray(later) && p.asked === 0 && p.saved.access_token !== held, `${name} refreshes by itself two hours later`, later);
  await freeze(Date.now() + 30 * 86400e3);
  const month = await people(kind, p).catch((e) => String(e));
  ok(Array.isArray(month) && p.asked === 0, `${name} still connected a month later`, month);
  await freeze();
}
ok((await people("v1", restore("gus")).catch(() => "asked")) === "asked", "a superseded copy of a token is refused");

// Refresh rotation carried across the move.
const r1 = await refresh(s.raw.cy.cid, s.raw.cy.refresh_token);
ok(r1.status === 200 && (await mcp(r1.access_token, "ping")).status === 200, "a lost refresh reply can be retried after the move", r1);
ok((await refresh(s.raw.cy.cid, s.raw.cy.refresh_token)).status === 400, "and the old refresh token then stops");
ok((await refresh(s.raw.di.cid, s.raw.di.refresh_token)).status === 400, "a refresh token used up on Rails stays used up");
ok((await mcp(s.raw.di.access_token, "ping")).status === 401, "so does the access token it replaced");
const r2 = await refresh(s.raw.di.cid, s.raw.di_new.refresh_token);
ok(r2.status === 200 && (await mcp(r2.access_token, "ping")).status === 200, "its replacement refreshes", r2);
ok((await mcp(s.raw.ed.access_token, "ping")).status === 401 && (await refresh(s.raw.ed.cid, s.raw.ed.refresh_token)).status === 400, "a connection ended on Rails stays ended");
ok((await refresh(s.raw.di.cid, s.raw.cy_new.refresh_token)).status === 400, "one app can't refresh another's token");
const half = await post("/oauth/token", { grant_type: "authorization_code", code: s.halfCode, redirect_uri: CALLBACK, client_id: s.waiting, code_verifier: verifier });
ok(half.status === 400, "a half-made connection has to start again");
for (const [k, want] of [["blank_resource", 200], ["empty_resource", 200], ["slash_resource", 200], ["old_audience", 401]]) {
  const r = await mcp(seed.direct[k].access, "ping");
  ok(r.status === want && (want === 200 || r.www.includes("resource_metadata")), `${k} token: ${want}`, r.status);
}
const aged = await refresh(seed.direct_client, seed.direct.old_audience.refresh);
ok(aged.status === 200 && (await mcp(aged.access_token, "ping")).status === 401, "refreshing doesn't change a token's audience");

// The same answers.
const clean = (v) => JSON.stringify(v, (k, x) => (typeof x === "number" ? Number(x.toFixed(6)) : x));
let same = 0; const diff = [];
const compare = (a, b, what) => (clean(a) === clean(b) ? same++ : diff.push([what, clean(a).slice(0, 300), clean(b).slice(0, 300)]));
const alias = (v) => JSON.parse(JSON.stringify(v).replaceAll("Central Time (US & Canada)", "America/Chicago"));
for (const u of seed.bulk) {
  const now = await readings(u.access), then = s.readings[u.id];
  compare(then.list, now.list, `list ${u.id}`);
  for (const id of Object.keys(then.each)) then.each[id].forEach((x, i) => compare(x, now.each[id]?.[i], `chart ${id}.${i}`));
}
const anaToken = after.ana_v1.saved.access_token;
const anaReadings = await readings(anaToken);
{
  compare(alias(s.readings.ana.list), anaReadings.list, "ana's list");
  for (const id of Object.keys(s.readings.ana.each)) s.readings.ana.each[id].forEach((x, i) => compare(alias(x), anaReadings.each[id]?.[i], `ana ${id}.${i}`));
}
ok(!diff.length && same > 900, `every answer is the same as on Rails (${same} compared)`, diff.slice(0, 3));

// Isolation and ids.
const guy = seed.direct.guy.access, others = s.readings[seed.bulk[0].id].list.people[0].id;
for (const t of ["get_my_chart", "get_my_dasha_timeline", "get_my_transits"]) ok((await tool(guy, t, { person_id: others })).isError === true, `${t}: another collection's person is not found`);
ok((await tool(guy, "get_my_chart", { person_id: seed.deleted_person })).isError === true, "a deleted person is not found");
const saved = (await tool(guy, "save_person", { name: "New", date: "1990-03-14", time: "06:40", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata", place: "Pune" })).structured;
ok(saved?.person.id > seed.deleted_person, "new people don't reuse a deleted person's id", saved?.person);
const again = s.guy.mine.people[0];
const dup = (await tool(guy, "save_person", { date: again.birth.date, time: again.birth.time, ...(await rows("SELECT latitude, longitude, timezone FROM charts WHERE id = ?", again.id))[0] })).structured;
ok(dup?.already_saved && dup.person.id === again.id, "a moved chart is still recognised as already saved", dup?.person);

// New connections still work, on an old client id too.
const w = await connect({ cid: s.waiting });
ok(w.access_token && (await tool(w.access_token, "list_my_people")).structured.people.length === 0, "an app registered on Rails can connect a new collection");
ok((await rows("SELECT max(id) m FROM collections"))[0].m > seed.deleted_user, "new collections don't reuse a deleted account's id");

// Claim links.
const mail = JSON.parse(fs.readFileSync(`${dir}/mail.json`));
const claimOf = (k) => claimToken(key, seed.users[k]);
ok(mail.length === seed.bulk.length + 8 && new Set(mail.map((m) => m.to)).size === mail.length, "one claim email per account with charts", mail.length);
ok(["hal", "cy"].every((k) => mail.some((m) => m.to === `${k}@rehearsal.example` && m.text.includes(`/claim#${claimOf(k)}\n`) && m.html.includes(`/claim#${claimOf(k)}"`))), "with the link the Worker accepts");
ok(!mail.some((m) => /^(rev|nobody|gus)@/.test(m.to)), "and none to the reviewer or empty accounts");
const claim = (params, headers = {}) => post("/claim", params, headers);
const hiddenFields = async (r) => fields(await r.text());
const page = await (await fetch(`${base}/claim`)).text();
ok(page.includes("Show my link") && !page.includes(claimOf("hal")), "the claim page only shows a button");
const start = await claim({ token: claimOf("hal"), action: "show" }), shown = await start.text(), link = linkOn(shown);
ok(start.status === 200 && shown.includes("2 charts") && /#[a-z2-9]{26}$/.test(link), "a claim shows a private link");
const opened = await manage(link, "open");
ok(opened.body?.collection.charts.length === 2 && opened.body.collection.apps.length === 0, "which works from then on", opened.status);
ok(linkOn(await (await claim({ token: claimOf("hal"), action: "show" })).text()) === link, "and is the same one next time");
ok((await manage((await (async () => linkOn(await (await claim({ token: claimOf("cy"), action: "show" })).text()))()), "open")).body.collection.charts.length === 2 && (await mcp(r1.access_token, "ping")).status === 200, "claiming leaves connected assistants alone");
const both = await Promise.all([1, 2, 3].map(() => claim({ token: claimOf("hal"), saved: "yes", action: "finish" })));
ok(both.every((r) => r.status === 303 && r.headers.get("location") === link), "pressing Open three times opens it", both.map((r) => r.status));
ok((await claim({ token: claimOf("hal"), action: "show" })).status === 410 && (await manage(link, "open")).status === 200, "then the emailed link stops and the private one carries on");
for (const bad of ["", "nope", claimOf("hal").slice(0, -1), "x".repeat(43)]) ok((await claim({ token: bad, action: "show" })).status === 410, `claim token ${JSON.stringify(bad.slice(0, 6))}… refused`);
ok((await claim({ token: claimOf("di"), action: "show" }, { "Sec-Fetch-Site": "cross-site" })).status === 403, "another site can't submit a claim");
for (const k of ["nobody", "gus", "rev"]) ok((await claim({ token: claimToken(key, seed.users[k]), action: "show" })).status === 410, `no claim for ${k}`);
await freeze(Date.now() + 44 * 86400e3);
ok((await claim({ token: claimOf("di"), action: "show" })).status === 200, "claims outlast the 30 days promised");
await freeze(Date.now() + 46 * 86400e3);
ok((await claim({ token: claimOf("di"), action: "show" })).status === 410, "then end");
await freeze();
ok((await (await fetch(`${base}/__cron`)).text()) === "ok" && (await rows("SELECT count(*) n FROM oauth_clients"))[0].n > 5, "the daily clean-up keeps moved clients");
ok((await rows("SELECT count(*) n FROM collections WHERE id = ?", seed.users.gus))[0].n === 1, "and a connected, empty collection");

await freeze(Date.now() + 200 * 86400e3);
await fetch(`${base}/__cron`);
ok((await rows("SELECT count(*) n FROM collections WHERE id IN (?, ?)", seed.users.hal, seed.users.guy))[0].n === 2 && (await rows("SELECT count(*) n FROM collections WHERE id = ?", seed.users.fay))[0].n === 1, "claimed or connected collections are kept");
await freeze();

// Reviewer and leftovers.
const b = new Browser(), rp = await b.go("/reviewer_session/new");
const signed = await b.go("/reviewer_session", { method: "POST", params: { ...fields(rp.html), email_address: "rev@rehearsal.example", reviewer_password: "rehearsal-only-password" } });
ok(signed.html.includes("Signed in as reviewer"), "the reviewer's password still works");
const dump = JSON.stringify(await Promise.all(["collections", "charts", "oauth_clients", "oauth_grants", "oauth_tokens", "one_time_links", "tool_call_counts", "reviewers"].map((t) => rows(`SELECT * FROM ${t}`))));
ok((dump.match(/@rehearsal\.example/g) ?? []).length === 1, "no email came across except the reviewer's");
ok(![seed.direct.guy.access, seed.direct.guy.refresh, s.raw.cy.refresh_token, claimOf("ben")].some((t) => dump.includes(t)), "no token or claim is stored readable");
ok((await rows("SELECT sum(calls) n FROM tool_call_counts"))[0].n >= 1235, "usage totals came across");
finish("after (Worker)");
