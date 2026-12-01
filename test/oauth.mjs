// OAuth against Doorkeeper's captured behaviour, then the connect pages.
import { authParams, base, Browser, CALLBACK, challenge, connect, fields, finish, freeze, golden, linkOn, mcp, ok, origin, post, register, rows, sql, tool, verifier, PUNE } from "./lib.mjs";
const want = golden("oauth.json");
const body = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const scrub = (b) => b && typeof b === "object" ? Object.fromEntries(Object.entries(b).map(([k, v]) => [k, /token$|client_id|issued_at|created_at/.test(k) && k !== "token_type" ? `<${k}>` : v])) : b;
const check = async (key, r) => {
  const b = await body(r), w = want[key];
  ok(r.status === w.status && JSON.stringify(scrub(b)) === JSON.stringify(w.body) && (r.headers.get("www-authenticate") ?? null) === (w.www ?? null), key, { want: [w.status, w.body, w.www], got: [r.status, scrub(b), r.headers.get("www-authenticate")] });
  return b;
};
const reg = (b, raw) => fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: raw ?? JSON.stringify(b) });

const manage0 = async (link) => (await (await import("./lib.mjs")).manage(link, "open")).body.collection.apps;
// Registration
await check("register.ok", await reg({ client_name: "Claude", redirect_uris: [CALLBACK] }));
await check("register.two", await reg({ redirect_uris: ["http://localhost:3000/cb", "https://a.example/cb"], application_type: "native" }));
for (const [k, b, raw] of [["no_uris", { client_name: "x" }], ["http", { redirect_uris: ["http://evil.example/cb"] }], ["js", { redirect_uris: ["javascript:alert(1)"] }], ["bad_json", null, "{nope"], ["fragment", { redirect_uris: ["https://a.example/cb#frag"] }], ["string", { redirect_uris: "https://a.example/cb" }], ["loopback", { redirect_uris: ["http://127.0.0.1:99/cb"] }]]) await check(`register.${k}`, await reg(b, raw));
for (const bad of ["https://user:pw@a.example/cb", "data:text/html,x", "https://a.example/ b", 5]) ok((await reg({ redirect_uris: [bad] })).status === 400, `register refuses ${bad}`);

// Tokens
const cid = await register(), otherCid = await register();
const { collection_id: col } = (await connect(), (await rows("SELECT id collection_id FROM collections ORDER BY id DESC LIMIT 1"))[0]);
const newCode = async (o = {}) => {
  const c = await connectCode(o.cid ?? cid); return c;
};
async function connectCode(client) {
  const b = new Browser(); const p = await b.go("/oauth/authorize", { params: authParams(client) });
  const s = await b.go("/oauth/authorize", { method: "POST", params: { ...fields(p.html), action: "start" } });
  const r = await b.go("/oauth/authorize", { method: "POST", params: { ...fields(s.html), saved: "yes", action: "create" } });
  return new URL(r.location).searchParams.get("code");
}
const good = { grant_type: "authorization_code", redirect_uri: CALLBACK, client_id: cid, code_verifier: verifier };
const without = (k) => Object.fromEntries(Object.entries(good).filter(([x]) => x !== k));
const code = await newCode();
const t1 = await check("token.ok", await post("/oauth/token", { ...good, code }));
await check("token.reuse", await post("/oauth/token", { ...good, code }));
await check("token.unknown_code", await post("/oauth/token", { ...good, code: "nope" }));
const wrong = await post("/oauth/token", { ...good, code: await newCode(), code_verifier: "w".repeat(64) });
ok(wrong.status === 400 && (await wrong.json()).error === "invalid_grant", "a wrong PKCE verifier is refused (Rails accepted it)");
await check("token.no_verifier", await post("/oauth/token", { ...without("code_verifier"), code: await newCode() }));
await check("token.bad_redirect", await post("/oauth/token", { ...good, code: await newCode(), redirect_uri: "https://claude.ai/other" }));
await check("token.no_redirect", await post("/oauth/token", { ...without("redirect_uri"), code: await newCode() }));
await check("token.bad_client", await post("/oauth/token", { ...good, code: await newCode(), client_id: "nope" }));
await check("token.other_client", await post("/oauth/token", { ...good, code: await newCode(), client_id: otherCid }));
await check("token.no_client", await post("/oauth/token", { ...without("client_id"), code: await newCode() }));
await check("token.no_code", await post("/oauth/token", good));
await check("token.empty", await post("/oauth/token", {}));
await check("token.bad_grant_type", await post("/oauth/token", { ...good, grant_type: "password" }));
const late = await newCode(); await freeze(Date.now() + 11 * 60e3); await check("token.expired_code", await post("/oauth/token", { ...good, code: late })); await freeze();
const raced = await newCode(); const race = await Promise.all([1, 2, 3, 4].map(() => post("/oauth/token", { ...good, code: raced })));
ok(race.filter((r) => r.status === 200).length === 1, "a code redeemed four times at once works once", race.map((r) => r.status));
const basicCode = await newCode();
ok((await post("/oauth/token", { ...without("client_id"), code: basicCode }, { Authorization: `Basic ${Buffer.from(`${cid}:`).toString("base64")}` })).status === 200, "client id in a Basic header works");
ok((await fetch(`${base}/oauth/token`)).status === 405, "GET /oauth/token is a 405");

