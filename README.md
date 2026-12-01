# dasha-worker

Dasha.fm on Cloudflare Workers. Phases 0 to 3: the chart maths, the open `/mcp` connector, and
private-link collections behind OAuth at `/mcp/me`, checked against the Rails app.
It replaced the Rails app on 30 November 2026 and serves https://dasha.fm. See `CLAUDE.md`.

Free software under the GNU Affero General Public License v3 (`LICENSE`). If you run a modified
copy as a network service, you must offer its users your source, as the site footer does. See
`NOTICE` for the parts written by others.

- `npm run dev` serves `http://localhost:8787/mcp`. `npm test` runs every check locally, no network.
- Connecting needs a `SIGNING_KEY` (16+ characters): `.dev.vars` locally, `wrangler secret put` when deployed.
- Local database: `npx wrangler d1 migrations apply dasha-fm --local`, then `npm run dev`.
- `scripts/export_account.rb` captures account tools, OAuth and pages from Rails; `scripts/build_learn.py`
  turns the captured articles into `src/web/learn.json`.
- `migration/` moves the Rails data across; its README is the runbook. `migration/rehearsal/run.sh`
  rehearses it end to end with real Rails.
- Staging: `wrangler deploy --env staging` serves `https://staging.dasha.fm` (own database, noindex,
  calls itself "Dasha.fm staging"). In ChatGPT developer mode add `/mcp/me` with Authentication set
  to **OAuth**, not "OAuth or no authentication", which gives up on the 401.
- `test/clients.mjs` connects the official MCP clients to a running dev server (live place lookups).
- `wrangler deploy` is production (route `dasha.fm/*`); `workers_dev` and preview URLs are off.
- `wasm/build.sh` compiles Swiss Ephemeris to `src/swisseph.wasm` (clang + wasm-ld, no Emscripten).
- `scripts/export_goldens.rb`, `scripts/export_protocol.rb` export goldens from Rails (synthetic births).
- `scripts/build_zoneinfo.sh` compiles IANA tzdata as Debian does and packs it into `src/tz.json`
  (`scripts/build_tz.py` does the packing).
- `test/golden.mjs` replays the goldens against `wrangler dev -c test/wrangler.jsonc --port 8798`.
- `test/production.mjs` compares 60 to 165 synthetic cases with the live site (adds to its call counts).

The goldens came from Rails on a Mac, whose timezone data merges some pre-1970 places. `npm test`
sorts every difference into two deliberate groups (timezone data; inputs that now ask for a
correction) and fails on anything else. Production agrees with `src/tz.json`.
