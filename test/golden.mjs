// node test/golden.mjs [url]: replays the Rails goldens (goldens/cases.json.gz) inside workerd.
// Differences must fall in one of the deliberate groups below, or the run fails.
import fs from "node:fs";
import zlib from "node:zlib";
const base = process.argv[2] ?? "http://localhost:8798";
const cases = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL("../goldens/cases.json.gz", import.meta.url))));
const parse = (t) => { try { return JSON.parse(t); } catch { return t; } };
const diff = (a, b, path = "") => {
  if (Object.is(a, b) || (a === 0 && b === 0)) return [];
  if (a && b && typeof a === "object" && typeof b === "object") return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diff(a[k], b[k], `${path}.${k}`));
  return [`${path}: want ${JSON.stringify(a)} got ${JSON.stringify(b)}`];
};
// Inputs Rails guessed at, which now ask for a correction (or, for the first, are read correctly).
const STRICTER = {
  time: new Set(["06:40:30 PM", "24:00", "6:4", "06:40Z", "06:40+05:30", "06:40:60", "06:40:61", "6:405 PM", "6:40 AMX"]),
  date: new Set(["1990-073", "1990-W11-3", "90-03-14", "0000-01-01", "-1990-03-14", "1990-03"]),
};
// Asked with the same instant, so only the timezone data can differ.
const zonedElsewhere = (c, want, have) => {
  const w = want.texts[0]?.birth?.utc, h = have.texts?.[0]?.birth?.utc;
  return w && h ? w !== h : null;
};
const tally = { identical: 0, "stricter input": 0, "timezone data": 0, unexpected: 0 };
const unexpected = []; const births = new Map();
for (let i = 0; i < cases.length; i += 50) {
  const batch = cases.slice(i, i + 50);
  const got = await (await fetch(base, { method: "POST", body: JSON.stringify(batch) })).json();
  batch.forEach((c, j) => {
    const want = { isError: c.result.isError, texts: c.result.texts.map(parse), structured: c.result.structured ?? undefined };
    const have = got[j].threw ? { threw: got[j].threw } : { isError: got[j].isError, texts: got[j].texts.map(parse), structured: got[j].structured };
    const d = diff(want, have), key = JSON.stringify([c.args.date, c.args.time, c.args.timezone]);
    if (!STRICTER[c.group] && zonedElsewhere(c, want, have)) births.set(key, c.args);
    if (!d.length) tally.identical++;
    else if (STRICTER[c.group]?.has(c.args[c.group])) tally["stricter input"]++;
    else if (zonedElsewhere(c, want, have) || (c.tool === "get_transits" && (births.has(key) || c.args.user_timezone))) tally["timezone data"]++;
    else { tally.unexpected++; unexpected.push({ tool: c.tool, args: c.args, diffs: d.slice(0, 3) }); }
  });
}
console.table(tally);
const recent = [...births.values()].filter((a) => a.date >= "1970" && a.date < "2127" && a.date.slice(0, 4) !== "2026");
console.log(`${births.size} births moved by timezone data; 1970-2126: ${recent.length}`, recent.map((a) => `${a.timezone} ${a.date}`));
for (const u of unexpected.slice(0, 15)) console.log(JSON.stringify(u).slice(0, 500));
process.exit(unexpected.length ? 1 : 0);
