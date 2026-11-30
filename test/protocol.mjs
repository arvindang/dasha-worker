// node test/protocol.mjs [url]: checks /mcp against the responses captured from Rails (goldens/protocol.json).
import fs from "node:fs";
const base = process.argv[2] ?? "http://localhost:8799";
const want = JSON.parse(fs.readFileSync(new URL("../goldens/protocol.json", import.meta.url)));
let pass = 0; const fails = [];
const ok = (cond, name, detail = "") => { if (cond) pass++; else { fails.push(name); console.log(`✗ ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`.slice(0, 600)); } };
const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
const origin = new URL(base).origin;
// The new SDK tags every 2026 result with the server's identity; Rails tagged discover only.
const untagged = (v) => v?.result?._meta ? { ...v, result: Object.fromEntries(Object.entries(v.result).filter(([k]) => k !== "_meta")) } : v;
const norm = (v) => JSON.stringify(sort(v)).replaceAll(origin, "https://dasha.fm");
const same = (a, b, name) => ok(norm(a) === norm(b), name, { want: norm(b).slice(0, 230), got: norm(a).slice(0, 230) });
const J = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "openai-mcp", version: "1.0.0" }, "io.modelcontextprotocol/clientCapabilities": {} };
const raw = async (body, headers = J, method = "POST", path = "/mcp") => {
  const r = await fetch(base + path, { method, headers, body: method === "POST" ? body : undefined, redirect: "manual" });
  const t = await r.text(); let b; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, type: r.headers.get("content-type"), allow: r.headers.get("allow"), location: r.headers.get("location"), body: b };
};
const rpc = (method, params, headers = {}) => raw(JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params !== undefined && { params }) }), { ...J, ...headers });
const modern = (method, params, extra = {}) => rpc(method, { ...params, _meta: meta }, { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...extra });
const tool = (name, args) => rpc("tools/call", { name, arguments: args });
const pune = { date: "1990-03-14", time: "06:40", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata", place: "Pune, India" };
const init = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } };
const parsed = (r) => ({ ...r.body, result: r.body.result && { ...r.body.result, content: r.body.result.content.map((c) => { try { return { ...c, text: JSON.parse(c.text) }; } catch { return c; } }) } });

// Discovery and tool listing, both protocol generations
for (const v of ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]) {
  const r = await rpc("initialize", { ...init, protocolVersion: v });
  ok(r.status === 200 && r.body.result?.protocolVersion === v, `initialize ${v}`, r);
  ok(r.type.startsWith("application/json"), `initialize ${v} answers JSON`, r.type);
  const w = want["open.initialize"].body.result;
  ok(r.body.result.instructions === w.instructions, `instructions ${v}`);
  same(r.body.result.capabilities, w.capabilities, `capabilities ${v}`);
}
same((await rpc("initialize", { ...init, protocolVersion: "2025-11-25" })).body, want["open.initialize.2025-11-25"].body, "initialize 2025-11-25 identical");
const disc = await modern("server/discover", {});
same(disc.body.result.instructions, want["open.discover"].body.result.instructions, "discover instructions");
ok(disc.body.result.supportedVersions.includes("2026-07-28"), "discover lists 2026-07-28", disc.body.result.supportedVersions);
same(disc.body, want["open.discover"].body, "discover identical");
same((await rpc("tools/list", {}, { "MCP-Protocol-Version": "2025-06-18" })).body, want["open.tools.legacy"].body, "tools/list (2025) identical");
same(untagged((await modern("tools/list", {})).body), want["open.tools.modern"].body, "tools/list (2026) identical");
ok((await rpc("tools/list", {})).body.result.tools.every((t) => t.annotations.readOnlyHint), "every open tool is read-only");

