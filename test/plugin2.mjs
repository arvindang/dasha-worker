// PLUGIN_V2: charts cast on the collection connector are kept (the open connector still keeps
// nothing), and remove_person.
import { base, connect, finish, ok, rows, sql, tool, PUNE, MUMBAI } from "./lib.mjs";
const onOff = (on) => fetch(`${base}/__plugin2${on ? "?on=true" : ""}`);
const open = async (name, args) => {
  const r = await (await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json();
  return r.result;
};
const init = async (token) => (await (await fetch(`${base}/mcp/me`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } }) })).json()).result.instructions;
const charts = async (id) => rows("SELECT id, is_self, name FROM charts WHERE collection_id = ? AND deleted_at IS NULL", id);
const a = await connect(), b = await connect();
const [ida, idb] = (await rows("SELECT DISTINCT collection_id id FROM oauth_grants ORDER BY id DESC LIMIT 2")).map((r) => r.id).reverse();

const off = await tool(a.access_token, "calculate_natal_chart", PUNE);
ok(!off.isError && !("saved" in off.structured) && (await charts(ida)).length === 0, "off: nothing is kept, the result is as before");
ok(!(await init(a.access_token)).includes("saved"), "off: instructions as before");

await onOff(true);
ok((await init(a.access_token)).includes("saved.person_id"), "on: instructions say charts are saved");
const first = await tool(a.access_token, "calculate_natal_chart", PUNE);
const kept = await charts(ida);
ok(first.structured.saved?.already_saved === false && kept.length === 1 && kept[0].id === first.structured.saved.person_id && kept[0].is_self === 0 && kept[0].name === null, "a cast chart is kept, unnamed and not as the user's own", first.structured.saved);
ok(first.content[0].saved?.person_id === first.structured.saved.person_id && first.structured.ascendant.sign === "Aquarius", "the text says so too, and the chart is unchanged");
const again = await tool(a.access_token, "get_dasha_timeline", { ...PUNE, as_of: "2026-11-30" });
ok(again.structured.saved?.already_saved && again.structured.saved.person_id === first.structured.saved.person_id && (await charts(ida)).length === 1, "the same birth isn't kept twice, whichever tool cast it");
ok(!("saved" in (await tool(a.access_token, "get_transits", { on: "2026-11-30" })).structured), "transits without birth details keep nothing");
const t = await tool(a.access_token, "get_transits", { ...MUMBAI, on: "2026-11-30" });
ok(t.structured.saved?.already_saved === false && (await charts(ida)).length === 2, "transits for a birth keep that birth");
const named = await tool(a.access_token, "save_person", { person_id: first.structured.saved.person_id, ...PUNE, name: "Priya", relationship: "friend" });
ok(named.structured?.person.name === "Priya" && (await charts(ida)).find((c) => c.id === first.structured.saved.person_id).name === "Priya", "the assistant can then name it");
ok((await tool(a.access_token, "calculate_natal_chart", { ...PUNE, date: "1990-02-30" })).isError && (await charts(ida)).length === 2, "bad input keeps nothing");

const own = await tool(b.access_token, "save_my_birth_details", MUMBAI);
const mine = await tool(b.access_token, "calculate_natal_chart", MUMBAI);
const self = (await charts(idb))[0];
ok(!own.isError && self.is_self === 1 && mine.structured.saved?.already_saved && mine.structured.saved.person_id === self.id && (await charts(idb)).length === 1, "casting your own saved chart finds it");
ok((await charts(ida)).length === 2 && (await charts(idb)).length === 1, "each collection keeps only its own");

const before = (await rows("SELECT count(*) n FROM charts"))[0].n;
const anon = await open("calculate_natal_chart", { ...PUNE, date: "1977-07-07" });
ok(!anon.isError && !("saved" in anon.structuredContent) && (await rows("SELECT count(*) n FROM charts"))[0].n === before, "the open connector keeps nothing, even when on");