// Refresh rotation
const rf = (rt, o = {}) => post("/oauth/token", { grant_type: "refresh_token", refresh_token: rt, client_id: cid, ...o });
const me = async (t) => (await mcp(t, "ping")).status;
const t2 = await check("refresh.ok", await rf(t1.refresh_token));
const t2b = await check("refresh.retry_before_use", await rf(t1.refresh_token));
ok(await me(t1.access_token) === want["seq.t1_before_use"], "old access token works until the new one is used");
ok(await me(t2.access_token) === want["seq.t2_use"], "new access token works");
ok(await me(t1.access_token) === want["seq.t1_after_use"], "old access token stops after that");
ok(await me(t2b.access_token) === want["seq.t2b_use"], "a second retry's token still works");
await check("refresh.after_use", await rf(t1.refresh_token));
await check("refresh.unknown", await rf("nope"));
await check("refresh.other_client", await rf(t2.refresh_token, { client_id: otherCid }));
await check("refresh.scope_up", await rf(t2.refresh_token, { scope: "mcp admin" }));
await check("refresh.missing", await post("/oauth/token", { grant_type: "refresh_token", client_id: cid }));
ok((await post("/oauth/token", { grant_type: "refresh_token", refresh_token: t2.refresh_token })).status === 400, "refresh without a client is refused");
await check("revoke.ok", await post("/oauth/revoke", { token: t2.access_token, client_id: cid }));
ok(await me(t2.access_token) === want["seq.revoked"], "revoked token is a 401");
await check("refresh.after_revoke", await rf(t2.refresh_token));
await check("revoke.unknown", await post("/oauth/revoke", { token: "nope", client_id: cid }));
await check("revoke.no_client", await post("/oauth/revoke", { token: "nope" }));
await post("/oauth/revoke", { token: t2b.access_token, client_id: otherCid });
ok(await me(t2b.access_token) === 200, "one client can't revoke another's token");
await freeze(Date.now() + 2 * 3600e3); ok(await me(t2b.access_token) === want["seq.expired_access"], "expired access token is a 401"); await freeze();
await check("refresh.after_access_expiry", await rf(t2b.refresh_token));

