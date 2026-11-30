import tz from "./tz.json";
import zones from "./zones.json";
import { utcMs } from "./ruby";

const IDENTIFIERS = new Set<string>(zones.identifiers);
const RAILS = zones.rails as Record<string, string>;

/** An IANA name (or a Rails alias like "Eastern Time (US & Canada)") → IANA name. Case matters, as in TZInfo. */
export function findZone(value: string): string | null {
  if (Object.hasOwn(RAILS, value)) return RAILS[value];
  return IDENTIFIERS.has(value) ? value : null;
}

// History is bundled rather than read from Intl, which merges many places'
// pre-1970 records into a neighbour's (Stockholm into Berlin). After the
// bundled years Intl takes over, so far-future rules follow the runtime.
// Rebuild with scripts/build_zoneinfo.sh when IANA releases a change.
const BUNDLED_UNTIL = tz.until * 1000;

interface Span { start: number; end: number; offset: number; dst: boolean }
const spansByZone = new Map<string, Span[]>();

function spans(zone: string): Span[] {
  let list = spansByZone.get(zone);
  if (list) return list;
  const { o, t } = tz.data[(tz.zones as Record<string, number>)[zone]];
  const span = (start: number, i: number): Span => ({ start, end: Infinity, offset: o[i][0] * 1000, dst: o[i][1] === 1 });
  list = [span(-Infinity, 0)];
  let at = 0;
  for (const change of t ? t.split(",") : []) {
    const [delta, i] = change.split(":");
    at += parseInt(delta, 36);
    list[list.length - 1].end = at * 1000;
    list.push(span(at * 1000, parseInt(i, 36)));
  }
  spansByZone.set(zone, list);
  return list;
}

const formats = new Map<string, Intl.DateTimeFormat>();

function intlWallMs(zone: string, ms: number): number {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US-u-ca-iso8601-nu-latn", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
    formats.set(zone, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(ms)) if (part.type !== "literal") p[part.type] = Number(part.value);
  return utcMs(p.year, p.month, p.day, p.hour, p.minute, p.second);
}

/** The wall clock in a zone at an instant, as if it were UTC milliseconds. */
export function wallMs(zone: string, ms: number): number {
  if (ms >= BUNDLED_UNTIL) return intlWallMs(zone, ms);
  return ms + spans(zone).find((s) => ms < s.end)!.offset;
}

/** Every instant the zone's clocks showed this wall time, earliest first. */
function instants(zone: string, local: number): { at: number; dst: boolean }[] {
  if (local < BUNDLED_UNTIL) {
    return spans(zone)
      .map((s) => ({ at: local - s.offset, dst: s.dst, s }))
      .filter(({ at, s }) => at >= s.start && at < s.end);
  }
  const offsets = new Set<number>();
  for (let k = -30; k <= 30; k += 2) offsets.add(intlWallMs(zone, local + k * 36e5) - local - k * 36e5);
  return [...offsets].map((o) => local - o).filter((at) => intlWallMs(zone, at) === local).sort((a, b) => a - b).map((at) => ({ at, dst: false }));
}

/**
 * Local wall time → UTC milliseconds, by Rails' rules: a skipped hour moves
 * forward one hour; a repeated hour is the daylight-saving reading, else the
 * later one. (Past the bundle, where Intl can't say which is DST, the earlier one.)
 */
export function localToUtc(zone: string, y: number, mo: number, d: number, h: number, mi: number, s: number): number {
  let local = utcMs(y, mo, d, h, mi, s);
  for (let i = 0; i < 26; i++, local += 36e5) {
    const hits = instants(zone, local);
    if (!hits.length) continue;
    if (local >= BUNDLED_UNTIL) return hits[0].at;
    const dst = hits.filter((x) => x.dst);
    return (dst.length ? dst : hits).at(-1)!.at;
  }
  throw new Error(`No valid local time in ${zone}`);
}
