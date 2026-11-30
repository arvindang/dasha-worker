// node migration/verify.mjs --from move.sqlite3 --claim-key FILE [--leave-out ...] -- <wrangler d1 execute args>
// e.g. ... -- dasha-fm --remote    or    ... -- dasha-fm --local --persist-to DIR -c wrangler.jsonc
// Two checks: every imported row against the transform, and, without using the
// transform at all, who owns which chart and token. Run it before the Worker
// takes traffic. Prints counts and ids, never contents.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { options, transform } from "./transform.mjs";

const split = process.argv.indexOf("--"), o = options(process.argv.slice(2, split)), target = process.argv.slice(split + 1);
const leaveOut = typeof o["leave-out"] === "string" ? o["leave-out"].split(",") : [];
const want = transform(o.from, { claimKey: fs.readFileSync(o["claim-key"], "utf8").trim(), leaveOut });

/** Wrangler would otherwise keep every result in a log file, and errors can quote them. */
function query(sql) {
  const r = spawnSync(new URL("../node_modules/.bin/wrangler", import.meta.url).pathname, ["d1", "execute", ...target, "--json", "--command", sql], { encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, WRANGLER_WRITE_LOGS: "false" } });
  if (r.status !== 0) { console.error(`wrangler failed (${r.status}) on: ${sql}`); process.exit(2); }
  return JSON.parse(r.stdout)[0].results;
}
const PAGE = 500;
function read(sql, key) {
  const got = [];
  for (let offset = 0; ; offset += PAGE) {
    const rows = query(`${sql} ORDER BY ${key} LIMIT ${PAGE} OFFSET ${offset}`);
    got.push(...rows);
    if (rows.length < PAGE) return got;
  }
}
let bad = 0;
const fail = (m) => { bad++; console.log(`✗ ${m}`); };

// 1. Every row and column.
const KEY = { one_time_links: "token_hash", reviewers: "email", tool_call_counts: "day, tool, endpoint" };
// Made up at export, so their shape is checked instead.
const MADE_UP = { collections: ["view_id", "secret_hash", "moved_at"], one_time_links: ["expires_at"] };
const now = Date.now() / 1000, actualTables = {};
for (const [table, expected] of Object.entries(want.tables)) {
  const key = KEY[table] ?? "id", id = (r) => key.split(", ").map((k) => r[k]).join("/"), label = (r) => (table === "reviewers" ? "a row" : id(r));
  const got = (actualTables[table] = read(`SELECT * FROM ${table}`, key)), actual = new Map(got.map((r) => [String(id(r)), r])), before = bad;
  if (got.length !== expected.length) fail(`${table}: ${got.length} rows, expected ${expected.length}`);
  for (const row of expected) {
    const r = actual.get(String(id(row)));
    if (!r) { fail(`${table} ${label(row)}: missing`); continue; }
    const different = Object.keys(row).filter((k) => !(MADE_UP[table] ?? []).includes(k) && row[k] !== r[k]);
    if (different.length) fail(`${table} ${label(row)}: ${different.join(", ")} differ`);
    if (table === "collections" && !(/^[a-z2-9]{16}$/.test(r.view_id) && /^[0-9a-f]{64}$/.test(r.secret_hash) && (row.moved_at === null ? r.moved_at === null : Math.abs(now - r.moved_at) < 7 * 86400))) fail(`collections ${r.id}: malformed`);
    if (table === "one_time_links" && !(r.expires_at > now + 35 * 86400 && r.expires_at < now + 46 * 86400)) fail(`the claim for ${r.collection_id} lasts the wrong time`);
  }
  if (table === "collections" && new Set(got.map((r) => r.view_id)).size !== got.length) fail("two collections share a link");
  console.log(`${bad === before ? "✓" : "✗"} ${table}: ${got.length} rows`);
}
const seq = Object.fromEntries(query("SELECT name, seq FROM sqlite_sequence").map((r) => [r.name, r.seq]));
for (const [t, n] of Object.entries(want.sequences)) if ((seq[t] ?? 0) < n) fail(`${t}: next id would reuse ${(seq[t] ?? 0) + 1}, already used up to ${n}`);
for (const t of ["retired_views", "chart_links", "groups", "group_members", "oauth_codes"]) { const [{ n }] = query(`SELECT count(*) AS n FROM ${t}`); if (n) fail(`${t} should be empty, has ${n}`); }
if (query("PRAGMA foreign_key_check").length) fail("broken foreign keys");

