#!/bin/sh
# Rehearses the move on this computer: real Rails, real OAuth, real MCP clients,
# then the Worker on the same address with the migrated data. Synthetic accounts
# in throwaway databases; nothing is deployed and no email is sent.
cd "$(dirname "$0")/../.." || exit 1
export WRANGLER_SEND_METRICS=false CI=1 WRANGLER_WRITE_LOGS=false NODE_NO_WARNINGS=1
RAILS=${RAILS_DIR:-$PWD/../dasha-fm} PORT=3190 DIR=$(mktemp -d) CFG=test/wrangler.worker.jsonc
chmod 700 "$DIR"; export BASE="http://localhost:$PORT"
PID=; stop() { [ -n "$PID" ] && { pkill -P $PID; kill $PID; wait $PID; } 2>/dev/null; PID=; }
trap 'stop; [ -n "$KEEP" ] && echo "kept $DIR" || rm -rf "$DIR"' EXIT
wait_for() { for i in $(seq 1 120); do curl -s -o /dev/null --max-time 5 "$BASE/up" && return; sleep 0.5; done; echo "server didn't start"; exit 1; }
node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))' > "$DIR/claim.key"; chmod 600 "$DIR/claim.key"
export DATABASE_URL="sqlite3:$DIR/rehearsal.sqlite3" CACHE_DATABASE_URL="sqlite3:$DIR/rehearsal_cache.sqlite3" QUEUE_DATABASE_URL="sqlite3:$DIR/rehearsal_queue.sqlite3" CABLE_DATABASE_URL="sqlite3:$DIR/rehearsal_cable.sqlite3" REVIEWER_SIGN_IN_ENABLED=true RAILS_ENV=development RAILS_LOG_TO_STDOUT=
(cd "$RAILS" && OUT="$DIR/seed.json" bin/rails runner "$OLDPWD/migration/rehearsal/seed.rb") || exit 1
(cd "$RAILS" && exec bin/rails server -p $PORT -P "$DIR/rails.pid") >"$DIR/rails.log" 2>&1 & PID=$!
wait_for
node migration/rehearsal/rehearse.mjs "$BASE" before "$DIR" || exit 1
kill "$(cat "$DIR/rails.pid")"; wait $PID 2>/dev/null; PID=
# ben's access token runs out during the move.
sqlite3 "$DIR/rehearsal.sqlite3" "UPDATE oauth_access_tokens SET created_at = datetime('now', '-3 hours') || '.000000' WHERE resource_owner_id = (SELECT id FROM users WHERE email_address LIKE 'ben@%')"
(cd "$RAILS" && BACKUP_TO="$DIR/move.sqlite3" bin/rails runner - <"$OLDPWD/migration/backup.rb" >"$DIR/expect.json") || exit 1
EXPORT="node migration/export.mjs --from $DIR/move.sqlite3 --expect $DIR/expect.json --out $DIR/out --claim-key $DIR/claim.key"
cp "$DIR/move.sqlite3" "$DIR/short.sqlite3"; sqlite3 "$DIR/short.sqlite3" "DELETE FROM birth_profiles WHERE id = 1"
node migration/export.mjs --from "$DIR/short.sqlite3" --expect "$DIR/expect.json" --out "$DIR/no" --claim-key "$DIR/claim.key" >/dev/null 2>&1 && { echo "an incomplete backup should be refused"; exit 1; }
$EXPORT >"$DIR/export.log" 2>&1 || { cat "$DIR/export.log"; exit 1; }
# The claim emails, caught instead of sent. The second run has nothing left to send.
mail() {
  { echo 'ActionMailer::Base.delivery_method = :test'; node migration/claims.mjs --claim-key "$DIR/claim.key" --ids "$DIR/out/claims.json" "$@"
    echo 'File.write(ENV["MAIL"], ActionMailer::Base.deliveries.map { |m| { to: m.to.first, text: m.text_part.decoded.gsub("\r\n", "\n"), html: m.html_part.decoded } }.to_json) if ActionMailer::Base.deliveries.any?'
  } | (cd "$RAILS" && CLAIM_LOG="$DIR/sent.txt" CLAIM_HOST="$BASE" PAUSE=0 MAIL="$DIR/mail.json" bin/rails runner -) 2>&1
}
mail | grep -q "Dry run" || { echo "dry run failed"; exit 1; }
[ -e "$DIR/mail.json" ] && { echo "a dry run sent mail"; exit 1; }
mail --send yes | grep -q "Sent 33, failed 0" || { echo "sending failed"; exit 1; }
mail --send yes | grep -q "33 already sent, 0 to send" || { echo "second send should have nothing to do"; exit 1; }
unset DATABASE_URL CACHE_DATABASE_URL QUEUE_DATABASE_URL CABLE_DATABASE_URL
node_modules/.bin/wrangler d1 migrations apply dasha-test --local -c $CFG --persist-to "$DIR/state" >"$DIR/migrate.log" 2>&1 || { cat "$DIR/migrate.log"; exit 1; }
node_modules/.bin/wrangler d1 execute dasha-test --local -c $CFG --persist-to "$DIR/state" --file "$DIR/out/import.sql" >"$DIR/import.log" 2>&1 || { tail -20 "$DIR/import.log"; exit 1; }
node_modules/.bin/wrangler d1 execute dasha-test --local -c $CFG --persist-to "$DIR/state" --file "$DIR/out/import.sql" >"$DIR/again.log" 2>&1 && { echo "a second import should have failed"; exit 1; }
node migration/verify.mjs --from "$DIR/move.sqlite3" --claim-key "$DIR/claim.key" -- dasha-test --local -c $CFG --persist-to "$DIR/state" || exit 1
D1="node_modules/.bin/wrangler d1 execute dasha-test --local -c $CFG --persist-to $DIR/state"
for q in "UPDATE charts SET latitude = longitude, longitude = latitude WHERE id = 2|UPDATE charts SET latitude = longitude, longitude = latitude WHERE id = 2" \
  "UPDATE one_time_links SET expires_at = expires_at - 9000000|UPDATE one_time_links SET expires_at = expires_at + 9000000"; do
  $D1 --command "${q%%|*}" >/dev/null 2>&1
  node migration/verify.mjs --from "$DIR/move.sqlite3" --claim-key "$DIR/claim.key" -- dasha-test --local -c $CFG --persist-to "$DIR/state" >/dev/null 2>&1 && { echo "verify missed: ${q%%|*}"; exit 1; }
  $D1 --command "${q##*|}" >/dev/null 2>&1
done
node_modules/.bin/wrangler dev -c $CFG --port $PORT --inspector-port 9340 --local --persist-to "$DIR/state" >"$DIR/worker.log" 2>&1 & PID=$!
wait_for
node migration/rehearsal/rehearse.mjs "$BASE" after "$DIR"; F=$?
find "$HOME/Library/Preferences/.wrangler/logs" -newer "$DIR/claim.key" -type f 2>/dev/null | xargs grep -l 'rehearsal\.example\|O.Brien' 2>/dev/null | grep -q . && echo "wrangler logged private data" && F=1
grep -hE 'rehearsal\.example|/claim#|18\.52' "$DIR/worker.log" && echo "private details in logs" && F=1
exit $F
