import type { Place, Places } from "./birth-moment";
import { round } from "./ruby";
import { findZone } from "./timezone";

// Birth places from the open connector must never be persisted, so lookups are
// cached in this isolate's memory only (not KV, D1 or the Cache API).
const MAX_RESULTS = 3, TTL = 3_600_000, MAX_ENTRIES = 2000, TIMEOUT = 3000;
// Photon answers 403 to generic clients.
const HEADERS = { "User-Agent": "Dasha.fm (+https://dasha.fm)" };

const cache = new Map<string, { value: unknown; expires: number }>();

async function cached<T>(key: string, load: () => Promise<T | null>): Promise<T | null> {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;
  const value = await load();
  if (value !== null) {
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, { value, expires: Date.now() + TTL });
  }
  return value;
}

/** JSON, or null on any failure. Logs the status only: the URL holds a birth place. */
async function fetchJson(service: string, url: string): Promise<any> {
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT), cf: { cacheTtl: 0, cacheEverything: false } });
    if (res.ok) return await res.json();
    console.warn(`${service}: HTTP ${res.status}`);
  } catch (e) {
    console.warn(`${service}: ${(e as Error).name}`);
  }
  return null;
}

async function photon(path: string, params: Record<string, string>): Promise<{ name: string; lat: number; lon: number }[]> {
  const data = await fetchJson("photon", `https://photon.komoot.io/${path}?${new URLSearchParams({ ...params, lang: "en" })}`);
  return (data?.features ?? []).flatMap((f: any) => {
    const [lon, lat] = f?.geometry?.coordinates ?? [];
    const name = [f?.properties?.name, f?.properties?.state, f?.properties?.country].filter((x) => x != null).join(", ");
    return typeof lat === "number" && typeof lon === "number" && name ? [{ name, lat, lon }] : [];
  });
}

const timezoneFor = (lat: number, lon: number) =>
  cached(`tz:${lat.toFixed(4)}:${lon.toFixed(4)}`, async () => {
    const data = await fetchJson("open-meteo", `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), timezone: "auto", hourly: "" })}`);
    const zone = typeof data?.timezone === "string" ? data.timezone : "";
    return findZone(zone) === zone && zone ? zone : null;
  });

export const livePlaces: Places = {
  timezoneFor,
  // About 1 km is enough to find the city.
  cityAt: (lat, lon) =>
    cached(`city:${lat.toFixed(2)}:${lon.toFixed(2)}`, async () =>
      (await photon("reverse", { lat: lat.toFixed(2), lon: lon.toFixed(2), limit: "1", layer: "city" }))[0]?.name.slice(0, 200) ?? null),
  async search(query) {
    const q = query.trim();
    if (q.length < 2 || q.length > 200) return [];
    const found = await cached<Place[]>(`place:${q.toLowerCase()}`, async () => {
      const hits = (await photon("api/", { q, limit: "5" })).slice(0, MAX_RESULTS);
      const places = await Promise.all(hits.map(async (h): Promise<Place | null> => {
        const timezone = await timezoneFor(h.lat, h.lon);
        return timezone ? { name: h.name, latitude: round(h.lat, 4), longitude: round(h.lon, 4), timezone } : null;
      }));
      const kept = places.filter((p) => p !== null);
      return kept.length ? kept : null;
    });
    return found ?? [];
  },
};
