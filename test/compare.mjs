// COMPARE_CHARTS: compare_charts on both connectors. Chart facts only; the open connector keeps nothing.
import { base, connect, finish, mcp, ok, rows, MUMBAI, PUNE } from "./lib.mjs";
const flag = (name, on) => fetch(`${base}/__${name}${on ? "?on=true" : ""}`);
const H = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const open = async (method, params) => (await (await fetch(`${base}/mcp`, { method: "POST", headers: H, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json());
const cmp = async (people) => (await open("tools/call", { name: "compare_charts", arguments: { people } })).result;
const mine = async (token, people) => (await mcp(token, "tools/call", { name: "compare_charts", arguments: { people } })).body.result;
const SIGNS = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"];
const BODIES = ["Sun", "Moon", "Mars", "Mercury", "Jupiter", "Venus", "Saturn", "Rahu", "Ketu"];
const houseIn = (host, sign) => ((SIGNS.indexOf(sign) - SIGNS.indexOf(host.ascendant.sign) + 12) % 12) + 1;
const arc = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };
const point = (p, name) => (name === "Ascendant" ? p.ascendant : p.planets[name]);
const LONDON = { date: "1985-07-20", time: "23:15", latitude: 51.5074, longitude: -0.1278, timezone: "Europe/London" };
const all = async () => (await rows("SELECT count(*) n FROM charts"))[0].n;

const listed = async () => (await open("tools/list", {})).result.tools.map((t) => t.name);
ok(!(await listed()).includes("compare_charts"), "off: not listed");
ok((await open("tools/call", { name: "compare_charts", arguments: { people: [PUNE, MUMBAI] } })).error?.code === -32602, "off: can't be called");

await flag("compare", true);
try {
  const tool = (await open("tools/list", {})).result.tools.find((t) => t.name === "compare_charts");
  ok(tool && tool.inputSchema.properties.people.type === "array" && tool.inputSchema.properties.people.maxItems === 8, "on: listed with up to 8 people", tool);
  const item = tool.inputSchema.properties.people.items.properties;
  ok(!item.person_id && !item.relationship && item.date && item.time && item.place && item.name, "open: birth details and an optional name, no person_id", Object.keys(item));
  ok(tool.annotations.readOnlyHint && /Nothing is stored\.$/.test(tool.description), "open: read-only, stores nothing");
  ok(!/\b(compatib|harmon|good|bad|strong|weak|benefic|malefic|favou?rable|challeng)/i.test(tool.description + JSON.stringify(tool.inputSchema)), "the tool text states facts, no judgements");

  // Two charts: everything checks out against the charts themselves.
  const before = await all();
  const two = await cmp([{ ...PUNE, name: "Priya" }, MUMBAI]);
  const [a, b] = two.structuredContent?.people ?? [];
  ok(!two.isError && a.position === 1 && a.name === "Priya" && b.position === 2 && b.name === null, "two people, in order, with the name given", two);
  ok(a.ascendant.sign === "Aquarius" && a.planets.Moon.nakshatra === "Chitra" && a.planets.Moon.pada === 2 && a.planets.Moon.house === 8, "Pune pinned: Aquarius rising, Moon Chitra 2 in the 8th");
  ok(a.birth.date === "1990-03-14" && a.birth.time === "06:40" && a.birth.timezone === "Asia/Kolkata", "birth details echoed");
  const pair = two.structuredContent.pairs;
  ok(pair.length === 1 && pair[0].a === 1 && pair[0].b === 2, "one pair");
  const p = pair[0];
  ok(BODIES.every((n) => p.b_planets_in_a_houses[n] === houseIn(a, b.planets[n].sign) && p.a_planets_in_b_houses[n] === houseIn(b, a.planets[n].sign)), "houses in the other chart are counted from its ascendant sign");
  const pts = [...BODIES, "Ascendant"];
  const wantSame = pts.flatMap((x) => pts.filter((y) => point(a, x).sign === point(b, y).sign).map((y) => `${x}/${y}`)).sort();
  const gotSame = p.same_sign.flatMap((g) => g.a.flatMap((x) => g.b.map((y) => (point(a, x).sign === g.sign && point(b, y).sign === g.sign ? `${x}/${y}` : "WRONG")))).sort();
  ok(JSON.stringify(gotSame) === JSON.stringify(wantSame), "same_sign lists every sign both charts have points in", p.same_sign);
  const wantOrb = pts.flatMap((x) => pts.filter((y) => arc(point(a, x).longitude, point(b, y).longitude) <= 8).map((y) => `${x}/${y}`)).sort();
  ok(JSON.stringify(p.within_orb.map((c) => `${c.a_body}/${c.b_body}`).sort()) === JSON.stringify(wantOrb), "within_orb lists every pair within 8°");
  ok(p.within_orb.every((c) => Math.abs(c.orb_degrees - arc(point(a, c.a_body).longitude, point(b, c.b_body).longitude)) <= 0.06), "orbs are right");
  const SPECIAL = { Mars: [4, 7, 8], Jupiter: [5, 7, 9], Saturn: [3, 7, 10] };
  const wantAsp = ["a", "b"].flatMap((side) => {
    const [from, to] = side === "a" ? [a, b] : [b, a];
    return BODIES.flatMap((body) => (SPECIAL[body] ?? [7]).flatMap((n) => {
      const sign = SIGNS[(SIGNS.indexOf(from.planets[body].sign) + n - 1) % 12];
      const onto = pts.filter((t) => point(to, t).sign === sign);
      return onto.length ? [`${side}:${body}:${n}:${sign}:${onto.join(",")}`] : [];
    }));
  }).sort();
  const gotAsp = [["a", p.a_aspects_on_b], ["b", p.b_aspects_on_a]].flatMap(([side, by]) => Object.entries(by).flatMap(([body, hits]) => hits.map((x) => `${side}:${body}:${parseInt(x.aspect)}:${x.sign}:${x.onto.join(",")}`))).sort();
  ok(JSON.stringify(gotAsp) === JSON.stringify(wantAsp), "aspects: every graha drishti that lands on the other's grahas or ascendant", { gotAsp, wantAsp });
  ok(two.structuredContent.conventions.ayanamsa && two.structuredContent.conventions.conjunction_orb_degrees === 8 && /Saturn the 3rd and 10th/.test(two.structuredContent.conventions.aspects), "conventions say how");
  ok(!two.structuredContent.notes, "no notes when times are known");
  ok(two.content.length === 1 && JSON.stringify(JSON.parse(two.content[0].text)) === JSON.stringify(two.structuredContent), "the text is the same data, nothing else");

  // The same birth twice: every body sits on itself.
  const self = (await cmp([PUNE, PUNE])).structuredContent.pairs[0];
  ok(BODIES.every((n) => self.within_orb.some((c) => c.a_body === n && c.b_body === n && c.orb_degrees === 0)) && self.b_planets_in_a_houses.Moon === 8, "a chart against itself: each body conjunct itself, houses as its own");

  // Up to eight, every pair once.
  const three = (await cmp([PUNE, MUMBAI, { ...LONDON, time_is_approximate: true }])).structuredContent;
  ok(JSON.stringify(three.pairs.map((x) => [x.a, x.b])) === "[[1,2],[1,3],[2,3]]", "three people: three pairs");
  ok(three.notes?.length === 1 && three.notes[0].startsWith("Person 3: Birth time is approximate"), "an approximate time is noted for that person", three.notes);
  const eight = await cmp(Array.from({ length: 8 }, (_, i) => ({ ...PUNE, date: `199${i}-03-14` })));
  ok(!eight.isError && eight.structuredContent.pairs.length === 28, "eight people: 28 pairs");

  // Input problems are readable tool errors.
  const bad = async (people, want, name) => { const r = await open("tools/call", { name: "compare_charts", arguments: { people } }); ok(r.result?.isError && r.result.content[0].text.includes(want), name, r); };
  await bad([PUNE], "2 to 8 people", "one person is too few");
  await bad(Array(9).fill(PUNE), "2 to 8 people", "nine is too many");
  await bad("Pune", "is not an array", "people must be a list");
  await bad([PUNE, { ...MUMBAI, date: "15/03/1990" }], "Person 2: Birth date must be an ISO 8601 date", "a bad entry says which person");
  await bad([PUNE, 5], "Person 2: pass an object", "a non-object entry says which person");
  await bad([PUNE, { ...MUMBAI, name: "x".repeat(81) }], "Person 2: Name is too long", "names are checked");
  ok((await all()) === before, "the open connector stores nothing");

  // Collection connector.
  const c = await connect(), other = await connect();
  const id = (await rows("SELECT collection_id id FROM oauth_grants ORDER BY id DESC LIMIT 2"))[1].id;
  const ctool = (await mcp(c.access_token, "tools/list", {})).body.result.tools.find((t) => t.name === "compare_charts");
  ok(ctool.inputSchema.properties.people.items.properties.person_id && !ctool.inputSchema.properties.people.items.properties.relationship, "collection (v2 off): person_id, no relationship");
  await mcp(c.access_token, "tools/call", { name: "save_my_birth_details", arguments: PUNE });
  const me = (await rows("SELECT id FROM charts WHERE collection_id = ? AND is_self = 1", id))[0].id;
  const n0 = await all();
  const offKeep = await mine(c.access_token, [{ person_id: me }, MUMBAI]);
  ok(!offKeep.isError && offKeep.structuredContent.people[0].person.is_self && offKeep.structuredContent.people[0].ascendant.sign === "Aquarius" && !("saved" in offKeep.structuredContent.people[1]) && (await all()) === n0, "v2 off: a saved person by id, and nothing kept", offKeep);

  await flag("plugin2", true);
  const vtool = (await mcp(c.access_token, "tools/list", {})).body.result.tools.find((t) => t.name === "compare_charts");
  ok(vtool.inputSchema.properties.people.items.properties.relationship && /kept in the user's collection/.test(vtool.description) && vtool.annotations.readOnlyHint === false && vtool.annotations.destructiveHint === false, "v2: relationship, says births are kept, and isn't read-only");
  const kept = await mine(c.access_token, [{ person_id: me }, MUMBAI, { ...LONDON, name: "Sam", relationship: "friend" }]);
  const [k0, k1, k2] = kept.structuredContent.people;
  ok(!("saved" in k0) && k1.saved?.already_saved === false && k2.saved?.already_saved === false, "v2: new births are kept, saved people aren't touched", kept.structuredContent.people.map((x) => x.saved));
  const r1 = (await rows("SELECT * FROM charts WHERE id = ?", k1.saved.person_id))[0], r2 = (await rows("SELECT * FROM charts WHERE id = ?", k2.saved.person_id))[0];
  ok(r1.name === null && r1.relationship === null && r1.is_self === 0 && r1.collection_id === id, "no name or relationship given: kept unnamed");
  ok(r2.name === "Sam" && r2.relationship === "friend" && k2.person.name === "Sam", "a name and relationship given: kept with them");
  const again = await mine(c.access_token, [MUMBAI, { ...LONDON, name: "Someone else" }, { ...PUNE, name: "Not me" }]);
  const [g0, g1, g2] = again.structuredContent.people;
  ok(g0.saved.already_saved && g0.saved.person_id === k1.saved.person_id && g1.saved.person_id === k2.saved.person_id && g2.saved.person_id === me, "the same births aren't kept twice", again.structuredContent.people.map((x) => x.saved));
  ok((await rows("SELECT name FROM charts WHERE id = ?", k2.saved.person_id))[0].name === "Sam" && (await rows("SELECT name FROM charts WHERE id = ?", me))[0].name === null, "an existing name, or the user's own chart, isn't overwritten");
  const named = await mine(c.access_token, [MUMBAI, { ...MUMBAI, name: "Asha", relationship: "family" }]);
  ok(named.structuredContent.people[1].person.name === "Asha" && (await rows("SELECT name, relationship FROM charts WHERE id = ?", k1.saved.person_id))[0].relationship === "family", "an unnamed saved birth takes a name given later");
  const n1 = await all();
  const badKeep = await mine(c.access_token, [{ ...LONDON, date: "1985-07-21" }, { ...MUMBAI, date: "nope" }]);
  ok(badKeep.isError && (await all()) === n1, "a bad entry keeps nothing");
  const both = await mine(c.access_token, [{ person_id: me, ...MUMBAI }, PUNE]);
  ok(both.isError && JSON.parse(both.content[0].text).message.includes("Person 1: pass either person_id or birth details"), "person_id and birth details together is an error");
  const theirs = await mine(other.access_token, [{ person_id: me }, PUNE]);
  ok(theirs.isError && JSON.parse(theirs.content[0].text).message.includes("no saved person has person_id"), "another collection's person_id isn't found");
  const openId = await cmp([{ person_id: me }, PUNE]);
  ok(openId.isError && (await all()) === n1, "person_id means nothing on the open connector");
  await flag("plugin2", false);

  // With the widget: the pictures, and the model's content unchanged.
  await flag("widget", true);
  const pic = await cmp([{ ...PUNE, name: "Priya" }, MUMBAI, LONDON]);
  const w = pic._meta?.["dasha.fm/chart"];
  ok(w?.charts.length === 3 && w.overlays.length === 2 && w.charts[0].name === "Priya" && w.charts[1].name === "Person 2" && w.caption === "Priya · Person 2 · Person 3", "widget: a chart each, the others overlaid on the first", w && { ...w, charts: w.charts.map((x) => x.name), overlays: w.overlays.map((x) => x.name) });
  ok(w.overlays[0].svg.includes('class="dc-o"') && (w.overlays[0].svg.match(/dc-b/g) ?? []).length >= 10 && w.overlays[0].svg.includes('data-sign="11"'), "widget: the overlay is the first person's houses with the other's 10 points");
  ok(!JSON.stringify(pic.content).includes("<svg"), "widget: nothing for the model");
  await flag("widget", false);
} finally {
  await flag("compare", false);
  await flag("plugin2", false);
  await flag("widget", false);
}
finish("compare");
