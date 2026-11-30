import { InvalidInput, isoDate, type BirthMoment } from "./birth-moment";
import { now, randomId, sha256 } from "./crypto";
import type { Places } from "./birth-moment";
import { round } from "./ruby";
import { localToUtc } from "./timezone";
import { VedicChart } from "./vedic-chart";

export const RELATIONSHIPS = ["partner", "friend", "family", "other"];
export const KEEP_DELETED = 30 * 86400;
/** Including recently removed ones, which can be restored. */
export const MAX_CHARTS = 500;

const VIEW = /^[a-z2-9]{16}$/, SECRET = /^[a-z2-9]{26}$/;

export interface Link { viewId: string; secret: string }

export const newLink = (): Link => ({ viewId: randomId(16), secret: randomId(26) });
export const linkUrl = (origin: string, l: Link) => `${origin}/c/${l.viewId}#${l.secret}`;
export const validViewId = (s: unknown): s is string => typeof s === "string" && VIEW.test(s);
export const validLink = (l: { viewId?: unknown; secret?: unknown }): l is Link => validViewId(l.viewId) && typeof l.secret === "string" && SECRET.test(l.secret);

/** Reads a pasted private link. Null when it isn't one; secret is missing when only the share half was pasted. */
export function parseLink(text: string): { viewId: string; secret: string | null } | null {
  const m = text.trim().match(/\/c\/([a-z2-9]{16})(?:[?/][^#\s]*)?(?:#([a-z2-9]{26}))?$/i);
  return m && { viewId: m[1].toLowerCase(), secret: m[2]?.toLowerCase() ?? null };
}

export interface Collection { id: number; view_id: string; shared: number; created_at: number }

const hashSecret = (l: Link) => sha256(`${l.viewId}:${l.secret}`);

/** Null if the link was used before: replaced and erased links never come back. */
export async function createCollection(db: D1Database, link: Link): Promise<number | null> {
  const row = await db.prepare(
    "INSERT INTO collections (view_id, secret_hash, created_at) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM retired_views WHERE view_id = ?1) ON CONFLICT (view_id) DO NOTHING RETURNING id",
  ).bind(link.viewId, await hashSecret(link), now()).first<{ id: number }>();
  return row?.id ?? null;
}

/** The collection a full private link opens, or null. */
export async function openLink(db: D1Database, link: { viewId?: unknown; secret?: unknown }): Promise<Collection | null> {
  if (!validLink(link)) return null;
  return db.prepare("SELECT id, view_id, shared, created_at FROM collections WHERE view_id = ? AND secret_hash = ? AND deleted_at IS NULL")
    .bind(link.viewId, await hashSecret(link)).first<Collection>();
}

export const sharedCollection = (db: D1Database, viewId: string) =>
  db.prepare("SELECT id, view_id, shared, created_at FROM collections WHERE view_id = ? AND shared = 1 AND deleted_at IS NULL").bind(viewId).first<Collection>();

/**
 * A new link for the collection. The old one stops working for good, along with
 * any connection still being made with it. Null if someone else replaced it first.
 */
export async function replaceLink(db: D1Database, id: number, oldViewId: string): Promise<Link | null> {
  const link = newLink();
  const [, , , updated] = await db.batch<{ id: number }>([
    db.prepare("INSERT OR IGNORE INTO retired_views (view_id, retired_at) SELECT view_id, ? FROM collections WHERE id = ? AND view_id = ?").bind(now(), id, oldViewId),
    db.prepare("DELETE FROM oauth_codes WHERE collection_id = ? AND used_at IS NULL AND EXISTS (SELECT 1 FROM collections WHERE id = ? AND view_id = ?)").bind(id, id, oldViewId),
    // An emailed claim left over from the move would otherwise undo this later.
    db.prepare("DELETE FROM one_time_links WHERE collection_id = ? AND purpose = 'claim' AND used_at IS NULL AND EXISTS (SELECT 1 FROM collections WHERE id = ? AND view_id = ?)").bind(id, id, oldViewId),
    db.prepare("UPDATE collections SET view_id = ?, secret_hash = ?, moved_at = NULL WHERE id = ? AND view_id = ? RETURNING id").bind(link.viewId, await hashSecret(link), id, oldViewId),
  ]);
  return updated.results.length ? link : null;
}

const LIVE_CLAIM = "SELECT o.collection_id FROM one_time_links o JOIN collections c ON c.id = o.collection_id WHERE o.token_hash = ? AND o.purpose = 'claim' AND o.used_at IS NULL AND o.expires_at > ? AND c.deleted_at IS NULL";

/** The collection an unused claim is for, or null. */
export const findClaim = async (db: D1Database, tokenHash: string) =>
  (await db.prepare(LIVE_CLAIM).bind(tokenHash, now()).first<{ collection_id: number }>())?.collection_id ?? null;

export const countCharts = async (db: D1Database, id: number) =>
  (await db.prepare("SELECT count(*) AS n FROM charts WHERE collection_id = ? AND deleted_at IS NULL").bind(id).first<{ n: number }>())!.n;

/** Makes a moved collection's first link work. The same claim always gives the same link, so doing it again changes nothing. */
export async function claimLink(db: D1Database, tokenHash: string, link: Link): Promise<boolean> {
  return !!(await db.prepare(`UPDATE collections SET view_id = ?, secret_hash = ?, moved_at = NULL WHERE id = (${LIVE_CLAIM}) RETURNING id`)
    .bind(link.viewId, await hashSecret(link), tokenHash, now()).first());
}

export const spendClaim = (db: D1Database, tokenHash: string) =>
  db.prepare("UPDATE one_time_links SET used_at = ? WHERE token_hash = ? AND purpose = 'claim' AND used_at IS NULL").bind(now(), tokenHash).run();

/** Spent in the last few minutes: the button was pressed twice, or the reply was lost. */
export const justSpent = async (db: D1Database, tokenHash: string) =>
  !!(await db.prepare("SELECT 1 FROM one_time_links WHERE token_hash = ? AND purpose = 'claim' AND used_at > ?").bind(tokenHash, now() - 600).first());

export interface ChartRow {
  id: number; collection_id: number; is_self: number; name: string | null; relationship: string | null;
  date: string; time: string; time_approximate: number; place: string; share_place: string | null; latitude: number; longitude: number; timezone: string; deleted_at: number | null;
}

export const listCharts = async (db: D1Database, collectionId: number): Promise<ChartRow[]> =>
  (await db.prepare("SELECT * FROM charts WHERE collection_id = ? AND deleted_at IS NULL ORDER BY is_self DESC, created_at, id").bind(collectionId).all<ChartRow>()).results;

export const findChart = (db: D1Database, collectionId: number, id: number) =>
  db.prepare("SELECT * FROM charts WHERE collection_id = ? AND id = ? AND deleted_at IS NULL").bind(collectionId, id).first<ChartRow>();

export const ownChart = (db: D1Database, collectionId: number) =>
  db.prepare("SELECT * FROM charts WHERE collection_id = ? AND is_self = 1 AND deleted_at IS NULL").bind(collectionId).first<ChartRow>();

const pad = (n: number) => String(n).padStart(2, "0");
const clockText = (m: BirthMoment) => `${pad(m.time.hour)}:${pad(m.time.minute)}:${pad(m.time.second)}`;

/** Someone already saved with this birth (same date, minute and place), the user's own chart first. */
export async function matchingChart(db: D1Database, collectionId: number, m: BirthMoment): Promise<ChartRow | null> {
  return db.prepare(
    "SELECT * FROM charts WHERE collection_id = ? AND date = ? AND substr(time, 1, 5) = ? AND latitude = ? AND longitude = ? AND deleted_at IS NULL ORDER BY is_self DESC, created_at, id LIMIT 1",
  ).bind(collectionId, isoDate(m.date), clockText(m).slice(0, 5), round(m.latitude, 4), round(m.longitude, 4)).first<ChartRow>();
}

export interface Person { name?: string | null; relationship?: string | null }

const tidy = (s: string | null | undefined) => (s == null ? null : s.trim() || null);

export function checkPerson(p: Person): { name: string | null; relationship: string | null } {
  const name = tidy(p.name), relationship = tidy(p.relationship)?.toLowerCase() ?? null;
  if (name && [...name].length > 80) throw new InvalidInput("Name is too long (maximum is 80 characters)");
  if (relationship && !RELATIONSHIPS.includes(relationship)) throw new InvalidInput("Relationship is not included in the list");
  return { name, relationship };
}

const birthValues = (m: BirthMoment) =>
  [isoDate(m.date), clockText(m), m.timeApproximate ? 1 : 0, m.place, m.placeLookedUp ? m.place : null, round(m.latitude, 4), round(m.longitude, 4), m.timezone] as const;

export async function insertChart(db: D1Database, collectionId: number, isSelf: boolean, m: BirthMoment, person: Person = {}): Promise<ChartRow> {
  const { name, relationship } = checkPerson(person), t = now();
  const { n } = (await db.prepare("SELECT count(*) AS n FROM charts WHERE collection_id = ?").bind(collectionId).first<{ n: number }>())!;
  if (n >= MAX_CHARTS) throw new InvalidInput(`This collection is full (${MAX_CHARTS} charts). Remove one first.`);
  return (await db.prepare(
    `INSERT INTO charts (collection_id, is_self, name, relationship, date, time, time_approximate, place, share_place, latitude, longitude, timezone, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(collectionId, isSelf ? 1 : 0, name, relationship, ...birthValues(m), t, t).first<ChartRow>())!;
}

export async function updateChart(db: D1Database, row: ChartRow, changes: { moment?: BirthMoment; person?: Person }): Promise<ChartRow> {
  const { name, relationship } = checkPerson({ name: row.name, relationship: row.relationship, ...changes.person });
  const birth = changes.moment ? birthValues(changes.moment) : [row.date, row.time, row.time_approximate, row.place, row.share_place, row.latitude, row.longitude, row.timezone];
  return (await db.prepare(
    `UPDATE charts SET name = ?, relationship = ?, date = ?, time = ?, time_approximate = ?, place = ?, share_place = ?, latitude = ?, longitude = ?, timezone = ?, updated_at = ?
     WHERE collection_id = ? AND id = ? AND deleted_at IS NULL RETURNING *`,
  ).bind(name, relationship, ...birth, now(), row.collection_id, row.id).first<ChartRow>())!;
}

export function rowMoment(r: ChartRow): BirthMoment {
  const [year, month, day] = r.date.split("-").map(Number), [hour, minute, second] = r.time.split(":").map(Number);
  return {
    date: { year, month, day }, time: { hour, minute, second }, latitude: r.latitude, longitude: r.longitude, timezone: r.timezone, place: r.place, placeLookedUp: r.share_place !== null,
    timeApproximate: r.time_approximate === 1, utc: localToUtc(r.timezone, year, month, day, hour, minute, second),
  };
}

export const rowChart = (r: ChartRow) => new VedicChart(rowMoment(r));

/** Marks activity at most once an hour, so reads don't turn into writes. */
export const touch = (db: D1Database, collectionId: number, grantId: number) => {
  const t = now(), stale = t - 3600;
  return db.batch([
    db.prepare("UPDATE collections SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)").bind(t, collectionId, stale),
    db.prepare("UPDATE oauth_grants SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)").bind(t, grantId, stale),
  ]);
};

/** Erases the collection and everything in it, including its assistants' access. */
export const eraseCollection = (db: D1Database, id: number) =>
  db.batch([
    db.prepare("INSERT OR IGNORE INTO retired_views (view_id, retired_at) SELECT view_id, ? FROM collections WHERE id = ?").bind(now(), id),
    db.prepare("DELETE FROM collections WHERE id = ?").bind(id),
  ]);

/**
 * City names for the share page, looked up from coordinates when the place was
 * typed by someone. Only while sharing is on; a few at a time.
 */
export async function fillSharePlaces(db: D1Database, collectionId: number, places: Places): Promise<void> {
  const { results } = await db.prepare("SELECT id, latitude, longitude FROM charts WHERE collection_id = ? AND share_place IS NULL AND deleted_at IS NULL LIMIT 20")
    .bind(collectionId).all<{ id: number; latitude: number; longitude: number }>();
  for (let i = 0; i < results.length; i += 5) {
    await Promise.all(results.slice(i, i + 5).map(async (r) => {
      const city = await places.cityAt(r.latitude, r.longitude);
      if (city) await db.prepare("UPDATE charts SET share_place = ? WHERE collection_id = ? AND id = ? AND latitude = ? AND longitude = ?").bind(city, collectionId, r.id, r.latitude, r.longitude).run();
    }));
  }
}
