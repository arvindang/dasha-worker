// Prints send_claims.rb with its settings in front, to pipe into the old Rails
// container. The key travels on stdin, so it's never in a command line:
//   node migration/claims.mjs --claim-key FILE --ids claims.json [--test-to you@example.com | --send yes] \
//     | ssh <server> docker exec -i <container> bin/rails runner -
// Without --test-to or --send it only counts and shows the text.
import fs from "node:fs";
import { options } from "./transform.mjs";
const o = options(process.argv.slice(2));
const set = { CLAIM_KEY: fs.readFileSync(o["claim-key"], "utf8").trim(), CLAIM_IDS: JSON.stringify(JSON.parse(fs.readFileSync(o.ids, "utf8"))), SEND: o.send === "yes" ? "yes" : "", TEST_TO: typeof o["test-to"] === "string" ? o["test-to"] : "" };
for (const [k, v] of Object.entries(set)) process.stdout.write(`ENV["${k}"] = "${Buffer.from(v).toString("base64")}".unpack1("m").force_encoding("UTF-8")\n`);
process.stdout.write(fs.readFileSync(new URL("./send_claims.rb", import.meta.url)));