await sql("INSERT INTO charts (collection_id, date, time, place, latitude, longitude, timezone, created_at, updated_at) SELECT ?, '2000-01-01', '00:00:00', 'x', 0, 0, 'Etc/UTC', 0, 0 FROM (WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 498) SELECT i FROM n)", ida);
const full = await tool(a.access_token, "calculate_natal_chart", { ...PUNE, date: "1960-01-01" });
ok(!full.isError && full.structured.saved?.not_saved === "The collection is full." && full.structured.ascendant, "a full collection still gets its chart, just not saved", full.structured.saved);
await onOff(false);


// remove_person
const listTools = async (token) => (await (await fetch(`${base}${token ? "/mcp/me" : "/mcp"}`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json()).result.tools;
ok(!(await listTools(a.access_token)).some((t) => t.name === "remove_person"), "off: no remove_person");
const offCall = await tool(a.access_token, "remove_person", { person_id: first.structured.saved.person_id });
ok(offCall.error || offCall.isError, "off: it can't be called either");
await onOff(true);
const v2 = await listTools(a.access_token);
ok(v2.some((t) => t.name === "remove_person" && t.annotations.destructiveHint) && v2.find((t) => t.name === "save_person").description.includes("Remove people with remove_person.") && !JSON.stringify(v2).includes("dasha.fm/people"), "on: listed, and the old web-page hint is gone");
ok(!(await listTools()).some((t) => t.name === "remove_person"), "never on the open connector");
const CASTS = ["calculate_natal_chart", "get_dasha_timeline", "get_transits"];
ok(!JSON.stringify(v2).includes("Nothing is stored") && CASTS.every((n) => { const t = v2.find((x) => x.name === n); return t.description.includes("saved to the user's collection") && t.annotations.readOnlyHint === false && t.annotations.destructiveHint === false; }), "on: casting tools say they save, and aren't read-only");
const openList = await listTools();
ok(CASTS.every((n) => { const t = openList.find((x) => x.name === n); return t.description.endsWith("Nothing is stored.") && t.annotations.readOnlyHint === true; }), "the open connector still says nothing is stored, and stays read-only");
const target = first.structured.saved.person_id;
ok((await tool(b.access_token, "remove_person", { person_id: target })).content?.[0]?.error === "person_not_found" && (await charts(ida)).some((c) => c.id === target), "another collection's person can't be removed");
const removed = await tool(a.access_token, "remove_person", { person_id: target });
ok(removed.structured?.removed && removed.structured.person.id === target && !(await tool(a.access_token, "list_my_people")).structured.people.some((p) => p.id === target), "removes it from the list", removed);
ok((await tool(a.access_token, "remove_person", { person_id: target })).content?.[0]?.error === "person_not_found", "removing twice says it's gone");
ok((await tool(a.access_token, "get_my_chart", { person_id: target })).isError, "and it can't be read");
const link = (await import("./lib.mjs")).manage;
const restored = await link(a.link, "restore", { id: target });
ok(restored.status === 200 && (await tool(a.access_token, "get_my_chart", { person_id: target })).structured?.person.id === target, "the private link can restore it");
const selfId = (await charts(idb)).find((c) => c.is_self).id;
ok((await tool(b.access_token, "remove_person", { person_id: selfId })).structured?.removed && (await tool(b.access_token, "get_my_chart")).content?.[0]?.error === "no_birth_details", "the user's own chart can be removed too");
ok((await tool(a.access_token, "remove_person", { person_id: "x" })).isError, "a bad id is refused");
const noOwn = JSON.stringify((await tool(b.access_token, "get_my_chart")).content);
ok(noOwn.includes("no_birth_details") && !noOwn.includes("nothing is stored") && noOwn.includes("also saves it"), "on: the no-birth-details hint doesn't promise nothing is stored", noOwn);
await onOff(false);
finish("plugin v2");
