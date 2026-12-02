import { asciiChart } from "./ascii";
import { chartSvg } from "./chart-svg";
import { isoDate, isoTime, momentJson, type BirthMoment } from "./birth-moment";
import { vimshottari, type Period } from "./dasha";
import { natalChart, sky, SIGNS, transitPositions, type Bodies } from "./ephemeris";
import { mod, ordinalize, round, type CivilDate } from "./ruby";
import { wallMs } from "./timezone";

const BODIES = ["Sun", "Moon", "Mars", "Mercury", "Jupiter", "Venus", "Saturn", "Rahu", "Ketu"];

export const CONVENTIONS = {
  zodiac: "sidereal",
  ayanamsa: "Lahiri (Chitrapaksha)",
  houses: "whole sign, counted from the ascendant's sign",
  nodes: "mean node (Ketu exactly opposite Rahu)",
  ephemeris: "Swiss Ephemeris (Moshier)",
};
const DASHA_CONVENTION = "Vimshottari, 365.25-day years, from the Moon's nakshatra at birth";

// Graha drishti, counted in signs from the planet (its own sign is 1).
const ASPECTS: Record<string, number[]> = { Mars: [4, 7, 8], Jupiter: [5, 7, 9], Saturn: [3, 7, 10] };
const CONJUNCTION_ORB = 8.0;
const APPROXIMATE_NOTE =
  "Birth time is approximate. The ascendant moves about one sign every two hours, so the ascendant, houses and house-based readings may be wrong; planet signs, nakshatras (except possibly the Moon's) and the dasha sequence are more reliable.";

const dateOf = (ms: number): CivilDate => {
  const t = new Date(ms);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
};
const period = (p: Period) => ({ lord: p.lord, start: isoDate(dateOf(p.start)), end: isoDate(dateOf(p.end)) });
const signOffset = (sign: string, n: number) => SIGNS[mod(SIGNS.indexOf(sign) + n, 12)];
const signDistance = (from: string, to: string) => mod(SIGNS.indexOf(to) - SIGNS.indexOf(from), 12);
const arc = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360.0;
  return d > 180.0 ? 360.0 - d : d;
};
/** What one chart's grahas aspect, for comparisons. */
export const ASPECT_CONVENTION = "graha drishti by whole sign: every graha aspects the 7th sign from itself; Mars also the 4th and 8th, Jupiter the 5th and 9th, Saturn the 3rd and 10th; Rahu and Ketu the 7th only";
const POINTS = [...BODIES, "Ascendant"];

const slice = (bodies: Bodies): Bodies => Object.fromEntries(BODIES.map((b) => [b, bodies[b]]));

export class VedicChart {
  readonly natal: Bodies;
  constructor(readonly moment: BirthMoment) {
    this.natal = natalChart(moment.timezone, moment.date, moment.time, moment.latitude, moment.longitude);
  }

  get ascendantSign() {
    return this.natal.Ascendant.sign;
  }

  natalReport() {
    const { house: _, ...ascendant } = this.natal.Ascendant;
    return {
      birth: momentJson(this.moment),
      ascendant,
      planets: slice(this.natal),
      houses: Array.from({ length: 12 }, (_, i) => {
        const sign = signOffset(this.ascendantSign, i);
        return { house: i + 1, sign, bodies: this.bodiesIn(sign) };
      }),
      conventions: CONVENTIONS,
      ...this.notes(),
    };
  }

  ascii() {
    return asciiChart(this.natal);
  }

  /** What the chart widget shows: the SVG and a one-line caption, led by whose chart it is when known. */
  picture(who?: string | null) {
    const moon = this.natal.Moon;
    const caption = `${this.ascendantSign} ascendant · Moon in ${moon.nakshatra} ${moon.pada}`;
    return { svg: chartSvg(this.natal, who ? `${who}: North Indian birth chart` : undefined), caption: who ? `${who} · ${caption}` : caption };
  }

  dashaReport(asOf: number) {
    const d = this.dasha(asOf);
    return {
      birth: momentJson(this.moment),
      as_of: isoDate(dateOf(asOf)),
      moon_nakshatra: this.natal.Moon.nakshatra,
      birth_nakshatra_lord: d.birthNakshatraLord,
      balance_at_birth_years: d.balanceAtBirthYears,
      current_mahadasha: period(d.mahadasha),
      current_antardasha: period(d.antardasha),
      antardashas_in_current_mahadasha: d.antardashas.map(period),
      mahadashas: d.mahadashas.map(period),
      conventions: { ...CONVENTIONS, dasha: DASHA_CONVENTION },
      ...this.notes(),
    };
  }

  /** For comparisons: the ascendant and grahas, without the house table or conventions. */
  compactReport() {
    const { house: _, ...ascendant } = this.natal.Ascendant;
    return { birth: momentJson(this.moment), ascendant, planets: slice(this.natal) };
  }

  /** The whole-sign house a sign falls in, counted from this chart's ascendant. */
  houseOf(sign: string) {
    return signDistance(this.ascendantSign, sign) + 1;
  }

