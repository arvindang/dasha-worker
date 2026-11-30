// The move from Rails: what is left out or stopped, safe SQL, and claim links.
// migration/rehearsal/run.sh does the same with real Rails.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { claimToken, seconds, sha256, sha256File, toSql, transform } from "../migration/transform.mjs";
import { base, connect, fields, finish, freeze, linkOn, manage, mcp, ok, post, rows, sql, tool, PUNE } from "./lib.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dasha-migration-")), KEY = "k".repeat(64);
const DDL = `
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email_address TEXT, created_at TEXT, is_admin INTEGER DEFAULT 0, reviewer_enabled INTEGER DEFAULT 0, reviewer_password_digest TEXT);
CREATE TABLE birth_profiles (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id), birthday TEXT, birth_time TEXT, birth_time_approximate INTEGER, birth_city TEXT, birth_lat DECIMAL(10,4), birth_long DECIMAL(10,4), birth_timezone TEXT, is_self INTEGER DEFAULT 0, name TEXT, relationship TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE oauth_applications (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, uid TEXT, redirect_uri TEXT, confidential INTEGER DEFAULT 0, created_at TEXT);
CREATE TABLE oauth_access_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, resource_owner_id INTEGER, application_id INTEGER, token TEXT, refresh_token TEXT, previous_refresh_token TEXT DEFAULT '', expires_in INTEGER, scopes TEXT, resource TEXT, created_at TEXT, revoked_at TEXT);
CREATE TABLE tool_call_counts (id INTEGER PRIMARY KEY, day TEXT, tool TEXT, endpoint TEXT, calls INTEGER);`;
const T = "2026-10-01 00:00:00.999999";
let n = 0;
function backup(build) {
  const file = path.join(dir, `${++n}.sqlite3`), db = new DatabaseSync(file);
  db.exec(DDL);
  const add = (table, row) => { const k = Object.keys(row); return Number(db.prepare(`INSERT INTO ${table} (${k}) VALUES (${k.map(() => "?")})`).run(...Object.values(row)).lastInsertRowid); };
  build({ db, add, user: (o = {}) => add("users", { email_address: `u${++n}@x.example`, created_at: T, ...o }), chart: (u, o = {}) => add("birth_profiles", { user_id: u, birthday: "1990-03-14", birth_time: "2000-01-01 06:40:00", birth_time_approximate: 0, birth_city: "Pune", birth_lat: 18.5204, birth_long: 73.8567, birth_timezone: "Asia/Kolkata", created_at: T, updated_at: T, ...o }), app: (o = {}) => add("oauth_applications", { name: "A", uid: `uid${++n}`, redirect_uri: "https://a.example/cb", created_at: T, ...o }), token: (u, a, o = {}) => add("oauth_access_tokens", { resource_owner_id: u, application_id: a, token: `t${++n}`, refresh_token: `r${n}`, expires_in: 3600, scopes: "mcp", created_at: T, ...o }) });
  db.close();
  return file;
}
const run = (build, o = {}) => transform(backup(build), { claimKey: KEY, ...o });
const throws = (f) => { try { f(); return false; } catch { return true; } };

// Anything that can't be carried across exactly is reported, not guessed.
for (const [what, o] of Object.entries({
  "no date": { birthday: null }, "bad date": { birthday: "1990-02-30" }, "1799": { birthday: "1799-12-31" }, "2400": { birthday: "2400-01-01" },
  "no time": { birth_time: null }, "a time on another day": { birth_time: "1999-12-31 23:00:00" }, "a fraction of a second": { birth_time: "2000-01-01 06:40:00.5" },
  "no place": { birth_city: " " }, "no latitude": { birth_lat: null }, "latitude 91": { birth_lat: 91 }, "5 decimals": { birth_long: 73.85674 },
  "no timezone": { birth_timezone: null }, "unknown timezone": { birth_timezone: "Mars/Olympus" }, "wrong case timezone": { birth_timezone: "asia/kolkata" },
})) {
  const r = run(({ user, chart }) => chart(user(), o));
  ok(r.problems.length === 1 && r.tables.charts.length === 0 && r.tables.one_time_links.length === 0, `stops for a chart with ${what}`, r.problems);
}
ok(run(({ user, chart }) => chart(user(), { name: "nul\0byte" })).problems[0]?.why.includes("NUL"), "stops for text with a NUL");
ok(run(({ app }) => app({ confidential: 1 })).problems[0]?.why === "confidential client", "stops for a confidential client");
ok(run(({ app }) => app({ redirect_uri: " " })).problems.length === 1, "stops for a client with no redirect URI");
ok(run(({ chart, db }) => { db.exec("PRAGMA foreign_keys=OFF"); chart(99); }).problems[0]?.why.includes("missing row"), "stops for a chart whose account is gone");
ok(throws(() => run(({ db }) => db.exec("ALTER TABLE oauth_access_tokens DROP COLUMN resource"))), "refuses a schema it doesn't know");
ok(throws(() => claimToken("short", 1)) && throws(() => seconds("soon")) && seconds("2026-10-01 00:00:00.999999") === 1790812800, "refuses a weak key or a strange timestamp");
ok(run(({ chart, user }) => chart(user(), { birth_timezone: "Eastern Time (US & Canada)" })).tables.charts[0].timezone === "America/New_York", "turns a Rails timezone alias into its IANA name");

