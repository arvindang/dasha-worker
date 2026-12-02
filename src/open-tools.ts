import { birthDetailsGiven, InvalidInput, resolveMoment, type Args, type Places } from "./birth-moment";
import { blank, inspect, parseIsoDate, truncate, utcMs } from "./ruby";
import { findZone, localToUtc } from "./timezone";
import { VedicChart } from "./vedic-chart";

export interface ToolResult { isError: boolean; texts: string[]; structured?: unknown; picture?: Picture }
export type Picture =
  | { svg: string; caption: string }
  | { caption: string; charts: { name: string; caption: string; svg: string }[]; overlays: { name: string; svg: string }[] };
export interface ToolContext { now: number; places: Places }

export const ok = (payload: object, extra?: string): ToolResult => ({ isError: false, texts: [JSON.stringify(payload), ...(extra ? [extra] : [])], structured: payload });
/** A natal chart: the report, the ASCII chart for the model, and the picture for the widget. */
export const chartResult = (payload: object, chart: VedicChart, who?: string | null): ToolResult => ({ ...ok(payload, chart.ascii()), picture: chart.picture(who) });
export const error = (code: string, message: string): ToolResult => ({ isError: true, texts: [JSON.stringify({ error: code, message })] });

export function parseDate(value: unknown, name: string, now: number): number {
  if (blank(value)) return Math.floor(now / 864e5) * 864e5;
  const d = parseIsoDate(String(value));
  if (!d) throw new InvalidInput(`${name} must be an ISO 8601 date (YYYY-MM-DD).`);
  return utcMs(d.year, d.month, d.day);
}

function userZone(value: unknown): string {
  const zone = blank(value) ? findZone("UTC") : findZone(String(value));
  if (!zone) throw new InvalidInput(`user_timezone ${inspect(truncate(String(value), 60))} isn't an IANA timezone. Use a name like America/Los_Angeles or Europe/London.`);
  return zone;
}

/** Now when no date is given, otherwise noon that day in the user's zone. */
export function transitTime(args: Args, now: number) {
  const zone = userZone(args.user_timezone);
  if (blank(args.on)) return { at: now, zone };
  const t = new Date(parseDate(args.on, "on", now));
  return { at: localToUtc(zone, t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), 12, 0, 0), zone };
}

const tools: Record<string, (args: Args, ctx: ToolContext) => Promise<ToolResult>> = {
  async find_birth_place({ query }, { places }) {
    const matches = await places.search(String(query));
    return matches.length ? ok({ query, matches }) : error("not_found", `No places matched ${inspect(truncate(String(query), 80))}. Try adding the region or country.`);
  },
  async calculate_natal_chart(args, { places }) {
    const chart = new VedicChart(await resolveMoment(args, places));
    return chartResult(chart.natalReport(), chart);
  },
  async get_dasha_timeline(args, { now, places }) {
    const asOf = parseDate(args.as_of, "as_of", now);
    return ok(new VedicChart(await resolveMoment(args, places)).dashaReport(asOf));
  },
  async get_transits(args, { now, places }) {
    const { at, zone } = transitTime(args, now);
    const chart = birthDetailsGiven(args) ? new VedicChart(await resolveMoment(args, places)) : undefined;
    return ok(VedicChart.transitReport(at, zone, chart));
  },
};

/** Input problems come back as tool errors a model can read and correct. */
export async function callOpenTool(name: string, args: Args, ctx: ToolContext): Promise<ToolResult> {
  try {
    return await tools[name](args, ctx);
  } catch (e) {
    if (e instanceof InvalidInput) return error("invalid_input", e.message);
    throw e;
  }
}