// Retries and chains
const many = await connect(); let last; for (let i = 0; i < 12; i++) last = await (await post("/oauth/token", { grant_type: "refresh_token", refresh_token: many.refresh_token, client_id: many.cid })).json();
ok((await rows("SELECT count(*) n FROM oauth_tokens WHERE previous_refresh_hash IS NOT NULL AND grant_id = (SELECT max(grant_id) FROM oauth_tokens)"))[0].n === 5 && await me(last.access_token) === 200, "unused retries are capped, and the newest works");
const ch = await connect(), r1 = await (await post("/oauth/token", { grant_type: "refresh_token", refresh_token: ch.refresh_token, client_id: ch.cid })).json(), r2 = await (await post("/oauth/token", { grant_type: "refresh_token", refresh_token: r1.refresh_token, client_id: ch.cid })).json();
await me(r2.access_token); ok((await post("/oauth/token", { grant_type: "refresh_token", refresh_token: ch.refresh_token, client_id: ch.cid })).status === 400 && (await post("/oauth/token", { grant_type: "refresh_token", refresh_token: r1.refresh_token, client_id: ch.cid })).status === 400, "using a token retires every earlier one");
const rv = await connect(), n1 = await (await post("/oauth/token", { grant_type: "refresh_token", refresh_token: rv.refresh_token, client_id: rv.cid })).json();
await post("/oauth/revoke", { token: n1.refresh_token, client_id: rv.cid }); ok((await post("/oauth/token", { grant_type: "refresh_token", refresh_token: rv.refresh_token, client_id: rv.cid })).status === 400 && (await manage0(rv.link)).length === 0, "revoking the newest token ends the connection and clears it from Manage");
ok((await post("/oauth/token", { ...good, code: "x".repeat(40_000) })).status === 400, "oversized token requests are refused");
const bidi = await (await reg({ client_name: "Claude\u202Eedualc\u0000", redirect_uris: [CALLBACK] })).json(); ok(!/\p{C}/u.test(bidi.client_name), "control and bidi characters are stripped from names", bidi.client_name);

// Audience
for (const [k, resource] of [["blank", null], ["slash", `${origin}/mcp/me/`], ["old", `${origin}/mcp`]]) {
  const c = await connect(); await sql("UPDATE oauth_tokens SET resource = ? WHERE id = (SELECT max(id) FROM oauth_tokens)", resource);
  ok(await me(c.access_token) === want[`aud.${k}`], `audience ${k}`);
}
const noRes = await connect({ resource: null });
ok(await me(noRes.access_token) === 200, "a connection made without a resource works");