// Tool calls
same(parsed(await tool("calculate_natal_chart", pune)), parsed(want["args.valid"]), "Pune chart identical");
const call26 = await modern("tools/call", { name: "calculate_natal_chart", arguments: pune }, { "Mcp-Name": "calculate_natal_chart" });
same(untagged(parsed(call26)), parsed(want["raw.modern_call"]), "Pune chart (2026) identical");
same(untagged(parsed(await modern("tools/call", { name: "calculate_natal_chart", arguments: { ...pune, time: "noon" } }, { "Mcp-Name": "calculate_natal_chart" }))), parsed(want["raw.modern_error"]), "tool error (2026) identical");
for (const [key, name, args] of [
  ["open.missing_args", "calculate_natal_chart", {}], ["args.missing_time", "calculate_natal_chart", { ...pune, time: undefined }],
  ["args.string_latitude", "calculate_natal_chart", { ...pune, latitude: "18.5204", longitude: "73.8567" }], ["args.string_bool", "calculate_natal_chart", { ...pune, time_is_approximate: "true" }],
  ["args.null_place", "calculate_natal_chart", { ...pune, place: null, timezone: null }], ["args.numeric_date", "calculate_natal_chart", { ...pune, date: 19900314 }],
  ["args.numeric_time", "calculate_natal_chart", { ...pune, time: 640 }], ["args.bad_format_date", "calculate_natal_chart", { ...pune, date: "14 March 1990" }],
  ["args.blank_date", "calculate_natal_chart", { ...pune, date: "" }], ["args.null_date", "calculate_natal_chart", { ...pune, date: null }],
  ["args.extra", "calculate_natal_chart", { ...pune, name: "Astrid", house_system: "placidus" }], ["args.array_place", "calculate_natal_chart", { ...pune, place: ["Pune"] }],
  ["args.query_missing", "find_birth_place", {}], ["args.query_number", "find_birth_place", { query: 5 }],
]) same(parsed(await tool(name, args)), parsed(want[key]), key);
same(parsed(await rpc("tools/call", { name: "calculate_natal_chart", arguments: null })).result, parsed(want["args.null"]).result, "args.null");
ok((await rpc("tools/call", { name: "get_transits", arguments: null })).body.result?.isError === false, "null arguments mean none");
ok((await raw("x".repeat(1_100_000))).status === 413, "oversized body is a 413");
for (const [key, name] of [["open.unknown_tool", "nope"], ["args.account_tool_on_open", "get_my_chart"]]) same((await tool(name, {})).body, want[key].body, key);

