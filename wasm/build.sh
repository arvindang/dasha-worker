#!/bin/sh
# Builds src/swisseph.wasm from the unmodified Swiss Ephemeris C source in
# wasm/swisseph. Needs clang with the wasm32 target and wasm-ld (LLVM or rustup).
set -e
cd "$(dirname "$0")"
CLANG=${CLANG:-/opt/homebrew/opt/llvm/bin/clang}
LD=${WASM_LD:-$(command -v wasm-ld || find "$HOME/.rustup/toolchains" -path '*gcc-ld/wasm-ld' | head -1)}
OBJ=$(mktemp -d); trap 'rm -rf "$OBJ"' EXIT
for f in shim.c swisseph/*.c; do
  "$CLANG" --target=wasm32-unknown-unknown -O2 -ffp-contract=off -fno-fast-math -fno-builtin -ffunction-sections -fdata-sections \
    -DTLSOFF -Iinclude -Iswisseph -w -c "$f" -o "$OBJ/$(basename "$f" .c).o"
done
"$LD" --no-entry --gc-sections --strip-all -z stack-size=1048576 --stack-first --allow-undefined-file=imports.txt \
  --export=dash_julday --export=dash_calc --export=dash_out --export=dash_ascendant_tropical --export=dash_ayanamsa --export=dash_heap_used \
  "$OBJ"/*.o -o ../src/swisseph.wasm
ls -l ../src/swisseph.wasm
