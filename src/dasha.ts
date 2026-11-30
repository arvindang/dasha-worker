import { NAKSHATRA_ARC } from "./ephemeris";
import { mod, round, utcMs } from "./ruby";

const SEQUENCE: [string, number][] = [["Ketu", 7], ["Venus", 20], ["Sun", 6], ["Moon", 10], ["Mars", 7], ["Rahu", 18], ["Jupiter", 16], ["Saturn", 19], ["Mercury", 17]];
const TOTAL_YEARS = 120;

/** Times are UTC milliseconds. */
export interface Period { lord: string; start: number; end: number }
interface Mahadasha extends Period { fullYears: number }

const yearsToMs = (years: number) => Math.trunc(years * 365.25 * 24 * 60 * 60) * 1000;

/** Calendar years later, clamping 29 February like ActiveSupport. */
function addYears(ms: number, years: number): number {
  const t = new Date(ms), y = t.getUTCFullYear() + years, mo = t.getUTCMonth() + 1;
  const last = new Date(utcMs(y, mo + 1, 0)).getUTCDate();
  return utcMs(y, mo, Math.min(t.getUTCDate(), last), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds());
}

const current = <T extends Period>(periods: T[], asOf: number): T => periods.find((p) => p.start <= asOf && asOf < p.end) ?? periods[0];

export function vimshottari(moonLongitude: number, birth: number, asOf: number) {
  const moon = mod(moonLongitude, 360.0);
  const startIndex = Math.floor(moon / NAKSHATRA_ARC) % 9;
  const traversed = mod(moon, NAKSHATRA_ARC) / NAKSHATRA_ARC;
  const balance = SEQUENCE[startIndex][1] * (1.0 - traversed);

  const mahadashas: Mahadasha[] = [];
  const horizon = addYears(birth, 130);
  let cursor = birth, i = startIndex, years = balance;
  while (cursor < horizon) {
    const end = cursor + yearsToMs(years);
    mahadashas.push({ lord: SEQUENCE[i][0], fullYears: SEQUENCE[i][1], start: cursor, end });
    cursor = end;
    i = (i + 1) % 9;
    years = SEQUENCE[i][1];
  }

  const maha = current(mahadashas, asOf);
  const antardashas = buildAntardashas(maha, birth);
  return {
    birthNakshatraLord: SEQUENCE[startIndex][0],
    balanceAtBirthYears: round(balance, 2),
    mahadasha: maha as Period,
    antardasha: current(antardashas, asOf),
    antardashas,
    mahadashas: mahadashas as Period[],
  };
}

/**
 * Nine sub-periods starting with the mahadasha's own lord. The partial
 * mahadasha at birth is anchored to its notional full start, then sub-periods
 * that ended before birth are dropped.
 */
function buildAntardashas(maha: Mahadasha, birth: number): Period[] {
  const lordIndex = SEQUENCE.findIndex(([lord]) => lord === maha.lord);
  const full = yearsToMs(maha.fullYears);
  const partial = Math.abs(maha.end - maha.start - full) > 864e5;
  const antars: Period[] = [];
  let cursor = partial ? maha.end - full : maha.start;
  for (let i = 0; i < 9; i++) {
    const [lord, years] = SEQUENCE[(lordIndex + i) % 9];
    const end = cursor + yearsToMs((years * maha.fullYears) / TOTAL_YEARS);
    antars.push({ lord, start: cursor, end });
    cursor = end;
  }
  return partial ? antars.filter((a) => a.end > birth) : antars;
}
