# CLAUDE.md — Dasha.fm (Cloudflare Worker)

Dasha.fm gives ChatGPT, Claude and other MCP clients **accurate Vedic astrology chart data**: an MCP
connector plus a small website. **Dasha.fm computes; the user's own AI interprets.** We don't write
readings and don't call any LLM.

This repo is production. It serves `https://dasha.fm` as one Worker on D1, and has done since
30 November 2026, when it replaced a Rails app (now retired). Public, AGPL-3.0-only (Swiss Ephemeris
is AGPL), so never commit secrets, personal data or anything you wouldn't publish.

## How people use it

1. **Open connector, `POST /mcp`, no auth.** Birth details travel with every call. Nothing is stored,
   and arguments never reach logs, analytics or error output.
2. **Collection connector, `POST /mcp/me`, OAuth 2.1.** No accounts, email or passwords. Connecting
   starts a *collection* (or opens one from its private link `/c/<view>#<secret>`; only the secret's
   hash is stored). With `PLUGIN_V2` on, every chart cast here is kept, unnamed, unless that birth is
   already saved; `remove_person` bins one (restorable 30 days, then erased).

## Layout

- `src/index.ts` routes everything. `src/mcp.ts` serves both endpoints (instructions, tool lists,
  dispatch); tool definitions are in `src/tools/*.json`, implementations in `open-tools.ts` and
  `account-tools.ts`.
- Chart maths: `birth-moment.ts`, `places.ts` (Photon + Open-Meteo, cached in memory only),
  `timezone.ts` + `tz.json`, `ephemeris.ts` + `swisseph.wasm`, `dasha.ts`, `vedic-chart.ts`, `ascii.ts`.
- Collections and OAuth: `collections.ts`, `oauth.ts` (DCR, S256 PKCE, rotating refresh tokens,
  RFC 8707 resources, daily clean-up cron), `crypto.ts`, `limits.ts` (rate limits plus D1 daily counters).
- Web: `src/web/` (site pages, connect/consent, collection page, claim page); assets in `public/`.
- `migrations/0001_init.sql` is the schema. `migration/` holds the one-off Rails move (done; keep as record).

## Principles

- **Compute, don't interpret.** Tool output is structured data plus conventions. No AI-written prose.
- **The open connector's privacy is a promise.** Never persist or log its arguments. Invocation logs
  and traces stay off in `wrangler.jsonc`; `analytics.ts` records tool, endpoint, outcome and time only.
- **Tool text is product copy for models.** Be precise about inputs (local clock time, ISO dates) and
  what's returned. Input problems are tool errors (`isError: true`, readable), not JSON-RPC errors.
- **Keep the tool surface intentional.** A new or reworded tool changes what OpenAI's scan sees (below).
- Scope every query by the token's or link's collection. Fail open on external lookups where sensible.
- Privacy, terms and support text live in `src/web/site.ts`. Keep them true when behaviour changes.

## Deploying

- `npm test` (all local, no network) and `npm run typecheck` before any deploy; check the exit code.
- `wrangler deploy` goes straight to production (route `dasha.fm/*`). There is no CI deploy.
  `wrangler deploy --env staging` serves `https://staging.dasha.fm` with its own D1 and `noindex`.
- A new version takes a minute or two to reach every location; old and new answer side by side meanwhile.
- Secrets: `SIGNING_KEY` signs the connect page's new link and hashes rate-limit keys (and derived
  the unused claim links); rotating it breaks connections in progress. `CLOSED_KEY`
  puts the site in closed mode (503 unless `X-Dasha-Check` matches); unset in normal running.
- Vars in production: `PLUGIN_V2` and `REVIEWER_SIGN_IN_ENABLED` are on. Keep reviewer sign-in on
  while an OpenAI review is open; the reviewer collection holds only a synthetic Pune 1990 chart.
  `CHART_WIDGET` (staging only so far) shows charts in the chat: `calculate_natal_chart` and
  `get_my_chart` point at an MCP Apps view (`src/widget.ts`) and send it an SVG (`src/chart-svg.ts`)
  in the result's `_meta`. Turning it on in production changes the tool list, so it means a rescan.
  `COMPARE_CHARTS` (staging only so far) lists `compare_charts` (`src/compare.ts`) on both connectors:
  2–8 people, chart facts between every pair, no scores or readings. Also a rescan.
- Set `WRANGLER_WRITE_LOGS=false` when querying D1 with real data, so wrangler keeps no copies.

## The ChatGPT plugin

Published in OpenAI's portal against `https://dasha.fm/mcp/me`. Never change that URL or the OAuth
setup: that would need a new submission. Tool or instruction changes are picked up on rescan; some
are approved automatically, others wait for manual review while the earlier version stays live.
`/.well-known/openai-apps-challenge` is the domain verification; keep it. In ChatGPT developer mode
choose Authentication **OAuth**, not "OAuth or no authentication".

## Tests

`test/run.sh` runs golden, protocol, account, oauth, collection, migration, plugin2, widget and compare suites against
local wrangler. Pin known values (Pune 1990-03-14 06:40: Aquarius rising, Moon Chitra 2). Test
cross-collection isolation, auth enforcement, and that `/mcp` stores nothing. `test/deployed.mjs`
replays goldens against a deployed copy.

## Don't build without asking

LLM calls or interpretations; storage from the open connector; accounts, passwords or third-party
login; email sending; per-event or third-party analytics; a paid tier. Planned next: `open_my_collection`
(an assistant hands someone their link), `relate_people`, `group_people`. `compare_charts` is built, behind `COMPARE_CHARTS`.
