// CHART_WIDGET: the chart tools point at an MCP Apps view and send it the chart as SVG in _meta.
import { base, connect, finish, mcp, ok, MUMBAI, PUNE } from "./lib.mjs";
const onOff = (on) => fetch(`${base}/__widget${on ? "?on=true" : ""}`);
const H = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const open = async (method, params) => (await (await fetch(`${base}/mcp`, { method: "POST", headers: H, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json());
const URI = "ui://dasha-fm/natal-chart.html", KEY = "dasha.fm/chart";
const pictured = (tools) => tools.filter((t) => t._meta?.ui?.resourceUri === URI).map((t) => t.name).sort().join(",");

// Off (as in production): nothing changes.
const off = await open("tools/call", { name: "calculate_natal_chart", arguments: PUNE });
ok(!off.result._meta?.[KEY], "off: no picture in the result");
ok(pictured((await open("tools/list", {})).result.tools) === "", "off: no tool points at the widget");
ok((await open("resources/list", {})).result.resources.length === 0, "off: no resources");
ok((await open("resources/read", { uri: URI })).error?.code === -32602, "off: the widget can't be read");

await onOff(true);
try {
  const tools = (await open("tools/list", {})).result.tools;
  ok(pictured(tools) === "calculate_natal_chart", "on: the open chart tool points at the widget", tools.map((t) => t._meta));
  ok(tools.find((t) => t.name === "calculate_natal_chart")._meta["openai/outputTemplate"] === URI, "on: and names it for ChatGPT");
  const res = (await open("resources/list", {})).result.resources;
  ok(res.length === 1 && res[0].uri === URI && res[0].mimeType === "text/html;profile=mcp-app", "on: the widget is listed", res);
  const read = (await open("resources/read", { uri: URI })).result?.contents?.[0];
  ok(read?.mimeType === "text/html;profile=mcp-app" && read.text.startsWith("<!doctype html>") && read.text.includes("ui/initialize"), "on: the widget reads as an MCP Apps view");
  ok(!/https?:\/\/(?!www\.w3\.org)/.test(read.text) && read._meta.ui.csp.connectDomains.length === 0, "on: the widget fetches nothing");
  ok((await open("resources/read", { uri: "ui://dasha-fm/other.html" })).error?.code === -32602, "on: other resources aren't found");

  const call = (await open("tools/call", { name: "calculate_natal_chart", arguments: PUNE })).result;
  const pic = call._meta?.[KEY];
  ok(pic?.caption === "Aquarius ascendant · Moon in Chitra 2", "the caption names the ascendant and Moon", pic?.caption);
  ok(pic?.svg.startsWith("<svg") && pic.svg.endsWith("</svg>"), "the picture is an SVG");
  ok(pic?.svg.includes('data-house="1" data-sign="11"'), "Pune: Aquarius (11) in house 1");
  ok(/data-house="8" data-sign="6">.*?<tspan>Mo<\/tspan>.*?<\/g>/.test(pic?.svg ?? ""), "Pune: the Moon is in Virgo, house 8");
  ok(!JSON.stringify(call.content).includes("<svg") && !JSON.stringify(call.structuredContent).includes("<svg"), "the model's content is unchanged");
  ok(JSON.stringify(call.content) === JSON.stringify(off.result.content) && JSON.stringify(call.structuredContent) === JSON.stringify(off.result.structuredContent), "content and structuredContent identical to off");
  ok(!(await open("tools/call", { name: "get_dasha_timeline", arguments: PUNE })).result._meta?.[KEY], "other tools send no picture");
  ok(!(await open("tools/call", { name: "calculate_natal_chart", arguments: { ...PUNE, date: "nope" } })).result._meta?.[KEY], "errors send no picture");

  const a = await connect();
  const mine = (await mcp(a.access_token, "tools/list", {})).body.result.tools;
  ok(pictured(mine) === "calculate_natal_chart,get_my_chart", "collection: both chart tools point at the widget", pictured(mine));
  await mcp(a.access_token, "tools/call", { name: "save_my_birth_details", arguments: PUNE });
  const got = (await mcp(a.access_token, "tools/call", { name: "get_my_chart", arguments: {} })).body.result;
  ok(got._meta?.[KEY]?.svg.includes('data-sign="11"'), "collection: get_my_chart sends the picture");
  ok(got._meta[KEY].caption === "You · Aquarius ascendant · Moon in Chitra 2", "collection: the user's own unnamed chart says You", got._meta[KEY].caption);
  await fetch(`${base}/__plugin2?on=true`);
  const cast = (await mcp(a.access_token, "tools/call", { name: "calculate_natal_chart", arguments: MUMBAI })).body.result;
  ok(cast._meta[KEY].caption.startsWith("Aquarius ascendant"), "collection: a new, unnamed cast has no name", cast._meta[KEY].caption);
  const id = cast.structuredContent.saved.person_id;
  await mcp(a.access_token, "tools/call", { name: "save_person", arguments: { person_id: id, ...MUMBAI, name: "Priya <b>" } });
  const priya = (await mcp(a.access_token, "tools/call", { name: "get_my_chart", arguments: { person_id: id } })).body.result._meta[KEY];
  ok(priya.caption.startsWith("Priya <b> · ") && priya.svg.includes("<title>Priya &lt;b&gt;: North Indian birth chart</title>"), "collection: a saved person's chart is captioned with their name, escaped in the SVG", priya);
  const again = (await mcp(a.access_token, "tools/call", { name: "calculate_natal_chart", arguments: MUMBAI })).body.result._meta[KEY];
  ok(again.caption.startsWith("Priya <b> · "), "collection: casting a saved birth again names them", again.caption);
} finally {
  await onOff(false);
  await fetch(`${base}/__plugin2`);
}
finish("widget");