// Authorization page
const get = (o) => new Browser().go("/oauth/authorize", { params: authParams(cid, o) });
ok((await get({})).status === 200, "authorize shows the choices");
for (const [k, o] of Object.entries({ bad_client: { client_id: "nope" }, bad_redirect: { redirect_uri: "https://evil.example/" }, no_pkce: { code_challenge: null, code_challenge_method: null }, plain_pkce: { code_challenge_method: "plain" }, no_method: { code_challenge_method: null }, bad_scope: { scope: "admin" }, token_type: { response_type: "token" }, no_type: { response_type: null }, other_resource: { resource: "https://evil.example/mcp" } })) {
  const r = await get(o); ok(r.status === 400 && !r.location, `authorize refuses ${k} without redirecting`, [r.status, r.location]);
}
for (const o of [{ scope: null }, { state: null }, { resource: null }, { resource: `${origin}/mcp/me/` }]) ok((await get(o)).status === 200, `authorize accepts ${JSON.stringify(o)}`);
const dup = await fetch(`${base}/oauth/authorize?${new URLSearchParams(authParams(cid))}&redirect_uri=https://evil.example/`, { redirect: "manual" }); ok(dup.status === 400, "repeated parameters are refused");
const native = await register({ client_name: "CLI", redirect_uris: ["http://127.0.0.1:1111/cb", "http://localhost:2222/cb"] });
ok((await get({ client_id: native, redirect_uri: "http://127.0.0.1:5555/cb" })).status === 200, "127.0.0.1 may use any port");
for (const bad of ["http://127.0.0.1:5555/other", "http://localhost:5555/cb", "http://127.0.0.1.evil.example/cb"]) ok((await get({ client_id: native, redirect_uri: bad })).status === 400, `refuses ${bad}`);
const xss = await register({ client_name: '<img src=x onerror="alert(1)">', redirect_uris: [CALLBACK] });
const xp = await get({ client_id: xss, state: '"><script>alert(1)</script>' }); ok(!/<img src=x|<script>alert/.test(xp.html) && xp.html.includes("&lt;img"), "client names and state are escaped");
ok(xp.html.includes("claude.ai"), "the page shows where you'll be sent");
const h = xp.headers;
ok(h.get("cache-control") === "no-store" && h.get("referrer-policy") === "no-referrer" && /frame-ancestors 'none'/.test(h.get("content-security-policy")) && /script-src 'self';/.test(h.get("content-security-policy")) && /noindex/.test(h.get("x-robots-tag")), "connect page headers", Object.fromEntries(h));
ok(!/cloudflareinsights/.test(xp.html), "no analytics on the connect page");
const ck = h.getSetCookie()[0]; ok(/^__Host-/.test(ck) && /HttpOnly/.test(ck) && /Secure/.test(ck) && /SameSite=Lax/.test(ck) && /Path=\//.test(ck) && !/Domain/.test(ck), "cookie flags", ck);

// CSRF
const b1 = new Browser(), p1 = await b1.go("/oauth/authorize", { params: authParams(cid) }), f1 = fields(p1.html);
for (const [label, cookieJar, params] of [["no cookie", new Browser(), f1], ["wrong token", b1, { ...f1, csrf: "x".repeat(f1.csrf.length) }], ["no token", b1, { ...f1, csrf: "" }]]) {
  const r = await cookieJar.go("/oauth/authorize", { method: "POST", params: { ...params, action: "create", view_id: "a".repeat(16), secret: "b".repeat(26), saved: "yes" } });
  ok(r.status === 403 && !r.location, `forged form refused: ${label}`, r.status);
}
ok((await rows("SELECT count(*) n FROM collections WHERE view_id = ?", "a".repeat(16)))[0].n === 0, "forged forms create nothing");
const tampered = await b1.go("/oauth/authorize", { method: "POST", params: { ...f1, redirect_uri: "https://evil.example/", action: "start" } }); ok(tampered.status === 400, "changing the redirect in the form is refused");

// Start
const n0 = (await rows("SELECT count(*) n FROM collections"))[0].n;
const save = await b1.go("/oauth/authorize", { method: "POST", params: { ...f1, action: "start" } });
ok(save.status === 200 && /\/c\/[a-z2-9]{16}#[a-z2-9]{26}$/.test(linkOn(save.html)), "Start shows a full link", linkOn(save.html));
ok((await rows("SELECT count(*) n FROM collections"))[0].n === n0 + 1, "Start creates the collection");
ok((await (await import("./lib.mjs")).manage(linkOn(save.html), "open")).status === 200, "so the link works before Continue is pressed");
const unsaved = await b1.go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), action: "create" } });
ok(unsaved.status === 200 && linkOn(unsaved.html) === linkOn(save.html), "Continue needs the box ticked, and keeps the same link");
const weak = await b1.go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), secret: "short", saved: "yes", action: "create" } }); ok(weak.status === 422, "a malformed secret is refused");
// Only a link this server showed this browser can start a collection.
for (const [label, o] of [["made-up link", { view_id: "q".repeat(16), secret: "r".repeat(26) }], ["no signature", { signed: "" }], ["swapped view id", { view_id: "q".repeat(16) }]]) ok((await b1.go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), ...o, saved: "yes", action: "create" } })).status === 422, `create refuses a ${label}`);
const thief = new Browser(), tp = await thief.go("/oauth/authorize", { params: authParams(cid) });
ok((await thief.go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), csrf: fields(tp.html).csrf, saved: "yes", action: "create" } })).status === 422, "another browser can't create from a copied form");
const known = new URL(linkOn((await (async () => { const x = await connect(); return `<input value="${x.link}">`; })()))).pathname.split("/")[2];
const probe = await b1.go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), view_id: known, saved: "yes", action: "create" } }); ok(probe.status === 422, "probing a live view id looks like any other failure", probe.status);
const stale = await new Browser().go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), saved: "yes", action: "create" } }); ok(stale.status === 403 && stale.html.includes("throw that one away"), "an expired Save page says its link won't work");
ok(save.headers.getSetCookie().some((c) => c.startsWith("__Host-dasha_connect=")), "the Save page renews its cookie");
const n1c = (await rows("SELECT count(*) n FROM collections"))[0].n;
const go1 = await b1.go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), saved: "yes", action: "create" } });
const go2 = await b1.go("/oauth/authorize", { method: "POST", params: { ...fields(save.html), saved: "yes", action: "create" } });
ok(go1.status === 302 && go2.status === 302 && (await rows("SELECT count(*) n FROM collections"))[0].n === n1c && new URL(go1.location).searchParams.get("code") && new URL(go2.location).searchParams.get("code"), "pressing Continue twice connects twice and creates nothing more");
const loc = new URL(go1.location); ok(loc.origin + loc.pathname === CALLBACK && loc.searchParams.get("state") === "st" && loc.searchParams.get("code"), "goes back with a code and state", go1.location);
const deny = await b1.go("/oauth/authorize", { method: "POST", params: { ...f1, action: "deny" } }); ok(deny.location === want["authorize.deny"].location, "Cancel matches Rails", deny.location);

