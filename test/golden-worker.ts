// Runs golden cases inside workerd. Local only; place lookups are stubbed as in scripts/export_goldens.rb.
import type { Place, Places } from "../src/birth-moment";
import { callOpenTool } from "../src/open-tools";
import zones from "../src/zones.json";

const PLACES: Record<string, Place[]> = {
  "pune, india": [{ name: "Pune, Maharashtra, India", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata" }],
  springfield: [
    { name: "Springfield, Illinois, United States", latitude: 39.799, longitude: -89.644, timezone: "America/Chicago" },
    { name: "Springfield, Missouri, United States", latitude: 37.2082, longitude: -93.2923, timezone: "America/Chicago" },
  ],
};
const places: Places = {
  search: async (q) => (q.trim().length < 2 ? [] : PLACES[q.trim().toLowerCase()] ?? []),
  cityAt: async () => null,
  timezoneFor: async (lat) => (Math.abs(lat) > 89.5 ? null : "Asia/Kolkata"),
};

export default {
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname === "/zones") {
      const bad = zones.identifiers.filter((z) => { try { new Intl.DateTimeFormat("en", { timeZone: z }); return false; } catch { return true; } });
      return Response.json({ total: zones.identifiers.length, unsupported: bad });
    }
    const cases = (await request.json()) as { tool: string; args: Record<string, unknown>; now: number }[];
    const results = [];
    for (const c of cases) {
      try { results.push(await callOpenTool(c.tool, c.args, { now: c.now * 1000, places })); }
      catch (e) { results.push({ threw: String((e as Error).stack) }); }
    }
    return Response.json(results);
  },
};
