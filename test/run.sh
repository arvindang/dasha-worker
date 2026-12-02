#!/bin/sh
# Starts the test Workers locally and runs every check. Nothing is deployed.
cd "$(dirname "$0")/.." || exit 1
export WRANGLER_SEND_METRICS=false CI=1
node_modules/.bin/tsc -p . || exit 1
STATE=$(mktemp -d)
node_modules/.bin/wrangler d1 migrations apply dasha-test --local -c test/wrangler.worker.jsonc --persist-to "$STATE" >test/migrate.log 2>&1 || { cat test/migrate.log; exit 1; }
node_modules/.bin/wrangler dev -c test/wrangler.jsonc --port 8798 --inspector-port 9331 --local >test/golden.log 2>&1 & A=$!
node_modules/.bin/wrangler dev -c test/wrangler.worker.jsonc --port 8799 --inspector-port 9332 --local --persist-to "$STATE" >test/worker.log 2>&1 & B=$!
trap 'pkill -P $A; pkill -P $B; kill $A $B 2>/dev/null; rm -rf "$STATE"' EXIT
for p in 8798/zones 8799/up; do for i in $(seq 1 60); do curl -s -o /dev/null --max-time 5 localhost:$p && break; sleep 0.5; done; done
F=0
for t in golden protocol account oauth collection migration plugin2 widget compare; do node --disable-warning=ExperimentalWarning test/$t.mjs || F=1; done
grep -hE '1990-03|Pune|18\.52|Zelda|/c/[a-z2-9]{16}#' test/worker.log && echo "private details in logs" && F=1
exit $F
