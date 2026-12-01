// The ten account tools against results captured from Rails, then isolation.
import { connect, finish, freeze, golden, manage, mcp, MUMBAI, ok, origin, PUNE, rows, tool } from "./lib.mjs";
const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
const norm = (v) => JSON.stringify(sort(v)).replaceAll(origin, "https://dasha.fm");
await freeze(Date.UTC(2026, 10, 24, 12, 34, 56));
const me = await connect(), other = await connect();
ok(me.access_token && other.access_token, "both connect", [me.res?.status, other.res?.status]);
const tokens = { me: me.access_token, other: other.access_token };

const want = golden("protocol.json");
const strip = (b) => { const c = structuredClone(b); delete c.result?._meta; return c; };
const modern = { "MCP-Protocol-Version": "2026-07-28" };
const meta = { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "openai-mcp", version: "1.0.0" }, "io.modelcontextprotocol/clientCapabilities": {} } };
const init = (v) => mcp(tokens.me, "initialize", { protocolVersion: v, capabilities: {}, clientInfo: { name: "t", version: "1" } });
ok(norm((await init("2025-11-25")).body) === norm(want["account.initialize.2025-11-25"].body), "initialize identical");
ok(norm((await mcp(tokens.me, "tools/list", {}, { "MCP-Protocol-Version": "2025-06-18" })).body) === norm(want["account.tools.legacy"].body), "tools/list (2025) identical");
ok(norm(strip((await mcp(tokens.me, "tools/list", meta, { ...modern, "Mcp-Method": "tools/list" })).body)) === norm(want["account.tools.modern"].body), "tools/list (2026) identical");
ok(norm((await mcp(tokens.me, "server/discover", meta, { ...modern, "Mcp-Method": "server/discover" })).body) === norm(want["account.discover"].body), "discover identical");
const none = await mcp(null, "tools/list", {});
// Rails sent error="invalid_token" even with no token; the new ChatGPT connector form reads that as "denied".
ok(none.status === 401 && none.www.replace(origin, "https://dasha.fm") === want["account.unauthorized"].auth.replace(' error="invalid_token",', "") + ', scope="mcp"' && norm(none.body) === norm(want["account.unauthorized"].body), "401 without a token: just where to sign in", none);
ok((await mcp("nope", "tools/list", {})).status === 401, "wrong token is a 401");

const ids = {};
for (const [i, s] of golden("account.json").entries()) {
  const args = { ...s.args };
  if (typeof args.person_id === "string") args.person_id = ids[args.person_id] ?? 987654321;
  const r = await tool(tokens[s.who], s.tool, args);
  const wantId = s.content?.[0]?.person?.id, gotId = r.content?.[0]?.person?.id;
  if (typeof wantId === "string" && gotId && !ids[wantId]) ids[wantId] = gotId;
  const back = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
  const scrub = (v) => Array.isArray(v) ? v.map(scrub) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "id" && back[x] ? back[x] : scrub(x)])) : v;
  const got = { isError: r.isError ?? null, content: scrub(r.content) ?? null, error: r.error ?? null };
  const exp = { isError: s.isError, content: s.content, error: s.error };
  ok(norm(got) === norm(exp), `step ${i} ${s.who} ${s.tool} ${JSON.stringify(s.args).slice(0, 60)}`, { want: norm(exp).slice(0, 260), got: norm(got).slice(0, 260) });
}
await freeze();

// Isolation: another collection's ids never work, on any tool.
const a = await connect(), b = await connect();
await tool(a.access_token, "save_my_birth_details", PUNE);
const saved = (await tool(a.access_token, "save_person", { ...MUMBAI, name: "Secret Person", relationship: "friend" })).content[0].person.id;
const own = (await tool(a.access_token, "list_my_people")).content[0].people[0].id;
for (const id of [saved, own]) {
  for (const t of ["get_my_chart", "get_my_dasha_timeline", "get_my_transits"]) ok((await tool(b.access_token, t, { person_id: id })).content[0].error === "person_not_found", `${t} can't read another collection`);
  ok((await tool(b.access_token, "save_person", { ...PUNE, person_id: id, name: "Hacked" })).content[0].error === "person_not_found", "save_person can't write another collection");
  for (const action of ["edit", "remove", "restore"]) ok((await manage(b.link, action, { id, name: "Hacked" })).status === 409, `manage ${action} can't touch another collection`);
}
ok((await tool(b.access_token, "list_my_people")).content[0].people.length === 0, "the other collection is still empty");
ok(!JSON.stringify(await rows("SELECT name FROM charts")).includes("Hacked"), "nothing was renamed across collections");
ok((await tool(a.access_token, "get_my_chart", { person_id: saved })).content[0].person.name === "Secret Person", "the owner still reads it");
const before = (await rows("SELECT count(*) n FROM charts"))[0].n;
await tool(a.access_token, "calculate_natal_chart", { ...PUNE, date: "1955-05-05" });
ok((await rows("SELECT count(*) n FROM charts"))[0].n === before, "calculating a chart saves nothing");

// The schema itself refuses links between collections.
const two = await connect(); await tool(two.access_token, "save_my_birth_details", PUNE);
const foreign = (await tool(two.access_token, "list_my_people")).content[0].people[0].id, cidA = (await rows("SELECT collection_id c FROM charts WHERE id = ?", own))[0].c;
const { sql } = await import("./lib.mjs");
ok((await sql("INSERT INTO chart_links VALUES (?, ?, ?, 'friend', 1)", cidA, own, foreign)).error, "a link can't cross collections");
ok(!(await sql("INSERT INTO chart_links VALUES (?, ?, ?, 'parent_of', 1)", cidA, own, saved)).error, "a link inside one works");
ok((await sql("INSERT INTO charts (collection_id, is_self, date, time, place, latitude, longitude, timezone, created_at, updated_at) VALUES (?, 1, '1990-01-01', '00:00:00', 'x', 0, 0, 'UTC', 1, 1)", cidA)).error, "only one own chart per collection");
// Caps
await sql("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) INSERT INTO charts (collection_id, date, time, place, latitude, longitude, timezone, created_at, updated_at) SELECT ?, '1980-01-01', '00:00:00', 'x', 0, 0, 'UTC', 1, 1 FROM n", (await rows("SELECT collection_id c FROM charts WHERE id = ?", foreign))[0].c);
const full = await tool(two.access_token, "save_person", { ...MUMBAI, name: "One more" }); ok(full.isError && /full/.test(full.content[0].message), "a full collection says so", full.content?.[0]);
ok((await tool(two.access_token, "save_person", { ...MUMBAI, place: "y".repeat(5000) })).isError, "a huge place can't be saved");
finish("account");
