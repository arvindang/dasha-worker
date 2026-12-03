// compare_charts: two to eight natal charts side by side, with the facts between each pair.
// Chart facts only. Readings are for the user's own assistant.

import type { Tool } from "@modelcontextprotocol/server";
import { birthDetailsGiven, InvalidInput, resolveMoment, type Args } from "./birth-moment";
import { checkPerson, findChart, insertChart, matchingChart, MAX_CHARTS, rowChart, updateChart, type ChartRow } from "./collections";
import { chartSvg } from "./chart-svg";
import { error, type ToolContext, type ToolResult } from "./open-tools";
import openTools from "./tools/open.json";
import { ASPECT_CONVENTION, CONVENTIONS, VedicChart } from "./vedic-chart";

export const MIN_PEOPLE = 2, MAX_PEOPLE = 8;

type Property = { type: string; description: string; [k: string]: unknown };
const BIRTH = (openTools.find((t) => t.name === "calculate_natal_chart")!.inputSchema.properties) as unknown as Record<string, Property>;

const DESCRIPTION = `Calculate ${MIN_PEOPLE} to ${MAX_PEOPLE} Vedic (sidereal, Lahiri) natal charts together and the chart facts between every pair of them. For each person: birth details, ascendant, and the nine grahas with sign, degree, nakshatra, pada, whole-sign house and retrograde flag. For each pair (a and b are positions in people, starting at 1): the whole-sign house each person's grahas fall in, counted from the other's ascendant; the signs where both have grahas or the ascendant; pairs of points within 8° of each other; and, by graha, the graha drishti each person's grahas cast on the other's grahas and ascendant. Always use this instead of estimating positions yourself.`;

const NAME_OPEN = { type: "string", description: "Optional. What the user calls this person, e.g. \"Priya\". Shown in the result; nothing is stored." };

/** The tool as listed. On the collection connector a person can also be a saved person_id. */
export function compareTool(collection: boolean, keeps: boolean): Tool {
  const person: Record<string, unknown> = collection
    ? {
        person_id: { type: "integer", description: "The id of a saved person from list_my_people. Pass this instead of birth details for someone already saved." },
        ...BIRTH,
        name: { type: "string", description: keeps ? "Optional. What the user calls this person, e.g. \"Priya\". Leave it out if they haven't said. Saved with a new chart; a new chart without a name or relationship is kept unnamed." : "Optional. What the user calls this person, e.g. \"Priya\". Shown in the result." },
        ...(keeps && { relationship: { type: "string", enum: ["partner", "friend", "family", "other"], description: "Optional. How they're related to the user. Saved with a new chart." } }),
      }
    : { ...BIRTH, name: NAME_OPEN };
  const stored = collection
    ? keeps ? " Charts from birth details are kept in the user's collection like other charts cast here; each person's saved.person_id says which. Remove one with remove_person." : " Nothing is stored."
    : " Nothing is stored.";
  return {
    name: "compare_charts",
    title: "Compare Vedic natal charts",
    description: DESCRIPTION + stored,
    inputSchema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        people: {
          type: "array",
          minItems: MIN_PEOPLE,
          maxItems: MAX_PEOPLE,
          description: `${MIN_PEOPLE} to ${MAX_PEOPLE} people, each with ${collection ? "a person_id or " : ""}birth date, local time and place.`,
          items: { type: "object", properties: person },
        },
      },
      required: ["people"],
    },
    // Not read-only where it keeps the charts it casts, like calculate_natal_chart there.
    annotations: { readOnlyHint: !(collection && keeps), destructiveHint: false, idempotentHint: true, openWorldHint: false },
  } as unknown as Tool;
}

export interface CompareAccount { db: D1Database; collectionId: number; keep: boolean; afterSave?: () => void }

interface Resolved { chart: VedicChart; name: string | null; relationship: string | null; row?: ChartRow; args?: Args }

const who = (r: { name: string | null; is_self?: number }) => r.name || (r.is_self === 1 ? "You" : null);