// Places, mocked
const t = async (name, args) => { const r = (await tool(name, args)).body.result; return { err: r.isError, json: JSON.parse(r.content[0].text), text: r.content[0].text }; };
const pl = (await t("find_birth_place", { query: " Pune, India " })).json;
same(pl.matches, [{ name: "Pune, Maharashtra, India", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata" }], "find_birth_place");
ok((await t("find_birth_place", { query: "Springfield" })).json.matches.length === 3, "at most three matches");
ok((await t("find_birth_place", { query: "no state" })).json.matches[0].name === "Singapore, Singapore", "missing state is skipped");
for (const q of ["Nowhereville", "down", "garbage", "timeout", "no zone", "x"]) { const r = await t("find_birth_place", { query: q }); ok(r.err && r.json.error === "not_found", `place "${q}" is a readable error`, r); }
const byPlace = await t("calculate_natal_chart", { date: "1990-03-14", time: "06:40", place: "Pune, India" });
ok(byPlace.json.ascendant.sign === "Aquarius" && byPlace.json.planets.Moon.nakshatra === "Chitra" && byPlace.json.planets.Moon.pada === 2, "Pune by name: Aquarius rising, Moon in Chitra 2");
ok((await t("calculate_natal_chart", { date: "1990-03-14", time: "06:40", place: "down" })).json.error === "invalid_input", "geocoder down is a tool error");
const before = (await (await fetch(`${base}/__test`)).json()).calls.length;
await t("find_birth_place", { query: "PUNE, india" });
ok((await (await fetch(`${base}/__test`)).json()).calls.length === before, "repeat lookups are cached");
const dasha = await t("get_dasha_timeline", { ...pune, as_of: "2026-11-24" });
ok(dasha.json.current_mahadasha.lord === "Jupiter", "Pune is in Jupiter mahadasha in 2026", dasha.json.current_mahadasha);

// Inputs that used to cast a wrong chart
const pm = await t("calculate_natal_chart", { ...pune, time: "06:40:30 PM" });
ok(pm.json.birth.time === "18:40", "06:40:30 PM is the evening", pm.json.birth);
for (const bad of ["24:00", "06:40Z", "06:40+05:30", "6:40 -0800", "6:4", "13:00 AM", "06:40 UTC"]) ok((await t("calculate_natal_chart", { ...pune, time: bad })).err, `time "${bad}" asks for a correction`);
for (const bad of ["1990-03", "90-03-14", "03/14/1990"]) ok((await t("calculate_natal_chart", { ...pune, date: bad })).err, `date "${bad}" asks for a correction`);
ok((await t("get_transits", { on: "2026-12-01", user_timezone: "America/Havana" })).json.computed_at === "2026-12-01T16:00:00Z", "Havana stays on daylight time in late 2026");

// HTTP edges
const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
same((await raw(JSON.stringify([ping, { ...ping, id: 2 }]))).body, want["raw.batch"].body, "batches are refused, as in Rails");
ok((await raw(JSON.stringify(Array(50).fill(ping)))).status === 400, "a big batch is refused too");
const stream = (mb) => new ReadableStream({ start(c) { const chunk = new TextEncoder().encode("x".repeat(1e5)); for (let i = 0; i < mb * 10; i++) c.enqueue(chunk); c.close(); } });
ok((await fetch(`${base}/mcp`, { method: "POST", headers: J, body: stream(3), duplex: "half" })).status === 413, "an oversized stream without a length is a 413");
ok((await t("calculate_natal_chart", { ...pune, place: "x".repeat(201) })).err, "an overlong place is refused");
ok((await raw("{nope")).status === 400 && (await raw("{nope")).body.error?.code === -32700, "bad JSON is a 400 parse error");
ok((await raw("")).status === 400, "empty body is a 400");
ok((await raw(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), { ...J, Accept: "application/json" })).status === 406, "JSON-only Accept is a 406");
ok((await raw("{}", { ...J, "Content-Type": "text/plain" })).status === 415, "text/plain is a 415");
ok((await raw(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).status === 202, "notification is a 202");
ok((await rpc("ping", undefined)).status === 200, "ping");
ok((await rpc("nope/nope", undefined)).body.error?.code === -32601, "unknown method");
for (const [m, k] of [["prompts/list", "prompts"], ["resources/list", "resources"], ["resources/templates/list", "resourceTemplates"]]) ok((await rpc(m, undefined)).body.result?.[k]?.length === 0, `${m} is empty`);
ok((await rpc("logging/setLevel", { level: "info" })).body.result, "logging/setLevel accepted");
ok((await rpc("ping", undefined, { "MCP-Protocol-Version": "1999-01-01" })).status === 400, "unknown protocol header is a 400");
ok((await rpc("ping", undefined, { Origin: "https://evil.example" })).status === 403, "foreign Origin is a 403");
ok((await rpc("tools/list", { _meta: meta })).status === 400, "2026 envelope without headers is a 400");
for (const m of ["GET", "DELETE"]) { const r = await raw(null, {}, m); ok(r.status === 405 && r.allow === "POST", `${m} /mcp is a 405`); }
const lost = await raw(null, {}, "GET", "/some/old/page"); ok(lost.status === 302 && lost.location === "/#", "unknown URLs go home");

// Privacy: usage points carry the tool, endpoint and outcome, nothing else
const { points } = await (await fetch(`${base}/__test`)).json();
ok(points.length > 20 && points.every((p) => p.blobs.length === 3 && p.blobs[1] === "open" && ["ok", "invalid", "failed"].includes(p.blobs[2]) && p.indexes[0] === p.blobs[0]), "usage points hold counts only", points[0]);
ok(!/1990|Pune|18\.52|Kolkata/.test(JSON.stringify(points)), "no birth details in usage points");
console.log(`${pass} passed, ${fails.length} failed`);
process.exit(fails.length ? 1 : 0);
