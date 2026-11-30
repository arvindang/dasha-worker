// Ruby behaviours the Rails app relied on, kept so charts and messages match.

const roundAway = (x: number) => {
  const a = Math.abs(x), t = Math.trunc(a);
  return Math.sign(x) * (a - t >= 0.5 ? t + 1 : t);
};

/** Float#round(digits): half away from zero, with Ruby's correction step. */
export function round(x: number, digits: number): number {
  const s = 10 ** digits;
  let f = roundAway(x * s);
  if (x > 0) {
    if ((f + 0.5) / s <= x) f += 1;
  } else if ((f - 0.5) / s >= x) f -= 1;
  return f / s || 0;
}

/** Modulo with the divisor's sign. */
export const mod = (a: number, b: number) => {
  const r = a % b;
  return r !== 0 && r < 0 !== b < 0 ? r + b : r;
};

export const blank = (v: unknown) => v === undefined || v === null || v === false || (typeof v === "string" && /^\s*$/.test(v));
export const present = (v: unknown) => !blank(v);

export const truncate = (s: string, n: number) => {
  const c = [...s];
  return c.length > n ? c.slice(0, n - 3).join("") + "..." : s;
};
export const inspect = (s: string) => JSON.stringify(s).replace(/#(?=[{$@])/g, "\\#");

export const ordinalize = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

export function center(s: string, width: number): string {
  const pad = Math.max(0, width - s.length);
  return " ".repeat(Math.floor(pad / 2)) + s + " ".repeat(Math.ceil(pad / 2));
}

/** Kernel#Float(value, exception: false) */
export function toFloat(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^[-+]?0x[0-9a-f]+$/i.test(s)) return s.startsWith("-") ? -Number(s.slice(1)) : Number(s.replace(/^\+/, ""));
  if (!/^[-+]?\d+(_\d+)*(\.\d+(_\d+)*)?(e[-+]?\d+)?$/i.test(s)) return null;
  return Number(s.replaceAll("_", ""));
}

/** ActiveModel::Type::Boolean */
export function toBoolean(v: unknown): boolean {
  if (v === "" || v === null || v === undefined) return false;
  return ![false, 0, "0", "f", "F", "false", "FALSE", "off", "OFF"].includes(v as never);
}

export interface CivilDate { year: number; month: number; day: number }

export const utcMs = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => {
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d);
  t.setUTCHours(h, mi, s, 0);
  return t.getTime();
};

function civil(y: number, mo: number, d: number): CivilDate | null {
  const t = new Date(utcMs(y, mo, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { year: y, month: mo, day: d } : null;
}


/** YYYY-MM-DD or YYYYMMDD, with any ISO time after it ignored. Anything ambiguous is refused. */
export function parseIsoDate(value: string): CivilDate | null {
  const m = value.trim().match(/^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2}))(?:T[\d:.,]+(?:Z|[-+][\d:]+)?)?$/i);
  return m && civil(Number(m[1]), Number(m[2] ?? m[4]), Number(m[3] ?? m[5]));
}

export interface ClockTime { hour: number; minute: number; second: number }

/**
 * A local clock time: 24-hour (06:40, 18:40:30) or 12-hour (6:40 PM, 6pm).
 * Anything that could silently mean another time (a UTC offset, one-digit
 * minutes, 24:00, 13:00 AM) is refused, because it would cast a wrong chart.
 */
export function parseClock(value: string): ClockTime | null {
  const m = value.trim().match(/^(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?\s*(?:([ap])\.?m\.?|(?:hrs?|hours?|h)\.?)?$/i);
  if (!m) return null;
  const hour = Number(m[1]), minute = Number(m[2] ?? 0), second = Number(m[3] ?? 0), half = m[4]?.toLowerCase();
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (!half) return m[2] === undefined ? null : { hour, minute, second };
  if (hour > 12) return half === "p" ? { hour, minute, second } : null;
  if (hour === 0) return half === "a" ? { hour, minute, second } : null;
  return { hour: (hour % 12) + (half === "p" ? 12 : 0), minute, second };
}