export async function compareCharts(args: Args, ctx: ToolContext, account?: CompareAccount): Promise<ToolResult> {
  const people = args.people;
  if (!Array.isArray(people) || people.length < MIN_PEOPLE || people.length > MAX_PEOPLE) {
    return error("invalid_input", `Pass people as a list of ${MIN_PEOPLE} to ${MAX_PEOPLE} people.`);
  }
  let resolved: Resolved[];
  try {
    resolved = await Promise.all(people.map((p, i) => resolve(p, i + 1, ctx, account)));
  } catch (e) {
    if (e instanceof InvalidInput) return error("invalid_input", e.message);
    throw e;
  }

  // Keep births only once every person resolved, so a bad entry keeps nothing.
  const saved = account?.keep ? await keep(resolved, account) : [];

  const out = resolved.map((r, i) => {
    const row = saved[i]?.row ?? r.row;
    return {
      position: i + 1,
      ...(row ? { person: { id: row.id, is_self: row.is_self === 1, name: row.name, relationship: row.relationship } } : { name: r.name }),
      ...(saved[i] && { saved: saved[i].saved }),
      ...r.chart.compactReport(),
    };
  });
  const pairs = resolved.flatMap((a, i) => resolved.slice(i + 1).map((b, k) => VedicChart.pair(a.chart, b.chart, i + 1, i + k + 2)));
  const notes = resolved.flatMap((r, i) => (r.chart.approximateNote ? [`Person ${i + 1}: ${r.chart.approximateNote}`] : []));
  const payload = {
    people: out,
    pairs,
    conventions: { ...CONVENTIONS, conjunction_orb_degrees: 8, aspects: ASPECT_CONVENTION, houses_in_other_chart: "whole sign, counted from the other chart's ascendant sign" },
    ...(notes.length && { notes }),
  };

  const names = out.map((p, i) => ("person" in p && p.person ? who({ name: p.person.name, is_self: p.person.is_self ? 1 : 0 }) : (p as { name: string | null }).name) ?? `Person ${i + 1}`);
  return {
    isError: false,
    texts: [JSON.stringify(payload)],
    structured: payload,
    picture: {
      caption: names.join(" · "),
      charts: resolved.map((r, i) => ({ name: names[i], caption: r.chart.picture().caption, svg: chartSvg(r.chart.natal, `${names[i]}: North Indian birth chart`) })),
      // Everyone else's grahas in the first person's houses.
      overlays: resolved.slice(1).map((r, i) => ({ name: names[i + 1], svg: chartSvg(resolved[0].chart.natal, `${names[i + 1]} in ${names[0]}'s chart`, r.chart.natal) })),
    },
  };
}

async function resolve(p: unknown, n: number, ctx: ToolContext, account?: CompareAccount): Promise<Resolved> {
  const fail = (m: string) => new InvalidInput(`Person ${n}: ${m}`);
  if (!p || typeof p !== "object" || Array.isArray(p)) throw fail("pass an object with birth date, time and place.");
  const a = p as Args;
  let person: { name: string | null; relationship: string | null };
  try {
    person = checkPerson({ name: a.name == null ? null : String(a.name), relationship: account?.keep && a.relationship != null ? String(a.relationship) : null });
  } catch (e) {
    throw e instanceof InvalidInput ? fail(e.message) : e;
  }
  if (a.person_id !== undefined && account) {
    if (birthDetailsGiven(a)) throw fail("pass either person_id or birth details, not both.");
    if (!Number.isInteger(a.person_id)) throw fail("person_id must be an integer from list_my_people.");
    const row = await findChart(account.db, account.collectionId, Number(a.person_id));
    if (!row) throw fail(`no saved person has person_id ${a.person_id}. Call list_my_people for the ids.`);
    return { chart: rowChart(row), name: row.name, relationship: row.relationship, row };
  }
  try {
    return { chart: new VedicChart(await resolveMoment(a, ctx.places)), ...person, args: a };
  } catch (e) {
    throw e instanceof InvalidInput ? fail(e.message) : e;
  }
}

type Kept = { row?: ChartRow; saved: { person_id: number; already_saved: boolean } | { not_saved: string } };

/**
 * Births given as details are kept, like any chart cast on the collection connector: unnamed
 * unless the call gave a name or relationship. A birth already saved is reused, and gets the
 * name or relationship only if it has none.
 */
async function keep(resolved: Resolved[], { db, collectionId, afterSave }: CompareAccount): Promise<(Kept | undefined)[]> {
  const out: (Kept | undefined)[] = [];
  for (const r of resolved) {
    if (r.row) { out.push(undefined); continue; }
    try {
      const match = await matchingChart(db, collectionId, r.chart.moment);
      if (match) {
        const fill = !match.is_self && ((!match.name && r.name) || (!match.relationship && r.relationship));
        const row = fill ? await updateChart(db, match, { person: { name: match.name ?? r.name, relationship: match.relationship ?? r.relationship } }) : match;
        out.push({ row, saved: { person_id: row.id, already_saved: true } });
      } else {
        const row = await insertChart(db, collectionId, false, r.chart.moment, { name: r.name, relationship: r.relationship });
        out.push({ row, saved: { person_id: row.id, already_saved: false } });
        afterSave?.();
      }
    } catch (e) {
      if (!(e instanceof InvalidInput)) console.error(`keeping a chart failed: ${(e as Error).name}`);
      out.push({ saved: { not_saved: e instanceof InvalidInput && e.message.includes(String(MAX_CHARTS)) ? "The collection is full." : "Couldn't save this chart." } });
    }
  }
  return out;
}