// Link
const first = await connect(); await tool(first.access_token, "save_my_birth_details", PUNE);
const second = await connect({ link: first.link });
ok((await tool(second.access_token, "list_my_people")).content[0].people.length === 1, "a second assistant reaches the same collection with the link");
ok((await connect({ link: `  ${first.link}  ` })).access_token, "spaces around a pasted link are fine");
for (const [label, l, text] of [["share half", first.link.split("#")[0], "sharing half"], ["wrong secret", first.link.slice(0, -1) + (first.link.endsWith("a") ? "b" : "a"), "doesn&#39;t open"], ["nonsense", "hello", "isn&#39;t a Dasha.fm"], ["someone else's secret", first.link.split("#")[0] + "#" + (await connect()).link.split("#")[1], "doesn&#39;t open"]]) {
  const r = await connect({ link: l }); ok(r.res.status === 422 && !r.code && r.res.html.includes(text), `link refused: ${label}`, [r.res.status]);
}
// Replaced and erased links never come back, for anyone
const { manage } = await import("./lib.mjs");
const rb1 = new Browser(), rp1 = await rb1.go("/oauth/authorize", { params: authParams(cid) }), rs1 = await rb1.go("/oauth/authorize", { method: "POST", params: { ...fields(rp1.html), action: "start" } });
const rcreate = { ...fields(rs1.html), saved: "yes", action: "create" }, rlink = linkOn(rs1.html); await rb1.go("/oauth/authorize", { method: "POST", params: rcreate });
const pending = new Browser(), pp = await pending.go("/oauth/authorize", { params: authParams(cid) }), held = new URL((await pending.go("/oauth/authorize", { method: "POST", params: { ...fields(pp.html), action: "link", link: rlink } })).location).searchParams.get("code");
const replaced = (await manage(rlink, "replace")).body.link.replace(/^https?:\/\/[^/]+/, origin);
ok((await post("/oauth/token", { ...good, code: held })).status === 400, "a connection held open with the old link dies when it's replaced");
ok((await rb1.go("/oauth/authorize", { method: "POST", params: rcreate })).status === 422 && (await manage(rlink, "open")).status === 404, "a replaced link can't be recreated, even by its own browser");
await manage(replaced, "erase"); ok((await rows("SELECT count(*) n FROM retired_views WHERE view_id IN (?, ?)", new URL(rlink).pathname.slice(3), new URL(replaced).pathname.slice(3)))[0].n === 2, "replaced and erased view ids are retired");
const cc = await connect(); const both = await Promise.all([manage(cc.link, "replace"), manage(cc.link, "replace")]); const won = both.filter((x) => x.status === 200);
ok(won.length === 1 && (await manage(won[0].body.link.replace(/^https?:\/\/[^/]+/, origin), "open")).status === 200, "two replacements at once: one wins, and its link works", both.map((x) => x.status));

