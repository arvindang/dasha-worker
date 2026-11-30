#!/usr/bin/env python3
"""Packs compiled zoneinfo into src/tz.json: every offset change through 2036.

  python3 -I scripts/build_tz.py <zoneinfo dir> [label]

Build the directory from IANA tzdata with the 'backzone' file so places keep
their own pre-1970 history (as Debian does). Later dates use the runtime's Intl.
"""
import json, os, struct, sys

root, label = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else ""
here = os.path.dirname(os.path.abspath(__file__))
names = json.load(open(os.path.join(here, "../src/zones.json")))["identifiers"]
LIMIT = 2114380800  # 2037-01-01
B36 = "0123456789abcdefghijklmnopqrstuvwxyz"

def b36(n):
    if n < 0: return "-" + b36(-n)
    s = ""
    while True:
        n, r = divmod(n, 36); s = B36[r] + s
        if not n: return s

def read(path):
    b = open(path, "rb").read()
    assert b[:4] == b"TZif" and b[4:5] >= b"2", path
    def header(p): return struct.unpack(">6I", b[p + 20:p + 44])  # isut, isstd, leap, time, type, char
    isut, isstd, leap, nt, ny, nc = header(0)
    p = 44 + nt * 5 + ny * 6 + nc + leap * 8 + isstd + isut
    isut, isstd, leap, nt, ny, nc = header(p); p += 44
    times = struct.unpack(f">{nt}q", b[p:p + nt * 8]); p += nt * 8
    idx = list(b[p:p + nt]); p += nt
    types = [struct.unpack(">iBB", b[p + i * 6:p + i * 6 + 6])[:2] for i in range(ny)]
    p += ny * 6 + nc + leap * 12 + isstd + isut
    footer = b[p:].strip().decode()
    # Fat files list every change to 2037; slim ones stop at the footer rule.
    return list(zip(times, idx)), types, footer

def pack(path):
    trans, types, footer = read(path)
    out, prev, cur = [], 0, types[0]
    first = types[0]
    kept = []
    for t, i in trans:
        if t < -(1 << 40):  # "big bang" entry: just the initial type
            cur = first = types[i]; continue
        if t >= LIMIT: break
        if types[i] == cur: continue
        kept.append((t, types[i])); cur = types[i]
    if "," in footer and (not trans or trans[-1][0] < LIMIT - 400 * 86400):
        kept += expand(footer, trans[-1][0] if trans else -(1 << 40), kept[-1][1] if kept else first)
    offs = []
    def oi(o):
        if o not in offs: offs.append(o)
        return offs.index(o)
    oi(first)
    for t, o in kept:
        out.append(f"{b36(t - prev)}:{b36(oi(o))}"); prev = t
    return {"o": [[a, b] for a, b in offs], "t": ",".join(out)}

def expand(footer, after, last):
    """Yearly DST changes from a POSIX TZ footer, up to LIMIT."""
    import calendar, re
    m = re.match(r"(?:<[^>]+>|[A-Za-z]+)([-+\d:]+)(?:<[^>]+>|[A-Za-z]+)([-+\d:]*),([^,]+),(.+)$", footer)
    def hms(s):
        sign = -1 if s.startswith("-") else 1
        p = [int(x) for x in s.lstrip("+-").split(":")] + [0, 0]
        return sign * (p[0] * 3600 + p[1] * 60 + p[2])
    std = -hms(m[1]); dst = -hms(m[2]) if m[2] else std + 3600
    def when(rule, year, off):
        r, _, t = rule.partition("/"); secs = hms(t) if t else 7200
        if r[0] == "M":
            mo, w, d = map(int, r[1:].split("."))
            first = (calendar.weekday(year, mo, 1) + 1) % 7
            day = 1 + (d - first) % 7 + (w - 1) * 7
            if day > calendar.monthrange(year, mo)[1]: day -= 7
            base = calendar.timegm((year, mo, day, 0, 0, 0))
        elif r[0] == "J":
            n = int(r[1:]); n += calendar.isleap(year) and n >= 60
            base = calendar.timegm((year, 1, 1, 0, 0, 0)) + (n - 1) * 86400
        else:
            base = calendar.timegm((year, 1, 1, 0, 0, 0)) + int(r) * 86400
        return base + secs - off
    # Negative DST (Ireland, Morocco): the footer's "DST" is the lower offset.
    ev = []
    for y in range(1970, 2037):
        ev.append((when(m[3], y, std), (dst, 1))); ev.append((when(m[4], y, dst), (std, 0)))
    out = []
    for t, o in sorted(ev):
        if t > after and t < LIMIT and o != last: out.append((t, o)); last = o
    return out

data, index, zones = [], {}, {}
for n in names:
    path = os.path.join(root, n)
    if not os.path.exists(path): print("missing", n); continue
    d = pack(path); k = json.dumps(d)
    if k not in index: index[k] = len(data); data.append(d)
    zones[n] = index[k]
out = os.path.join(here, "../src/tz.json")
json.dump({"source": label, "until": LIMIT, "zones": zones, "data": data}, open(out, "w"), separators=(",", ":"))
print(len(zones), "zones,", len(data), "histories,", os.path.getsize(out), "bytes", label)
