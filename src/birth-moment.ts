import { blank, inspect, parseClock, parseIsoDate, present, round, toBoolean, toFloat, truncate, type CivilDate, type ClockTime } from "./ruby";
import { findZone, localToUtc } from "./timezone";

/** Bad input, with a message a model can act on. */
export class InvalidInput extends Error {}

export interface Place { name: string; latitude: number; longitude: number; timezone: string }
export interface Places {
  search(query: string): Promise<Place[]>;
  /** The city at these coordinates, or null. */
  cityAt(latitude: number, longitude: number): Promise<string | null>;
  timezoneFor(latitude: number, longitude: number): Promise<string | null>;
}

export type Args = Record<string, unknown>;
const MAX_PLACE = 200;
const BIRTH_ARGUMENTS = ["date", "time", "place", "latitude", "longitude", "timezone", "time_is_approximate"];

export interface BirthMoment {
  date: CivilDate; time: ClockTime; latitude: number; longitude: number; timezone: string; place: string; timeApproximate: boolean;
  /** True when the place name came from the geocoder rather than the caller. */
  placeLookedUp: boolean;
  /** The birth instant, UTC milliseconds. */
  utc: number;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
export const isoDate = (d: CivilDate) => `${pad(d.year, 4)}-${pad(d.month)}-${pad(d.day)}`;
export const isoTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");

export const birthDetailsGiven = (args: Args) => BIRTH_ARGUMENTS.some((k) => k !== "time_is_approximate" && present(args[k]));

export async function resolveMoment(args: Args, places: Places): Promise<BirthMoment> {
  const missing = ["date", "time"].filter((k) => blank(args[k]));
  if (missing.length) throw new InvalidInput(`Birth ${missing.join(" and ")} ${missing.length === 1 ? "is" : "are"} required alongside the other birth details.`);

  const date = parseIsoDate(String(args.date));
  if (!date) throw new InvalidInput("Birth date must be an ISO 8601 date (YYYY-MM-DD), e.g. 1990-03-14.");
  if (date.year < 1800 || date.year > 2399) throw new InvalidInput("Birth date must be between 1800 and 2399.");
  if (/\d\s*(?:z|utc|gmt)$|\d\s*[-+]\d{1,2}(?::?\d{2})?$/i.test(String(args.time).trim())) {
    throw new InvalidInput("Birth time must be the local clock time with no UTC offset, like 06:40. The timezone is applied for you.");
  }
  const time = parseClock(String(args.time));
  if (!time) throw new InvalidInput("Birth time must be a local clock time like 06:40 or 18:40. If unknown, use 12:00 and set time_is_approximate.");

  const where = await locate(args, places);
  return {
    date, time, ...where, timeApproximate: toBoolean(args.time_is_approximate),
    utc: localToUtc(where.timezone, date.year, date.month, date.day, time.hour, time.minute, time.second),
  };
}

async function locate(args: Args, places: Places) {
  let found: { latitude: number; longitude: number; timezone: string | null; place: string; placeLookedUp: boolean };
  if (present(args.place) && [...String(args.place)].length > MAX_PLACE) throw new InvalidInput(`Keep the birth place under ${MAX_PLACE} characters, e.g. "Pune, India".`);
  if (present(args.latitude) && present(args.longitude)) {
    const latitude = toFloat(args.latitude), longitude = toFloat(args.longitude);
    if (latitude === null || latitude < -90 || latitude > 90) throw new InvalidInput("Latitude must be between -90 and 90.");
    if (longitude === null || longitude < -180 || longitude > 180) throw new InvalidInput("Longitude must be between -180 and 180.");
    const place = present(args.place) ? String(args.place) : `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
    found = { latitude, longitude, timezone: zoneArgument(args.timezone) ?? (await places.timezoneFor(latitude, longitude)), place, placeLookedUp: false };
  } else if (present(args.place)) {
    const match = (await places.search(String(args.place)))[0];
    if (!match) throw new InvalidInput(`Couldn't find a place called ${inspect(truncate(String(args.place), 80))}. Try adding the state or country, or pass latitude and longitude.`);
    found = { latitude: match.latitude, longitude: match.longitude, timezone: zoneArgument(args.timezone) ?? match.timezone, place: match.name, placeLookedUp: true };
  } else {
    throw new InvalidInput('Pass a birth place (e.g. "Pune, India"), or latitude and longitude.');
  }
  if (blank(found.timezone)) throw new InvalidInput("Couldn't determine the timezone for that place. Pass an IANA timezone such as Asia/Kolkata.");
  return found as { latitude: number; longitude: number; timezone: string; place: string; placeLookedUp: boolean };
}

function zoneArgument(value: unknown): string | null {
  if (blank(value)) return null;
  const zone = findZone(String(value));
  if (!zone) throw new InvalidInput(`${inspect(truncate(String(value), 60))} isn't an IANA timezone. Use a name like Asia/Kolkata or America/Chicago.`);
  return zone;
}

export const momentJson = (m: BirthMoment) => ({
  date: isoDate(m.date),
  time: `${pad(m.time.hour)}:${pad(m.time.minute)}`,
  time_is_approximate: m.timeApproximate,
  place: m.place,
  latitude: round(m.latitude, 4),
  longitude: round(m.longitude, 4),
  timezone: m.timezone,
  utc: isoTime(m.utc),
});
