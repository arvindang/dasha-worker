// Rails SQLite → D1 rows. No emails, sessions, sign-in codes, authorization
// codes, error reports or job tables come across (see README).
import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const MAX_ROW = 90_000; // D1 refuses statements over 100 KB

const zones = JSON.parse(fs.readFileSync(new URL("../src/zones.json", import.meta.url)));
const IDENTIFIERS = new Set(zones.identifiers);
const BASE32 = "abcdefghijkmnpqrstuvwxyz23456789";

export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const randomId = (n) => [...crypto.randomBytes(n)].map((b) => BASE32[b & 31]).join("");

/** The same token send_claims.rb puts in the email. Only its hash reaches D1. */
export function claimToken(key, userId) {
  if (!key || key.length < 32) throw new Error("the claim key must be at least 32 characters");
  return crypto.createHmac("sha256", key).update(`dasha-claim:v1:${userId}`).digest("base64url");
}

/** "2026-09-30 12:34:56.123456" (UTC) → Unix seconds, rounded down. */
export function seconds(text) {
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.\d+)?Z?$/.exec(text ?? "");
  const ms = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
  if (Number.isNaN(ms)) throw new Error("unreadable timestamp");
  return ms / 1000;
}

const NEEDED = {
  users: "id email_address created_at is_admin reviewer_enabled reviewer_password_digest",
  birth_profiles: "id user_id birthday birth_time birth_time_approximate birth_city birth_lat birth_long birth_timezone is_self name relationship created_at updated_at",
  oauth_applications: "id name uid redirect_uri confidential created_at",
  oauth_access_tokens: "id resource_owner_id application_id token refresh_token previous_refresh_token expires_in scopes resource created_at revoked_at",
  tool_call_counts: "day tool endpoint calls",
};

const zoneOf = (name) => (IDENTIFIERS.has(name) ? name : Object.hasOwn(zones.rails, name ?? "") ? zones.rails[name] : null);
const realDate = (s) => {
  const t = /^\d{4}-\d\d-\d\d$/.test(s ?? "") ? new Date(`${s}T00:00:00Z`) : null;
  return !!t && !Number.isNaN(t.getTime()) && t.toISOString().startsWith(s) && s >= "1800" && s < "2400";
};

const flag = (v) => (v === 1 || v === "t" || v === "true" ? 1 : 0);
const coordinate = (v, max) => typeof v === "number" && Math.abs(v) <= max;

function chartProblem(p) {
  if (!realDate(p.birthday)) return "birth date missing or outside 1800–2399";
  if (!/^2000-01-01 \d\d:\d\d:\d\d(\.0+)?$/.test(p.birth_time ?? "")) return "birth time missing or not a plain clock time";
  if (!p.birth_city?.trim()) return "no birth place";
  if (!coordinate(p.birth_lat, 90) || !coordinate(p.birth_long, 180)) return "coordinates missing or out of range";
  if (Number(p.birth_lat.toFixed(4)) !== p.birth_lat || Number(p.birth_long.toFixed(4)) !== p.birth_long) return "coordinates have more than 4 decimals";
  if (!zoneOf(p.birth_timezone)) return "timezone missing or unknown";
  if ([p.name, p.relationship, p.birth_city].some((t) => t?.includes("\uFFFD"))) return "text isn't valid UTF-8";
  return null;
}

/**
 * Everything to import, plus what was left out and anything that needs a
 * decision. Ids are kept, because assistants remember person ids. leaveOut
 * names charts and apps to drop on purpose, as "birth_profiles:12".
 * The email says 30 days; claims last 45, because they are made before it's sent.
 */