// Tokens and connections.
{
  let u, u2, a, a2;
  const { tables: t, skipped, changed } = run((x) => {
    u = x.user(); u2 = x.user(); x.user(); a = x.app(); a2 = x.app({ redirect_uri: "https://a.example/cb\nhttps://b.example/cb  http://localhost:1/c" });
    x.token(u, a, { created_at: "2026-09-01 00:00:00", revoked_at: T }); x.token(u, a, { token: "live", refresh_token: "live-r", previous_refresh_token: "old-r" }); x.token(u, a, { created_at: "2026-10-03 00:00:00", resource: "" });
    x.token(u, a2, { expires_in: null, refresh_token: null }); x.token(u2, a, { revoked_at: T }); x.token(null, a);
  });
  const [g, g2] = t.oauth_grants, live = t.oauth_tokens[0];
  ok(t.oauth_grants.length === 2 && g.client === a && g2.client === a2 && g.created_at === seconds("2026-09-01 00:00:00") && g.last_used_at === seconds("2026-10-03 00:00:00"), "one connection per person and app", t.oauth_grants);
  ok(t.oauth_tokens.length === 3 && live.access_hash === sha256("live") && live.refresh_hash === sha256("live-r") && live.previous_refresh_hash === sha256("old-r") && live.expires_at === seconds(T) + 3600, "live tokens come across as hashes", live);
  ok(t.oauth_tokens[1].previous_refresh_hash === null && t.oauth_tokens[1].resource === null && t.oauth_tokens[2].refresh_hash === null && t.oauth_tokens[2].expires_at === seconds(T) + 3600, "blanks become null, and a token without an expiry gets an hour");
  ok(skipped.tokens_revoked === 2 && skipped.tokens_without_owner === 1 && skipped.users_with_nothing_saved === 2 && changed.tokens_without_expiry === 1, "the report counts what was left out", skipped);
  ok(t.collections.length === 1 && t.collections[0].id === u && t.one_time_links.length === 0, "connected without charts: kept, with no claim email");
  ok(t.oauth_clients[1].redirect_uris === JSON.stringify(["https://a.example/cb", "https://b.example/cb", "http://localhost:1/c"]) && t.oauth_clients.every((c) => c.connected_at), "redirect URIs split, clients marked connected");
}
{
  const r = run(({ user, chart }) => { for (const o of [{ reviewer_enabled: 1, reviewer_password_digest: "$2a$x" }, { reviewer_enabled: 1, reviewer_password_digest: "$2a$x", is_admin: 1 }, { reviewer_password_digest: "$2a$x" }]) chart(user(o), { is_self: 1 }); chart(user({ reviewer_enabled: 1, reviewer_password_digest: "$2a$x" })); });
  ok(r.tables.reviewers.length === 1 && r.tables.one_time_links.length === 3, "only a real reviewer keeps a password");
  ok(r.tables.collections.every((c) => (c.moved_at === null) === (c.id === r.tables.reviewers[0].collection_id)), "and theirs isn't waiting to be claimed");
  ok(new Set(r.tables.collections.map((c) => c.view_id + c.secret_hash)).size === 4, "every collection gets its own unusable link");
}

