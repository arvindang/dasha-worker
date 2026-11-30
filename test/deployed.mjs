// node test/deployed.mjs https://staging.dasha.fm: the Rails goldens that don't depend on today's
// date, replayed through a deployed Worker's /mcp. Paced under its rate limit.
import fs from "node:fs";
import zlib from "node:zlib";
const base = process.argv[2];
const cases = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL("../goldens/cases.json.gz", import.meta.url))))
  .filter((c) => c.tool === "calculate_natal_chart" || (c.tool === "get_dasha_timeline" && c.args.as_of) || (c.tool === "get_transits" && c.args.on && !c.args.date));
const parse = (t) => { try { return JSON.parse(t); } catch { return t; } };
const tally = { identical: 0, different: 0 }, samples = [];
for (let i = 0; i < cases.length; i += 4) {
  await Promise.all(cases.slice(i, i + 4).map(async (c) => {
    let r, res;
    for (let attempt = 0; attempt < 5; attempt++) {
      r = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: c.tool, arguments: c.args } }) }).catch(() => null);
      res = r?.ok ? (await r.json().catch(() => ({}))).result : undefined;
      if (res || (r && r.status < 429 && r.status !== 200)) break;
      await new Promise((ok) => setTimeout(ok, 5000));
    }
    const same = res && JSON.stringify(c.result.texts.map(parse)) === JSON.stringify(res.content.map((x) => parse(x.text))) && !!c.result.isError === !!res.isError;
    tally[same ? "identical" : "different"]++;
    if (!same) samples.push({ tool: c.tool, group: c.group, args: c.args, status: r?.status });
  }));
  await new Promise((r) => setTimeout(r, 900));
  if (i % 400 === 0) console.log(`${i} of ${cases.length}`, tally);
}
console.log(`${cases.length} cases`, tally);
fs.writeFileSync(new URL("./deployed-differences.json", import.meta.url), JSON.stringify(samples, null, 1));
