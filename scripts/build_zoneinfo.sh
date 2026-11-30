#!/bin/sh
# Compiles IANA tzdata the way Debian does (every zone.tab place keeps its own
# pre-1970 history), then packs it into src/tz.json.
#   scripts/build_zoneinfo.sh <extracted tzdata dir>
# Source: https://data.iana.org/time-zones/releases/ (public domain). Built from 2026f,
# sha512 starting 26189803c8b3e903dcc467404e2feefb.
set -e
T=$(cd "$1" && pwd); here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
set --; for f in africa antarctica asia australasia europe northamerica southamerica etcetera factory backward backzone; do set -- "$@" "$T/$f"; done
awk -v DATAFORM=main -v PACKRATDATA="$T/backzone" -v PACKRATLIST="$T/zone.tab" -f "$T/ziguard.awk" "$@" > main.zi
/usr/sbin/zic -b fat -d "$tmp/zi" main.zi
python3 -I "$here/build_tz.py" "$tmp/zi" "IANA tzdata $(cat "$T/version"), backzone for zone.tab"