export function transform(file, { claimKey = null, at = Math.floor(Date.now() / 1000), claimDays = 45, leaveOut = [] } = {}) {
  const db = new DatabaseSync(file, { readOnly: true });
  const all = (sql) => db.prepare(sql).all();
  const problems = [], skipped = { users_with_nothing_saved: 0, accounts_left_with_no_charts: 0, tokens_revoked: 0, tokens_without_owner: 0, left_out_on_purpose: 0 }, changed = { timezone_aliases: 0, tokens_without_expiry: 0 };
  const problem = (table, id, why) => problems.push({ table, id, why });

  if (all("PRAGMA integrity_check")[0].integrity_check !== "ok") throw new Error("the backup is damaged");
  for (const [table, columns] of Object.entries(NEEDED)) {
    const have = new Set(all(`PRAGMA table_info(${table})`).map((c) => c.name));
    const missing = columns.split(" ").filter((c) => !have.has(c));
    if (missing.length) throw new Error(`${table} lacks ${missing.join(", ")}: not the schema this was written for`);
  }
  for (const r of all("PRAGMA foreign_key_check")) if (r.table in NEEDED) problem(r.table, r.rowid, `points at a missing row in ${r.parent}`);

  const users = all("SELECT * FROM users ORDER BY id"), userIds = new Set(users.map((u) => u.id));
  const tokens = all("SELECT * FROM oauth_access_tokens ORDER BY id");
  const allProfiles = all("SELECT * FROM birth_profiles ORDER BY id"), allApps = all("SELECT * FROM oauth_applications ORDER BY id");
  const inUse = new Set(tokens.filter((t) => !t.revoked_at).map((t) => t.application_id));
  // Node reads text only up to a NUL, so anything holding one would be cut short.
  const cut = { birth_profiles: new Set(), oauth_applications: new Set() };
  for (const [table, columns] of Object.entries({ birth_profiles: ["name", "relationship", "birth_city", "birth_timezone"], oauth_applications: ["name", "redirect_uri", "uid"] })) {
    for (const r of all(`SELECT id FROM ${table} WHERE ${columns.map((c) => `instr(CAST(${c} AS BLOB), X'00')`).join(" OR ")}`)) cut[table].add(r.id);
  }
  const drop = new Set(leaveOut);
  for (const entry of drop) {
    const [table, id] = [entry.split(":")[0], Number(entry.split(":")[1])];
    const known = table === "birth_profiles" ? allProfiles.some((p) => p.id === id) : table === "oauth_applications" && allApps.some((a) => a.id === id) && !inUse.has(id);
    if (!known) throw new Error(`can't leave out ${entry}: only charts, and apps nobody is connected with`);
  }
  skipped.left_out_on_purpose = drop.size;
  const kept = (table) => (r) => !drop.has(`${table}:${r.id}`);
  const profiles = allProfiles.filter((p) => userIds.has(p.user_id)).filter(kept("birth_profiles"));
  const apps = allApps.filter(kept("oauth_applications")), appIds = new Set(apps.map((a) => a.id));

  const charts = [];
  for (const p of profiles) {
    const why = cut.birth_profiles.has(p.id) ? "text holds a NUL character" : chartProblem(p);
    if (why) { problem("birth_profiles", p.id, why); continue; }
    if (zoneOf(p.birth_timezone) !== p.birth_timezone) changed.timezone_aliases++;
    charts.push({
      id: p.id, collection_id: p.user_id, is_self: flag(p.is_self), name: p.name, relationship: p.relationship,
      date: p.birthday, time: p.birth_time.slice(11, 19), time_approximate: flag(p.birth_time_approximate), place: p.birth_city, share_place: null,
      latitude: p.birth_lat, longitude: p.birth_long, timezone: zoneOf(p.birth_timezone), created_at: seconds(p.created_at), updated_at: seconds(p.updated_at), deleted_at: null,
    });
  }

  const clients = apps.map((a) => {
    const uris = a.redirect_uri.split(/\s+/).filter(Boolean);
    if (!uris.length) problem("oauth_applications", a.id, "no redirect URI");
    // Our clients are public. A secret the old server checked wouldn't be checked here.
    if (flag(a.confidential)) problem("oauth_applications", a.id, "confidential client");
    if (cut.oauth_applications.has(a.id)) problem("oauth_applications", a.id, "text holds a NUL character");
    const created = seconds(a.created_at);
    return { id: a.id, client_id: a.uid, name: a.name.replace(/\p{C}+/gu, " ").trim() || "MCP Client", redirect_uris: JSON.stringify(uris), created_at: created, connected_at: created };
  });

  // Doorkeeper has no "connection" row, so one per person and app.
  const grants = new Map(), oauthTokens = [];
  for (const t of tokens) {
    // Doorkeeper never writes a future time here, and would still honour the token.
    if (t.revoked_at && seconds(t.revoked_at) > at) problem("oauth_access_tokens", t.id, "revoked in the future");
    if (t.revoked_at) { skipped.tokens_revoked++; continue; }
    if (!userIds.has(t.resource_owner_id) || !appIds.has(t.application_id)) { skipped.tokens_without_owner++; continue; }
    const key = `${t.resource_owner_id}:${t.application_id}`, created = seconds(t.created_at);
    if (!grants.has(key)) grants.set(key, { id: grants.size + 1, client: t.application_id, collection_id: t.resource_owner_id, created_at: created, last_used_at: created, revoked_at: null });
    const g = grants.get(key);
    g.created_at = Math.min(g.created_at, created);
    g.last_used_at = Math.max(g.last_used_at, created);
    if (t.expires_in == null) changed.tokens_without_expiry++;
    if (t.expires_in == null && !t.refresh_token) problem("oauth_access_tokens", t.id, "never expires and can't be refreshed");
    oauthTokens.push({
      id: t.id, grant_id: g.id, access_hash: sha256(t.token), refresh_hash: t.refresh_token ? sha256(t.refresh_token) : null,
      previous_refresh_hash: t.previous_refresh_token ? sha256(t.previous_refresh_token) : null,
      scope: t.scopes ?? "", resource: t.resource || null, expires_at: created + (t.expires_in ?? 3600), created_at: created, revoked_at: null,
    });
  }
  // A connection is as old as its first token, revoked ones included.
  for (const t of tokens) {
    const g = grants.get(`${t.resource_owner_id}:${t.application_id}`);
    if (g) g.created_at = Math.min(g.created_at, seconds(t.created_at));
  }

  const hasCharts = new Set(charts.map((c) => c.collection_id)), hasGrant = new Map();
  for (const g of grants.values()) hasGrant.set(g.collection_id, Math.max(hasGrant.get(g.collection_id) ?? 0, g.last_used_at));
  const hadCharts = new Set(allProfiles.map((p) => p.user_id));
  const collections = [], claims = [], reviewers = [];
  for (const u of users) {
    if (!hasCharts.has(u.id) && !hasGrant.has(u.id)) { skipped[hadCharts.has(u.id) ? "accounts_left_with_no_charts" : "users_with_nothing_saved"]++; continue; }
    // Nobody holds this link: the secret is thrown away, so only a claim can set a real one.
    const viewId = randomId(16);
    const reviewer = flag(u.reviewer_enabled) && u.reviewer_password_digest && !flag(u.is_admin) && charts.some((c) => c.collection_id === u.id && c.is_self);
    // The reviewer signs in with a password, so theirs never waits for a claim.
    collections.push({ id: u.id, view_id: viewId, secret_hash: sha256(`${viewId}:${crypto.randomBytes(32).toString("hex")}`), shared: 0, created_at: seconds(u.created_at), last_used_at: hasGrant.get(u.id) ?? null, moved_at: reviewer ? null : at, deleted_at: null });
    if (reviewer) reviewers.push({ email: u.email_address, password_digest: u.reviewer_password_digest, collection_id: u.id });
    else if (hasCharts.has(u.id) && claimKey) claims.push({ token_hash: sha256(claimToken(claimKey, u.id)), purpose: "claim", collection_id: u.id, grant_id: null, target_collection_id: null, expires_at: at + claimDays * 86400, used_at: null });
  }
  for (const [id, n] of Object.entries(Object.groupBy(charts, (c) => c.collection_id))) if (n.length > 500) problem("users", Number(id), `${n.length} charts, over the 500 limit for adding more`);

  const counts = all("SELECT * FROM tool_call_counts ORDER BY day, tool, endpoint").map(({ day, tool, endpoint, calls }) => ({ day, tool, endpoint, calls }));
  const sequence = (table) => all(`SELECT seq FROM sqlite_sequence WHERE name = '${table}'`)[0]?.seq ?? 0;
  const result = {
    tables: { collections, charts, oauth_clients: clients, oauth_grants: [...grants.values()], oauth_tokens: oauthTokens, one_time_links: claims, reviewers, tool_call_counts: counts },
    // Ids used by rows since deleted must not be handed out again.
    sequences: { collections: sequence("users"), charts: sequence("birth_profiles"), oauth_clients: sequence("oauth_applications") },
    source: { users: users.length, birth_profiles: allProfiles.length, oauth_applications: allApps.length, oauth_access_tokens: tokens.length, tool_calls: counts.reduce((n, c) => n + c.calls, 0) },
    skipped, changed, problems,
  };
  db.close();
  for (const [table, rows] of Object.entries(result.tables)) {
    const from = { charts: "birth_profiles", oauth_clients: "oauth_applications", oauth_tokens: "oauth_access_tokens" }[table] ?? table;
    for (const row of rows) if (rowSql(row).length > MAX_ROW) problem(from, row.id ?? null, "too long for one D1 statement");
  }
  return result;
}

