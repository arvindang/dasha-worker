// node migration/export.mjs --from move.sqlite3 --expect expect.json --out DIR --claim-key FILE [--leave-out birth_profiles:12,oauth_applications:3]
// Writes DIR/import.sql (private: birth details), DIR/claims.json (ids) and
// DIR/report.json (counts). Stops if any row can't be carried across exactly:
// fix it in Rails and back up again, or leave that chart or unused app out by id.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { options, sha256File, toSql, transform } from "./transform.mjs";

const o = options(process.argv.slice(2));
const stop = (message, status = 2) => { console.error(message); process.exit(status); };
for (const k of ["from", "expect", "out", "claim-key"]) if (typeof o[k] !== "string") stop(`needs --${k}`);
for (const f of [o["claim-key"], o.from]) if (fs.statSync(f).mode & 0o077) stop(`${f} must be readable by you only (chmod 600)`);

// The backup must be the one backup.rb made, whole.
const expect = JSON.parse(fs.readFileSync(o.expect, "utf8").trim().split("\n").at(-1));
if (sha256File(o.from) !== expect.sha256) stop("The backup isn't the file backup.rb made. Copy it again.", 1);
{
  const db = new DatabaseSync(o.from, { readOnly: true });
  for (const [t, [n, max]] of Object.entries(expect.rows)) {
    const r = db.prepare(`SELECT count(*) AS n, coalesce(max(id), 0) AS max FROM ${t}`).get();
    if (r.n !== n || r.max !== max) stop(`${t}: the backup has ${r.n} rows, the live database had ${n}`, 1);
  }
  db.close();
}

let result;
const leaveOut = typeof o["leave-out"] === "string" ? o["leave-out"].split(",") : [];
try {
  result = transform(o.from, { claimKey: fs.readFileSync(o["claim-key"], "utf8").trim(), leaveOut });
} catch (e) {
  stop(`Stopped: ${e.message}`, 1);
}
const report = { source: result.source, importing: Object.fromEntries(Object.entries(result.tables).map(([t, r]) => [t, r.length])), skipped: result.skipped, changed: result.changed, left_out: leaveOut, problems: result.problems };
console.log(JSON.stringify(report, null, 2));
if (result.problems.length) stop(`\nStopped: ${result.problems.length} rows need a decision.`, 1);

fs.mkdirSync(o.out, { recursive: true, mode: 0o700 });
fs.chmodSync(o.out, 0o700);
const write = (name, text) => { const f = path.join(o.out, name); fs.rmSync(f, { force: true }); fs.writeFileSync(f, text, { mode: 0o600 }); };
write("import.sql", toSql(result));
write("claims.json", JSON.stringify(result.tables.one_time_links.map((l) => l.collection_id)));
write("report.json", JSON.stringify(report, null, 2));
console.log(`\nWrote ${path.join(o.out, "import.sql")}.`);