// SQL: hostile text can't escape, and ids aren't reused.
{
  const NASTY = ["'); DELETE FROM charts; --", "/* x", "a -- b", "é🌙", "x;\ny", "", "\\'", "BEGIN TRANSACTION;"];
  const r = run(({ user, chart, db }) => { const u = user(); NASTY.forEach((name) => chart(u, { name, birth_city: `p${name}` })); chart(u); db.exec("DELETE FROM birth_profiles WHERE name IS NULL"); const late = user(); db.exec(`DELETE FROM users WHERE id = ${late}`); });
  const text = toSql(r), target = new DatabaseSync(":memory:");
  target.exec(fs.readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  target.exec(text);
  ok(JSON.stringify(target.prepare("SELECT name, place FROM charts ORDER BY id").all().map((x) => [x.name, x.place])) === JSON.stringify(NASTY.map((x) => [x, `p${x}`])), "any text survives exactly");
  ok(!/@x\.example/.test(text) && !text.includes("DELETE FROM charts;"), "no email or raw name is in the file");
  ok(throws(() => target.exec(text)), "a second import fails");
  const seq = Object.fromEntries(target.prepare("SELECT name, seq FROM sqlite_sequence").all().map((x) => [x.name, x.seq]));
  ok(seq.collections === r.sequences.collections && seq.charts === r.sequences.charts && seq.charts === NASTY.length + 1 && target.prepare("SELECT count(*) n FROM collections").get().n === 1, "deleted ids stay used", seq);
  const statements = run(({ user, chart }) => { const u = user(); for (let i = 0; i < 400; i++) chart(u, { name: "ž".repeat(80), birth_city: "ž".repeat(200) }); });
  ok(toSql(statements).split(/;\n/).every((x) => x.length < 100_000) && statements.problems.length === 0, "statements stay under D1's limit");
  ok(run(({ user, chart }) => { const u = user(); for (let i = 0; i < 501; i++) chart(u); }).problems[0]?.why.includes("over the 500"), "reports a collection over the limit");
}
// Left out by name only, and only where nobody loses a connection.
{
  const build = ({ user, chart, app, token }) => { const u = user(); chart(u, { birth_timezone: null }); app(); const a = app(); token(u, a); chart(user(), { name: "only", birth_lat: "x" }); };
  const r = run(build, { leaveOut: ["birth_profiles:1", "birth_profiles:2", "oauth_applications:1"] });
  ok(r.problems.length === 0 && r.tables.charts.length === 0 && r.tables.oauth_clients.length === 1 && r.skipped.accounts_left_with_no_charts === 1 && r.skipped.left_out_on_purpose === 3, "charts and unused apps can be left out by id, and lost accounts are counted", r.skipped);
  for (const bad of ["oauth_applications:2", "birth_profiles:99", "users:1", "nonsense"]) ok(throws(() => run(build, { leaveOut: [bad] })), `can't leave out ${bad}`);
}
for (const [what, f] of Object.entries({
  "latitude that isn't a number": ({ user, chart }) => chart(user(), { birth_lat: "abc" }),
  "a NUL in a relationship": ({ user, chart }) => chart(user(), { relationship: "fr\0" }),
  "a place too long for one statement": ({ user, chart }) => chart(user(), { birth_city: "ž".repeat(30_000) }),
  "an app too long for one statement": ({ app }) => app({ redirect_uri: Array.from({ length: 2000 }, (_, i) => `https://a.example/${i}?x=~~~`).join("\n") }),
  "a token revoked in the future": ({ user, app, token }) => token(user(), app(), { revoked_at: "2999-01-01 00:00:00" }),
  "a token that never expires and can't refresh": ({ user, app, token }) => token(user(), app(), { expires_in: null, refresh_token: null }),
  "invalid UTF-8": ({ db, user, chart }) => { chart(user()); db.exec("UPDATE birth_profiles SET name = CAST(X'61ff' AS TEXT)"); },
})) ok(run(f).problems.length === 1, `stops for ${what}`);
ok(run(({ app }) => app({ name: "\u200b\u0007" })).tables.oauth_clients[0].name === "MCP Client", "an app with an invisible name gets one");

// The command itself: only the whole, untouched backup, with private files.
{
  const file = backup(({ user, chart }) => { chart(user()); chart(user(), { birth_timezone: null }); }), key = path.join(dir, "key"), out = path.join(dir, "out"), expect = path.join(dir, "expect.json");
  const rows_ = { users: [2, 2], birth_profiles: [2, 2], oauth_applications: [0, 0], oauth_access_tokens: [0, 0], tool_call_counts: [0, 0] };
  const expecting = (o = {}) => fs.writeFileSync(expect, `a stray line\n${JSON.stringify({ sha256: sha256File(file), rows: rows_, ...o })}\n`);
  const go = (...extra) => { try { execFileSync("node", ["migration/export.mjs", "--from", file, "--expect", expect, "--out", out, "--claim-key", key, ...extra], { stdio: "pipe" }); return 0; } catch (e) { return e.status; } };
  expecting();
  fs.chmodSync(file, 0o600);
  fs.writeFileSync(key, KEY, { mode: 0o644 });
  ok(go() === 2, "refuses a key others can read");
  fs.chmodSync(key, 0o600);
  ok(go() === 1 && !fs.existsSync(path.join(out, "import.sql")), "writes nothing while a row needs a decision");
  expecting({ sha256: "0".repeat(64) });
  ok(go("--leave-out", "birth_profiles:2") === 1, "refuses a different file");
  expecting({ rows: { ...rows_, users: [3, 3] } });
  ok(go("--leave-out", "birth_profiles:2") === 1, "refuses a backup with fewer rows than the live database");
  expecting();
  fs.mkdirSync(out, { mode: 0o755 });
  fs.writeFileSync(path.join(out, "import.sql"), "", { mode: 0o644 });
  ok(go("--leave-out", "birth_profiles:2") === 0 && ["import.sql", "claims.json", "report.json", "."].every((f) => (fs.statSync(path.join(out, f)).mode & 0o077) === 0), "its files are readable only by you, even over old ones");
}
fs.rmSync(dir, { recursive: true });

// Claim links, on the Worker.
const claim = (params, headers = {}) => post("/claim", params, headers);
async function moved(token, o = {}) {
  const c = await connect();
  await tool(c.access_token, "save_my_birth_details", PUNE);
  const id = (await rows("SELECT max(id) id FROM collections"))[0].id;
  await sql("INSERT INTO one_time_links (token_hash, purpose, collection_id, expires_at) VALUES (?, ?, ?, ?)", sha256(token), o.purpose ?? "claim", id, Math.floor(Date.now() / 1000) + 86400);
  return { ...c, id };
}
const c1 = await moved("token-one"), shown = await (await claim({ token: "token-one", action: "show" })).text(), link = linkOn(shown);
ok(shown.includes("1 chart") && !shown.includes("Pune") && !/name="(view_id|secret)"/.test(shown), "the claim page names the collection by count only");
ok((await manage(link, "open")).status === 200 && (await manage(c1.link, "open")).status === 404 && (await mcp(c1.access_token, "ping")).status === 200, "the link shown already works, and assistants stay connected");
ok(linkOn(await (await claim({ token: "token-one", action: "show" })).text()) === link && (await rows("SELECT moved_at FROM collections WHERE id = ?", c1.id))[0].moved_at === null, "closing the page loses nothing: the same link comes back");
const untick = await claim({ token: "token-one", action: "finish" });
ok(untick.status === 200 && (await untick.text()).includes("tick the box"), "the box must be ticked");
const done = await claim({ token: "token-one", saved: "yes", action: "finish" });
ok(done.status === 303 && done.headers.get("location") === link && done.headers.get("cache-control") === "no-store", "finishing opens the collection");
ok((await claim({ token: "token-one", action: "show" })).status === 410 && (await claim({ token: "token-one", saved: "yes", action: "finish" })).status === 303, "then the claim is spent, bar a second press");
await freeze(Date.now() + 11 * 60e3);
ok((await claim({ token: "token-one", saved: "yes", action: "finish" })).status === 410, "which soon stops too");
await freeze();
const replaced = (await manage(link, "replace")).body.link;
ok((await claim({ token: "token-one", saved: "yes", action: "finish" })).status === 410 && (await manage(replaced, "open")).status === 200 && (await manage(link, "open")).status === 404, "a spent claim can't undo a replaced link");
const c2 = await moved("token-two"), link2 = linkOn(await (await claim({ token: "token-two", action: "show" })).text());
ok(link2 !== link && (await manage(link2, "open")).status === 200, "each claim has its own link");
const c3 = await moved("token-three"), link3 = linkOn(await (await claim({ token: "token-three", action: "show" })).text());
const newer = (await manage(link3, "replace")).body.link;
ok((await claim({ token: "token-three", action: "show" })).status === 410 && (await manage(newer, "open")).status === 200, "replacing a link ends a claim that was never finished");
const c4 = await moved("token-four");
await manage(c4.link, "erase");
ok((await claim({ token: "token-four", action: "show" })).status === 410, "an erased collection can't be claimed");
const c7 = await moved("token-seven");
await sql("UPDATE collections SET deleted_at = 1 WHERE id = ?", c7.id);
ok((await claim({ token: "token-seven", action: "show" })).status === 410, "nor can one in the bin");
await moved("token-five", { purpose: "open" });
ok((await claim({ token: "token-five", action: "show" })).status === 410, "other one-time links aren't claims");
const c6 = await moved("token-six");
await freeze(Date.now() + 2 * 86400e3);
ok((await claim({ token: "token-six", saved: "yes", action: "finish" })).status === 410, "an expired claim does nothing");
await freeze();
ok((await manage(c6.link, "open")).status === 200, "and leaves the collection alone");
ok((await claim({ token: "token-two", action: "show" }, { "Sec-Fetch-Site": "cross-site" })).status === 403, "another site can't submit it");
ok((await claim({ token: "x".repeat(5000), action: "show" })).status === 410, "an oversized body is refused");

// Nobody can open a moved collection that was never claimed or connected, so it goes.
const [old, kept] = [await connect(), await connect()];
for (const c of [old, kept]) { await tool(c.access_token, "save_my_birth_details", PUNE); c.id = (await rows("SELECT g.collection_id id FROM oauth_grants g ORDER BY id DESC LIMIT 1"))[0].id; }
const ids = (await rows("SELECT DISTINCT collection_id id FROM oauth_grants ORDER BY id DESC LIMIT 2")).map((r) => r.id);
await sql(`UPDATE collections SET moved_at = ${Math.floor(Date.now() / 1000) - 181 * 86400} WHERE id IN (${ids})`);
await sql("UPDATE oauth_grants SET revoked_at = 1 WHERE collection_id = ?", ids[0]);
await fetch(`${base}/__cron`);
ok((await rows("SELECT id FROM collections WHERE id = ?", ids[0])).length === 0 && (await rows("SELECT id FROM charts WHERE collection_id = ?", ids[0])).length === 0 && (await rows("SELECT id FROM collections WHERE id = ?", ids[1])).length === 1, "unclaimed and unconnected for six months: erased; connected: kept");

// A moved access token that never had a refresh token can be revoked.
const lone = await connect();
await sql("UPDATE oauth_tokens SET refresh_hash = NULL WHERE access_hash = ?", sha256(lone.access_token));
await post("/oauth/revoke", { token: lone.access_token, client_id: lone.cid });
ok((await mcp(lone.access_token, "ping")).status === 401, "a token without a refresh token can be revoked");

// Closed for the move: only the checker gets in.
await fetch(`${base}/__closed?key=check-key`);
for (const p of ["/", "/mcp", "/mcp/me", "/oauth/token", "/claim", "/up"]) { const r = await fetch(base + p, { method: p.startsWith("/mcp") || p.includes("token") ? "POST" : "GET" }); ok(r.status === 503 && r.headers.get("retry-after"), `${p} waits while closed`); }
ok((await fetch(`${base}/up`, { headers: { "X-Dasha-Check": "check-key" } })).status === 200 && (await fetch(`${base}/up`, { headers: { "X-Dasha-Check": "nope" } })).status === 503, "except with the key");
await fetch(`${base}/__closed`);
ok((await fetch(`${base}/up`)).status === 200, "and opens again");
const g = await fetch(`${base}/claim`);
ok(g.headers.get("referrer-policy") === "no-referrer" && g.headers.get("cache-control") === "no-store" && g.headers.get("content-security-policy").includes("script-src 'self'") && !(await g.text()).includes("cloudflareinsights"), "the claim page is private");
finish("migration");
