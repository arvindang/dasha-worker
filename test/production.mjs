// node test/production.mjs: compares the Worker with the live Rails app on a small synthetic sample.
// Read-only, but each call adds to production's daily tool-call count.
import fs from "node:fs"; import zlib from "node:zlib";
const base = "http://localhost:8798";
const all = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL("../goldens/cases.json.gz", import.meta.url))));
const pick = (f, n) => { const x = all.filter(f); return Array.from({ length: Math.min(n, x.length) }, (_, i) => x[Math.floor(i * x.length / n)]); };
const year = (c) => Number(c.args.date?.slice(0, 4));
const probe = (tz, date, time, lat, lon) => ({ group: "probe", tool: "calculate_natal_chart", args: { date, time, latitude: lat, longitude: lon, timezone: tz } });
// Places with their own pre-1970 history (pass a JSON list of zones as argv[2]).
const zones = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2])) : [];
const own = zones.map((z, i) => ({ ...probe(z, `${1903 + (i * 17) % 66}-${String(1 + (i * 5) % 12).padStart(2, "0")}-15`, "06:40", 10, 10), group: "own-history" }));
const ties = [["Europe/Dublin", "1995-10-22", "01:23"], ["Europe/Dublin", "1975-10-26", "01:30"], ["Africa/Windhoek", "2002-04-07", "01:25"], ["Africa/El_Aaiun", "2021-04-11", "02:56"], ["America/New_York", "1955-10-30", "01:55"], ["Europe/Prague", "1947-04-20", "02:30"], ["Europe/Stockholm", "1943-07-15", "06:40"], ["Europe/Amsterdam", "1946-07-15", "06:40"]].map(([z, d, t]) => ({ ...probe(z, d, t, 10, 10), group: "tie" }));
const cases = [...own, ...ties,
  ...pick((c) => c.group === "birth" && year(c) <= 2126, 36), ...pick((c) => c.group === "edge", 6), ...pick((c) => c.group === "repeated", 6), ...pick((c) => c.group === "skipped", 4), ...pick((c) => c.group === "sky" && !c.result.isError, 3),
  probe("America/Sao_Paulo", "1966-03-01", "00:30", -23.5333, -46.6167), probe("America/Manaus", "1965-03-31", "23:31", -3.13, -60.02), probe("America/Sao_Paulo", "1966-02-28", "23:30", -23.5333, -46.6167), probe("Asia/Singapore", "1945-09-11", "23:30", 1.2833, 103.85), probe("Asia/Kolkata", "1990-03-14", "06:40", 18.5204, 73.8567),
];
const diff = (a, b, p = "") => a === b ? [] : a && b && typeof a === "object" && typeof b === "object" ? [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diff(a[k], b[k], `${p}.${k}`)) : [`${p}: prod ${JSON.stringify(a)} worker ${JSON.stringify(b)}`];
let same = 0, errors = 0; const tally = {};
for (const c of cases) {
  await new Promise((r) => setTimeout(r, 150));
  const t = (tally[c.group] ??= { total: 0, same: 0 }); t.total++;
  const r = await fetch("https://dasha.fm/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: c.tool, arguments: c.args } }) });
  const body = await r.json().catch(() => null);
  if (!body?.result) { errors++; console.log("no result", r.status, JSON.stringify(body).slice(0, 200)); continue; }
  const [w] = await (await fetch(base, { method: "POST", body: JSON.stringify([{ ...c, now: Math.floor(Date.now() / 1000) }]) })).json();
  const d = diff(body.result.structuredContent, w.structured);
  const ascii = body.result.content[1]?.text === w.texts[1];
  if (!d.length && ascii) { same++; t.same++; } else console.log("DIFF", c.group, c.tool, JSON.stringify(c.args), "ascii", ascii, d.slice(0, 2));
  if (process.env.VERBOSE && c.group === "probe") console.log("probe", c.args.timezone, c.args.date, c.args.time, "prod", body.result.structuredContent?.birth?.utc, "worker", w.structured?.birth?.utc);
}
console.table(tally);
console.log(`${same} of ${cases.length} identical to production, ${errors} errors`);