  /**
   * Facts between two charts (a and b are their positions in the comparison): where each one's
   * grahas fall in the other's houses, grahas and ascendants sharing a sign or within the
   * conjunction orb, and the graha drishti each casts on the other's grahas and ascendant.
   */
  static pair(a: VedicChart, b: VedicChart, ia: number, ib: number) {
    const housesIn = (host: VedicChart, guest: VedicChart) => Object.fromEntries(BODIES.map((n) => [n, host.houseOf(guest.natal[n].sign)]));
    const sameSign = SIGNS.flatMap((sign) => {
      const inA = POINTS.filter((x) => a.natal[x].sign === sign), inB = POINTS.filter((y) => b.natal[y].sign === sign);
      return inA.length && inB.length ? [{ sign, a: inA, b: inB }] : [];
    });
    const withinOrb = POINTS.flatMap((x) => POINTS.flatMap((y) => {
      const orb = arc(a.natal[x].longitude, b.natal[y].longitude);
      return orb <= CONJUNCTION_ORB ? [{ a_body: x, b_body: y, orb_degrees: round(orb, 1) }] : [];
    }));
    /** Each graha of `from` whose drishti lands on the other chart's grahas or ascendant, by graha. */
    const aspects = (from: VedicChart, to: VedicChart) => Object.fromEntries(BODIES.flatMap((body) => {
      const hits = (ASPECTS[body] ?? [7]).flatMap((n) => {
        const sign = signOffset(from.natal[body].sign, n - 1);
        const onto = POINTS.filter((t) => to.natal[t].sign === sign);
        return onto.length ? [{ aspect: ordinalize(n), sign, onto }] : [];
      });
      return hits.length ? [[body, hits]] : [];
    }));
    return {
      a: ia, b: ib,
      b_planets_in_a_houses: housesIn(a, b),
      a_planets_in_b_houses: housesIn(b, a),
      same_sign: sameSign,
      within_orb: withinOrb,
      a_aspects_on_b: aspects(a, b),
      b_aspects_on_a: aspects(b, a),
    };
  }

  get approximateNote() {
    return this.moment.timeApproximate ? APPROXIMATE_NOTE : null;
  }

  /** Positions at an instant, with the date and weekday of the viewer's zone. */
  static transitReport(at: number, zone: string, chart?: VedicChart) {
    const positions = transitPositions(at, chart?.ascendantSign);
    const date = dateOf(wallMs(zone, at));
    const report = {
      date: isoDate(date),
      timezone: zone,
      computed_at: isoTime(at),
      sky: sky(date, positions),
      positions: slice(positions),
    };
    if (!chart) return { ...report, conventions: CONVENTIONS };
    const d = chart.dasha(at);
    return {
      ...report,
      conventions: { ...CONVENTIONS, dasha: DASHA_CONVENTION },
      natal_ascendant: chart.ascendantSign,
      current_dasha: { mahadasha: period(d.mahadasha), antardasha: period(d.antardasha) },
      natal_contacts: chart.natalContacts(positions),
      sade_sati: chart.sadeSati(positions.Saturn.sign),
      ...chart.notes(),
    };
  }

  private dasha(asOf: number) {
    return vimshottari(this.natal.Moon.longitude, this.moment.utc, asOf);
  }

  private notes() {
    return this.moment.timeApproximate ? { notes: [APPROXIMATE_NOTE] } : {};
  }

  private bodiesIn(sign: string) {
    return BODIES.filter((b) => this.natal[b].sign === sign);
  }

  private natalContacts(positions: Bodies) {
    return BODIES.map((name) => {
      const transit = positions[name];
      return {
        transit_body: name,
        sign: transit.sign,
        natal_house: transit.house,
        natal_bodies_in_same_sign: this.bodiesIn(transit.sign),
        conjunctions_within_orb: BODIES.flatMap((b) => {
          const orb = arc(transit.longitude, this.natal[b].longitude);
          return orb <= CONJUNCTION_ORB ? [{ natal_body: b, orb_degrees: round(orb, 1) }] : [];
        }),
        aspects_natal_houses: (ASPECTS[name] ?? [7]).map((n) => {
          const sign = signOffset(transit.sign, n - 1);
          return { aspect: ordinalize(n), sign, natal_house: signDistance(this.ascendantSign, sign) + 1, natal_bodies: this.bodiesIn(sign) };
        }),
      };
    });
  }

  /** Saturn transiting the 12th, 1st or 2nd sign from the natal Moon. */
  private sadeSati(saturn: string) {
    const moon = this.natal.Moon.sign;
    const phase = ({ 11: "rising (12th from Moon)", 0: "peak (over the Moon)", 1: "setting (2nd from Moon)" } as Record<number, string>)[signDistance(moon, saturn)];
    return { active: !!phase, ...(phase && { phase }), natal_moon_sign: moon, transit_saturn_sign: saturn };
  }
}