// ---- SQL ----

const rowSql = (row) => `(${Object.values(row).map(literal).join(", ")})`;

/** Text goes as hex, so no name can end a string, start a comment or trip a statement splitter. */
function literal(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("not a number");
    return String(v);
  }
  return /^[A-Za-z0-9_.:\/ -]*$/.test(v) && !v.includes("--") && !v.includes("/*") ? `'${v}'` : `CAST(X'${Buffer.from(v, "utf8").toString("hex")}' AS TEXT)`;
}

const MAX_STATEMENT = 50_000; // D1 allows 100 KB

function inserts(table, rows) {
  if (!rows.length) return [];
  const columns = Object.keys(rows[0]), head = `INSERT INTO ${table} (${columns.join(", ")}) VALUES\n`, out = [];
  let values = [], size = 0;
  const flush = () => values.length && out.push(`${head}${values.join(",\n")};`);
  for (const row of rows) {
    const v = rowSql(row);
    if (size + v.length > MAX_STATEMENT) { flush(); values = []; size = 0; }
    values.push(v);
    size += v.length + 2;
  }
  flush();
  return out;
}

export function toSql({ tables, sequences }) {
  const out = [];
  // Fails the whole import unless the target is empty.
  for (const t of ["collections", "oauth_clients", "tool_call_counts"]) out.push(`INSERT INTO retired_views (view_id, retired_at) SELECT 'target is not empty', NULL FROM ${t} LIMIT 1;`);
  for (const [table, rows] of Object.entries(tables)) out.push(...inserts(table, rows));
  const top = (rows) => rows.reduce((n, r) => Math.max(n, r.id), 0);
  if (sequences.collections > top(tables.collections)) out.push(`INSERT INTO collections (id, view_id, secret_hash, created_at) VALUES (${sequences.collections}, 'placeholder', 'placeholder', 0);`, `DELETE FROM collections WHERE id = ${sequences.collections};`);
  if (sequences.charts > top(tables.charts) && tables.collections.length) {
    out.push(`INSERT INTO charts (id, collection_id, date, time, place, latitude, longitude, timezone, created_at, updated_at, deleted_at) VALUES (${sequences.charts}, ${tables.collections[0].id}, '2000-01-01', '00:00:00', 'placeholder', 0, 0, 'Etc/UTC', 0, 0, 0);`, `DELETE FROM charts WHERE id = ${sequences.charts};`);
  }
  if (sequences.oauth_clients > top(tables.oauth_clients)) out.push(`INSERT INTO oauth_clients (id, client_id, name, redirect_uris, created_at) VALUES (${sequences.oauth_clients}, 'placeholder', 'placeholder', '[]', 0);`, `DELETE FROM oauth_clients WHERE id = ${sequences.oauth_clients};`);
  return out.join("\n") + "\n";
}

export const sha256File = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

export const options = (argv) => {
  const o = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) o[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? true : argv[++i];
  return o;
};