// Stored hashed
const dump = JSON.stringify([await rows("SELECT * FROM collections"), await rows("SELECT * FROM oauth_tokens"), await rows("SELECT * FROM oauth_codes")]);
ok(![first.link.split("#")[1], first.access_token, first.refresh_token, first.code].some((s) => dump.includes(s)), "no secret, token or code is stored readable");

// Deleted collections
await sql("UPDATE collections SET deleted_at = 1 WHERE view_id = ?", new URL(first.link).pathname.split("/")[2]);
ok(await me(first.access_token) === 401 && (await post("/oauth/token", { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: first.cid })).status === 400 && (await connect({ link: first.link })).res.status === 422, "a deleted collection refuses tokens, refreshes and its link");

// Reviewer (temporary)
const bcrypt = (await import("bcryptjs")).default, rc = await connect(); await tool(rc.access_token, "save_my_birth_details", PUNE);
const rid = (await rows("SELECT max(id) id FROM collections"))[0].id; await sql("INSERT INTO reviewers VALUES ('reviewer@example.com', ?, ?)", bcrypt.hashSync("correct horse", 8).replace("$2b$", "$2a$"), rid);
const rb = new Browser(), rp = await rb.go("/reviewer_session/new");
ok((await rb.go("/reviewer_session", { method: "POST", params: { ...fields(rp.html), email_address: "reviewer@example.com", reviewer_password: "wrong" } })).status === 422, "wrong reviewer password");
ok((await rb.go("/reviewer_session", { method: "POST", params: { ...fields(rp.html), email_address: "nobody@example.com", reviewer_password: "correct horse" } })).status === 422, "unknown reviewer");
ok((await rb.go("/reviewer_session", { method: "POST", params: { ...fields(rp.html), email_address: " Reviewer@Example.com ", reviewer_password: "correct horse" } })).status === 200, "reviewer signs in with the Rails digest");
const rcon = await rb.go("/oauth/authorize", { params: authParams(cid) }); ok(rcon.html.includes("Use the reviewer collection"), "connect page offers it");
ok((await rb.go("/oauth/authorize", { method: "POST", params: { ...fields(rcon.html), action: "reviewer" } })).status === 302, "reviewer connects");
ok(!(await new Browser().go("/oauth/authorize", { params: authParams(cid) })).html.includes("reviewer collection"), "nobody else sees it");
const nob = new Browser(), np = await nob.go("/oauth/authorize", { params: authParams(cid) }); ok((await nob.go("/oauth/authorize", { method: "POST", params: { ...fields(np.html), action: "reviewer" } })).status === 422, "nobody else can use it");
// Clean-up keeps clients that ever connected
const kept = await connect(), neverC = await register(); await (await import("./lib.mjs")).manage(kept.link, "erase");
await sql("UPDATE oauth_clients SET created_at = 1 WHERE client_id IN (?, ?)", kept.cid, neverC); await fetch(`${base}/__cron`);
ok((await rows("SELECT client_id FROM oauth_clients WHERE client_id IN (?, ?)", kept.cid, neverC)).map((x) => x.client_id).join() === kept.cid, "clean-up removes only clients that never connected");
const idle = await connect(); await manage0(idle.link); const iv = new URL(idle.link).pathname.slice(3); await sql("UPDATE collections SET created_at = 1, last_used_at = 1 WHERE view_id = ?", iv); await fetch(`${base}/__cron`); ok((await rows("SELECT id FROM collections WHERE view_id = ?", iv)).length === 1, "an empty collection with a live connection is kept");
await sql("UPDATE oauth_grants SET revoked_at = 99999999999 WHERE collection_id = (SELECT id FROM collections WHERE view_id = ?)", iv); await fetch(`${base}/__cron`); ok((await rows("SELECT id FROM collections WHERE view_id = ?", iv)).length === 0, "an empty, disconnected, long-unused one goes");
finish("oauth");
