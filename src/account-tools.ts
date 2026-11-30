import { InvalidInput, resolveMoment, type Args } from "./birth-moment";
import { fillSharePlaces, findChart, insertChart, listCharts, matchingChart, ownChart, rowChart, updateChart, type ChartRow } from "./collections";
import { error, ok, parseDate, transitTime, type ToolContext, type ToolResult } from "./open-tools";
import { momentJson } from "./birth-moment";
import { VedicChart } from "./vedic-chart";

// Every read and write here is scoped to the connection's collection.
export interface AccountContext extends ToolContext { db: D1Database; collectionId: number; waitUntil(p: Promise<unknown>): void }

/** Who a chart belongs to, so the model never mixes people up. */
const personRef = (r: ChartRow) => ({ id: r.id, is_self: r.is_self === 1, name: r.name, relationship: r.relationship });

const noBirthDetails = () =>
  error("no_birth_details", "The signed-in user hasn't saved their own birth details yet. If they want their own chart, ask for their birth date, time and place, then call save_my_birth_details (or they can add them at https://dasha.fm/chart). If the chart is for someone else, don't use save_my_birth_details: call calculate_natal_chart (nothing is stored) or save_person.");
const personNotFound = () =>
  error("person_not_found", "No saved person has that person_id. Call list_my_people to see the saved people and their ids, or omit person_id for the signed-in user's own chart.");

async function withPerson(args: Args, ctx: AccountContext, fn: (row: ChartRow) => ToolResult): Promise<ToolResult> {
  if (args.person_id === undefined) {
    const own = await ownChart(ctx.db, ctx.collectionId);
    return own ? fn(own) : noBirthDetails();
  }
  const row = await findChart(ctx.db, ctx.collectionId, Number(args.person_id));
  return row ? fn(row) : personNotFound();
}

const text = (v: unknown) => (v === undefined ? undefined : String(v));

const tools: Record<string, (args: Args, ctx: AccountContext) => Promise<ToolResult>> = {
  async list_my_people(_args, { db, collectionId }) {
    return ok({
      people: (await listCharts(db, collectionId)).map((row) => {
        const chart = rowChart(row), { date, time, time_is_approximate, place } = momentJson(chart.moment), moon = chart.natal.Moon;
        return {
          ...personRef(row),
          birth: { date, time, time_is_approximate, place },
          ascendant: chart.ascendantSign,
          sun: chart.natal.Sun.sign,
          moon: { sign: moon.sign, nakshatra: moon.nakshatra, pada: moon.pada },
        };
      }),
    });
  },
  get_my_chart: (args, ctx) =>
    withPerson(args, ctx, (row) => {
      const chart = rowChart(row);
      return ok({ person: personRef(row), ...chart.natalReport() }, chart.ascii());
    }),
  get_my_dasha_timeline: (args, ctx) =>
    withPerson(args, ctx, (row) => ok({ person: personRef(row), ...rowChart(row).dashaReport(parseDate(args.as_of, "as_of", ctx.now)) })),
  get_my_transits: (args, ctx) =>
    withPerson(args, ctx, (row) => {
      const { at, zone } = transitTime(args, ctx.now);
      return ok({ person: personRef(row), ...VedicChart.transitReport(at, zone, rowChart(row)) });
    }),
  async save_my_birth_details(args, { db, collectionId, places }) {
    const moment = await resolveMoment(args, places);
    const own = await ownChart(db, collectionId);
    const chart = rowChart(own ? await updateChart(db, own, { moment }) : await insertChart(db, collectionId, true, moment));
    return ok({ saved: true, ...chart.natalReport() }, chart.ascii());
  },
  async save_person(args, { db, collectionId, places }) {
    const name = text(args.name), relationship = text(args.relationship);
    let row: ChartRow, alreadySaved = false;
    if (args.person_id === undefined) {
      const moment = await resolveMoment(args, places);
      const match = await matchingChart(db, collectionId, moment);
      alreadySaved = !!match;
      if (!match) row = await insertChart(db, collectionId, false, moment, { name, relationship });
      else if (match.is_self) row = match;
      else row = await updateChart(db, match, { person: { name: match.name ?? name, relationship: match.relationship ?? relationship } });
    } else {
      const found = await findChart(db, collectionId, Number(args.person_id));
      if (!found) return personNotFound();
      if (found.is_self) throw new InvalidInput("That person_id is the signed-in user's own chart. Use save_my_birth_details to change their own birth details.");
      const moment = await resolveMoment(args, places);
      row = await updateChart(db, found, { moment, person: { ...(name !== undefined && { name }), ...(relationship !== undefined && { relationship }) } });
    }
    const chart = rowChart(row);
    return ok({ saved: true, already_saved: alreadySaved, person: personRef(row), ...chart.natalReport() }, chart.ascii());
  },
};

export const isAccountTool = (name: string) => Object.hasOwn(tools, name);

export async function callAccountTool(name: string, args: Args, ctx: AccountContext): Promise<ToolResult> {
  try {
    const result = await tools[name](args, ctx);
    if (name.startsWith("save_") && !result.isError) ctx.waitUntil(shareNewPlaces(ctx));
    return result;
  } catch (e) {
    if (e instanceof InvalidInput) return error("invalid_input", e.message);
    throw e;
  }
}

/** While sharing is on, a new chart needs a city name for the share page. */
async function shareNewPlaces({ db, collectionId, places }: AccountContext): Promise<void> {
  try {
    if (await db.prepare("SELECT 1 FROM collections WHERE id = ? AND shared = 1").bind(collectionId).first()) await fillSharePlaces(db, collectionId, places);
  } catch (e) {
    console.error(`share places failed: ${(e as Error).name}`);
  }
}
