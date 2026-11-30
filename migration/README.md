# Moving Dasha.fm from Rails to D1

| File | Does |
|---|---|
| `backup.rb` | In the Rails container: one complete copy (`VACUUM INTO`) and the live row counts |
| `export.mjs` | Backup → `import.sql`, `claims.json` (ids), `report.json` (counts) |
| `verify.mjs` | Reads every row back out of D1; checks owners straight from the backup too |
| `claims.mjs` + `send_claims.rb` | Claim emails, sent from Rails, the only place with addresses. Dry run unless `--send yes` |
| `rehearsal/run.sh` | The whole move on this computer: real Rails and OAuth, then the Worker on the same address |

**Comes across:** accounts with charts or a live connection (as collections, same ids), charts (same
ids), every app registration, live tokens (hashed), usage totals, the reviewer's login.
**Left behind:** every other email, sessions, sign-in codes, revoked tokens, half-made connections,
error reports, job tables, accounts with nothing saved and nothing connected.

Export stops when a row can't be carried across exactly, listing table and id only. Fix it in Rails
and back up again, or leave named charts (or apps nobody is connected with) out:
`--leave-out birth_profiles:12`. Pass the same to verify.

## On the day

Nothing here has been run against production. Each step needs Arvin's go-ahead. Keep everything in
one private folder, and set `WRANGLER_WRITE_LOGS=false` so wrangler doesn't keep copies of results.

1. `mkdir -m 700 ~/dasha-move && (umask 077; openssl rand -hex 32 > ~/dasha-move/claim.key)`
2. Create the D1 database, put its id in `wrangler.jsonc`, apply migrations, set `SIGNING_KEY` and
   `CLOSED_KEY`, deploy. Don't change `SIGNING_KEY` while claims are open: claim links come from it.
3. `bin/kamal app maintenance`. No token can rotate from here.
4. `docker exec -i <container> bin/rails runner - < migration/backup.rb > ~/dasha-move/expect.json`,
   then copy `storage/move.sqlite3` to `~/dasha-move` (`chmod 600`) and delete it on the server.
5. `node migration/export.mjs --from ~/dasha-move/move.sqlite3 --expect ~/dasha-move/expect.json --out ~/dasha-move/out --claim-key ~/dasha-move/claim.key`
6. `node_modules/.bin/wrangler d1 execute dasha-fm --remote --file ~/dasha-move/out/import.sql`. It only
   imports into an empty database, and Cloudflare rolls back a failed import.
7. `node migration/verify.mjs --from ~/dasha-move/move.sqlite3 --claim-key ~/dasha-move/claim.key -- dasha-fm --remote`.
   Stop unless it says every row matches.
8. Route `dasha.fm/*` to the Worker. It's closed: everyone gets a 503 except requests with
   `X-Dasha-Check: <CLOSED_KEY>`. Check imported tokens there (nowhere else: they belong to dasha.fm).
9. Open it: `wrangler secret delete CLOSED_KEY`. Check real ChatGPT and Claude connections.
10. Claim emails. Turn off click tracking in Resend first, or it stores the links. Then
    `node migration/claims.mjs --claim-key … --ids ~/dasha-move/out/claims.json [--test-to you | --send yes] | ssh … docker exec -i <container> bin/rails runner -`:
    dry run, one sample, then send. The key travels on stdin, never in a command line.
11. Check Resend for bounces. Delete `~/dasha-move` (key included), and after two weeks the server,
    its backups and snapshots.

To undo, any time before step 9: remove the route and `bin/kamal app live`. After that, fix forward.

## Rehearsal

`migration/rehearsal/run.sh` needs the Rails app next door (or `RAILS_DIR`). Throwaway databases;
it sends no email and deploys nothing. `KEEP=1` keeps its folder, which holds synthetic tokens.
