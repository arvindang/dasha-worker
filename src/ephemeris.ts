import wasm from "./swisseph.wasm";
import { mod, round, utcMs, type CivilDate, type ClockTime } from "./ruby";
import { localToUtc } from "./timezone";

export const SIGNS = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"];
const NAKSHATRAS = [
  "Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra", "Punarvasu", "Pushya", "Ashlesha",
  "Magha", "Purva Phalguni", "Uttara Phalguni", "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha",
  "Mula", "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta", "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati",
];
export const NAKSHATRA_ARC = 360.0 / 27.0;
// Swiss Ephemeris body numbers. 10 is the mean node.
const PLANETS: [string, number][] = [["Sun", 0], ["Moon", 1], ["Mars", 4], ["Mercury", 2], ["Jupiter", 5], ["Venus", 3], ["Saturn", 6], ["Rahu", 10]];
const RETROGRADE_BODIES = new Set(["Mars", "Mercury", "Jupiter", "Venus", "Saturn"]);
const VARA_RULERS = ["Sun", "Moon", "Mars", "Mercury", "Jupiter", "Venus", "Saturn"];
const MOON_PHASES = ["new moon", "waxing crescent", "first quarter", "waxing gibbous", "full moon", "waning gibbous", "last quarter", "waning crescent"];

interface Exports {
  memory: WebAssembly.Memory;
  dash_out(): number;
  dash_julday(y: number, m: number, d: number, h: number): number;
  dash_calc(jd: number, body: number): number;
  dash_ascendant_tropical(jd: number, lat: number, lon: number): number;
  dash_ayanamsa(jd: number): number;
}

const { sin, cos, tan, asin, acos, atan, atan2, exp, log, log10, pow } = Math;
const swe = new WebAssembly.Instance(wasm, {
  env: { sin, cos, tan, asin, acos, atan, atan2, exp, log, log10, pow, fmod: (a: number, b: number) => a % b },
}).exports as unknown as Exports;

export interface Body { sign: string; degree: number; longitude: number; nakshatra: string; pada: number; house?: number | null; retrograde?: boolean }
export type Bodies = Record<string, Body>;

const signIndex = (lon: number) => mod(Math.floor(lon / 30.0), 12);

function julianDay(zone: string, date: CivilDate, time: ClockTime): number {
  const t = new Date(localToUtc(zone, date.year, date.month, date.day, time.hour, time.minute, time.second));
  const hour = t.getUTCHours() + t.getUTCMinutes() / 60.0 + t.getUTCSeconds() / 3600.0;
  return swe.dash_julday(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), hour);
}

function longitudeWithSpeed(jd: number, body: number): [number, number] {
  if (swe.dash_calc(jd, body) < 0) throw new Error("Ephemeris calculation failed");
  const out = new Float64Array(swe.memory.buffer, swe.dash_out(), 6);
  return [out[0], out[3]];
}

function ascendantLongitude(jd: number, lat: number, lon: number): number {
  const tropical = swe.dash_ascendant_tropical(jd, lat, lon);
  return mod(tropical - swe.dash_ayanamsa(jd), 360.0);
}

function bodyData(name: string, lon: number, speed: number | null, house?: number | null): Body {
  const data: Body = {
    sign: SIGNS[signIndex(lon)],
    degree: round(mod(lon, 30.0), 1),
    longitude: round(lon, 4),
    nakshatra: NAKSHATRAS[mod(Math.floor(lon / NAKSHATRA_ARC), 27)],
    pada: Math.floor(mod(lon, NAKSHATRA_ARC) / (NAKSHATRA_ARC / 4.0)) + 1,
  };
  if (house !== undefined) data.house = house;
  if (RETROGRADE_BODIES.has(name) && speed !== null) data.retrograde = speed < 0;
  return data;
}

function eachBody(jd: number, fn: (name: string, lon: number, speed: number) => void) {
  for (const [name, id] of PLANETS) fn(name, ...longitudeWithSpeed(jd, id));
  const [lon, speed] = longitudeWithSpeed(jd, 10);
  fn("Ketu", mod(lon + 180.0, 360.0), speed);
}

export function natalChart(zone: string, date: CivilDate, time: ClockTime, lat: number, lon: number): Bodies {
  const jd = julianDay(zone, date, time);
  const asc = ascendantLongitude(jd, lat, lon), ascIndex = signIndex(asc);
  const bodies: Bodies = { Ascendant: bodyData("Ascendant", asc, null, null) };
  eachBody(jd, (name, l, speed) => {
    bodies[name] = bodyData(name, l, speed, mod(signIndex(l) - ascIndex, 12) + 1);
  });
  return bodies;
}

export function transitPositions(ms: number, ascendantSign?: string): Bodies {
  const t = new Date(ms);
  const jd = julianDay("Etc/UTC", { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() }, { hour: t.getUTCHours(), minute: t.getUTCMinutes(), second: t.getUTCSeconds() });
  const bodies: Bodies = {};
  eachBody(jd, (name, l, speed) => {
    bodies[name] = bodyData(name, l, speed);
    if (ascendantSign) bodies[name].house = mod(SIGNS.indexOf(bodies[name].sign) - SIGNS.indexOf(ascendantSign), 12) + 1;
  });
  return bodies;
}

export function sky(date: CivilDate, positions: Bodies) {
  const elongation = mod(positions.Moon.longitude - positions.Sun.longitude, 360.0);
  return {
    vara_ruler: VARA_RULERS[new Date(utcMs(date.year, date.month, date.day)).getUTCDay()],
    tithi: Math.floor(elongation / 12.0) + 1,
    paksha: elongation < 180.0 ? "waxing" : "waning",
    moon_phase: MOON_PHASES[Math.floor(elongation / 45.0) % 8],
  };
}