// 2. The same facts read straight from the backup. Shares no code with the transform.
const db = new DatabaseSync(o.from, { readOnly: true });
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const out = (table) => leaveOut.filter((x) => x.startsWith(`${table}:`)).map((x) => Number(x.split(":")[1]));
const set = (rows) => new Set(rows.map((r) => JSON.stringify(Object.values(r))));
function same(what, a, b) {
  const x = set(a), y = set(b), missing = [...x].filter((r) => !y.has(r)).length, extra = [...y].filter((r) => !x.has(r)).length;
  if (missing || extra || a.length !== b.length) fail(`${what}: ${missing} missing, ${extra} unexpected`);
  else console.log(`✓ ${what}: ${a.length}`);
}
same("charts, owners and birth details",
  db.prepare("SELECT id, user_id, name, relationship, birthday, substr(birth_time, 12, 8), birth_city, birth_lat + 0.0, birth_long + 0.0 FROM birth_profiles").all().filter((r) => !out("birth_profiles").includes(r.id)),
  actualTables.charts.map((c) => [c.id, c.collection_id, c.name, c.relationship, c.date, c.time, c.place, c.latitude, c.longitude]));
const clientOf = new Map(actualTables.oauth_clients.map((c) => [c.id, c])), grantOf = new Map(actualTables.oauth_grants.map((g) => [g.id, g]));
same("live tokens, whose and which app's",
  db.prepare("SELECT t.token, t.refresh_token, t.resource_owner_id, a.uid, coalesce(t.resource, '') AS resource FROM oauth_access_tokens t JOIN oauth_applications a ON a.id = t.application_id JOIN users u ON u.id = t.resource_owner_id WHERE t.revoked_at IS NULL").all()
    .map((t) => [sha(t.token), t.refresh_token ? sha(t.refresh_token) : null, t.resource_owner_id, t.uid, t.resource]),
  actualTables.oauth_tokens.map((t) => { const g = grantOf.get(t.grant_id); return [t.access_hash, t.refresh_hash, g.collection_id, clientOf.get(g.client).client_id, t.resource ?? ""]; }));
for (const t of actualTables.oauth_tokens) if (grantOf.get(t.grant_id).revoked_at || t.revoked_at) fail(`token ${t.id} came across revoked`);
same("apps and where they return to",
  db.prepare("SELECT id, uid, redirect_uri FROM oauth_applications").all().filter((r) => !out("oauth_applications").includes(r.id)).map((r) => [r.id, r.uid, r.redirect_uri.trim().split(/\s+/).join(" ")]),
  actualTables.oauth_clients.map((c) => [c.id, c.client_id, JSON.parse(c.redirect_uris).join(" ")]));
same("accounts with charts or a connection",
  db.prepare("SELECT id FROM users u WHERE EXISTS (SELECT 1 FROM birth_profiles p WHERE p.user_id = u.id " + (out("birth_profiles").length ? `AND p.id NOT IN (${out("birth_profiles")})` : "") + ") OR EXISTS (SELECT 1 FROM oauth_access_tokens t WHERE t.resource_owner_id = u.id AND t.revoked_at IS NULL)").all(),
  actualTables.collections.map((c) => [c.id]));
const one = (sql) => Object.values(db.prepare(sql).get())[0];
if (one("SELECT coalesce(sum(calls), 0) FROM tool_call_counts") !== actualTables.tool_call_counts.reduce((n, r) => n + r.calls, 0)) fail("usage totals differ");
const s = want.skipped;
if (one("SELECT count(*) FROM users") !== actualTables.collections.length + s.users_with_nothing_saved + s.accounts_left_with_no_charts) fail("accounts don't add up");
if (one("SELECT count(*) FROM oauth_access_tokens") !== actualTables.oauth_tokens.length + s.tokens_revoked + s.tokens_without_owner) fail("tokens don't add up");
if (actualTables.reviewers.length > 1) fail("more than one reviewer");
const text = JSON.stringify({ ...actualTables, reviewers: [] });
for (const { email_address } of db.prepare("SELECT email_address FROM users").all()) if (text.includes(email_address)) fail("an email address came across");
db.close();

console.log(`\nLeft behind: ${JSON.stringify(s)}`);
if (leaveOut.length) console.log(`Left out on purpose: ${leaveOut.join(", ")}`);
if (want.problems.length) fail(`${want.problems.length} rows still need a decision`);
console.log(bad ? `\n${bad} problems` : "Every row matches the backup.");
process.exit(bad ? 1 : 0);
