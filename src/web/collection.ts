import { checkPerson, eraseCollection, fillSharePlaces, KEEP_DELETED, linkUrl, listCharts, openLink, replaceLink, rowChart, sharedCollection, updateChart, validViewId, type ChartRow, type Collection } from "../collections";
import { InvalidInput, isoDate } from "../birth-moment";
import { now } from "../crypto";
import type { Env } from "../env";
import { ipOf, limited, readBody } from "../limits";
import { livePlaces } from "../places";
import { html, type Html } from "./html";
import { page } from "./layout";

// /c/<view id>. Without the secret it's the share page (when sharing is on).
// The secret stays after the # in the browser; the page's script posts it to
// /c/<view id>/manage.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};

/**
 * Birth date, city and chart only, ordered by date. The city comes from the
 * geocoder: `place` can hold anything an assistant wrote, including a name.
 */
function shareList(charts: ChartRow[]): Html {
  const cards = [...charts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.time < b.time ? -1 : 1)).map((row) => {
    const chart = rowChart(row);
    return html`<li class="natal-chart-card natal-chart-card--solo share-card"><h2>${longDate(row.date)}</h2>${row.share_place ? html`<p class="share-place">${row.share_place}</p>` : ""}
<pre class="chart-ascii" aria-label="North Indian birth chart">${chart.ascii()}</pre>
<p class="chart-caption">${chart.ascendantSign} ascendant · Moon in ${chart.natal.Moon.nakshatra}</p></li>`;
  });
  return html`<ul class="share-list">${cards}</ul>`;
}

/**
 * Unknown, unshared and malformed links all get the same page. Its script
 * sends anyone without a working secret home.
 */
export async function collectionPage(request: Request, env: Env, viewId: string): Promise<Response> {
  const url = new URL(request.url);
  if (await limited(env.LINK_LIMIT, `view:${ipOf(request)}`)) return new Response("Too many requests. Wait a minute and try again.", { status: 429, headers: { "Cache-Control": "no-store" } });
  const shared = validViewId(viewId) ? await sharedCollection(env.DB, viewId) : null;
  const charts = shared ? await listCharts(env.DB, shared.id) : [];
  const body = html`<article class="collection" data-view="${viewId}" data-shared="${shared ? "yes" : "no"}">
<header class="collection-header"><p class="welcome-wordmark"><a href="/">Dasha.fm</a></p><h1>${shared ? "A chart collection" : "Your collection"}</h1></header>
<div id="manage" hidden></div>
${shared ? html`<section id="shared" aria-label="Shared charts">${charts.length ? shareList(charts) : html`<p>No charts here yet.</p>`}</section>` : html`<p id="opening">Opening…</p>`}
<noscript><p>${shared ? "Managing a collection needs JavaScript." : "Opening a collection needs JavaScript."}</p></noscript>
</article>`;
  return page(url, { title: shared ? "A chart collection — Dasha.fm" : "Dasha.fm", private: true, script: "/js/collection.js", body });
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex", "X-Content-Type-Options": "nosniff" } });

async function overview(db: D1Database, c: Collection, origin: string) {
  const [charts, removed, apps] = await Promise.all([
    listCharts(db, c.id),
    db.prepare("SELECT * FROM charts WHERE collection_id = ? AND deleted_at > ? ORDER BY deleted_at DESC").bind(c.id, now() - KEEP_DELETED).all<ChartRow>(),
    db.prepare("SELECT g.id, o.name, g.created_at, g.last_used_at FROM oauth_grants g JOIN oauth_clients o ON o.id = g.client WHERE g.collection_id = ? AND g.revoked_at IS NULL ORDER BY g.created_at").bind(c.id).all<{ id: number; name: string; created_at: number; last_used_at: number | null }>(),
  ]);
  const view = (r: ChartRow) => {
    const chart = rowChart(r);
    return {
      id: r.id, is_self: r.is_self === 1, name: r.name, relationship: r.relationship, date: isoDate(chart.moment.date), date_text: longDate(r.date), time: r.time.slice(0, 5), time_is_approximate: r.time_approximate === 1,
      place: r.place, latitude: r.latitude, longitude: r.longitude, timezone: r.timezone, ascendant: chart.ascendantSign, moon: chart.natal.Moon.nakshatra, ascii: chart.ascii(),
    };
  };
  return { shared: c.shared === 1, share_url: `${origin}/c/${c.view_id}`, charts: charts.map(view), removed: removed.results.map((r) => ({ id: r.id, name: r.name, date_text: longDate(r.date), place: r.place })), apps: apps.results };
}

/** Every request carries the secret; there is no session. */
export async function manage(request: Request, env: Env, viewId: string): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  const from = request.headers.get("Origin");
  if ((from && from !== url.origin) || !(request.headers.get("Content-Type") ?? "").startsWith("application/json")) return json({ error: "forbidden" }, 403);
  if (await limited(env.LINK_LIMIT, ipOf(request))) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  const text = await readBody(request, 16_384);
  let body: Record<string, unknown>;
  try { body = Object(JSON.parse(text ?? "{}")); } catch { body = {}; }
  const c = await openLink(env.DB, { viewId, secret: body.secret });
  if (!c) return json({ error: "not_found" }, 404);

  const db = env.DB, id = Number(body.id);
  const one = async (sql: string, ...binds: unknown[]) => !!(await db.prepare(sql).bind(...binds).first());
  let done = true;
  try {
    switch (body.action) {
      case "open":
        break;
      case "edit": {
        const row = await db.prepare("SELECT * FROM charts WHERE collection_id = ? AND id = ? AND deleted_at IS NULL").bind(c.id, id).first<ChartRow>();
        if (!row) { done = false; break; }
        const person = checkPerson({ name: String(body.name ?? ""), relationship: row.is_self ? "" : String(body.relationship ?? "") });
        await updateChart(db, row, { person });
        break;
      }
      case "remove":
        done = await one("UPDATE charts SET deleted_at = ? WHERE collection_id = ? AND id = ? AND deleted_at IS NULL RETURNING 1", now(), c.id, id);
        break;
      case "restore":
        done = await one("UPDATE charts SET deleted_at = NULL WHERE collection_id = ? AND id = ? AND deleted_at IS NOT NULL RETURNING 1", c.id, id).catch(() => {
          throw new InvalidInput("You've saved a new chart of your own since. Remove that one first.");
        });
        break;
      case "share":
        await db.prepare("UPDATE collections SET shared = ? WHERE id = ?").bind(body.on === true ? 1 : 0, c.id).run();
        c.shared = body.on === true ? 1 : 0;
        if (c.shared) await fillSharePlaces(db, c.id, livePlaces);
        break;
      case "disconnect":
        done = await one("UPDATE oauth_grants SET revoked_at = ? WHERE collection_id = ? AND id = ? AND revoked_at IS NULL RETURNING 1", now(), c.id, id);
        break;
      case "replace": {
        const link = await replaceLink(db, c.id, c.view_id);
        if (!link) return json({ error: "Your link was just replaced somewhere else. Use the newer one." }, 409);
        return json({ link: linkUrl(url.origin, link), collection: await overview(db, { ...c, view_id: link.viewId }, url.origin) });
      }
      case "erase":
        await eraseCollection(db, c.id);
        return json({ erased: true });
      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    if (e instanceof InvalidInput) return json({ error: e.message }, 422);
    console.error(`manage ${String(body.action)} failed: ${(e as Error).name}`);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
  if (!done) return json({ error: "That's already gone. Reload to see the latest." }, 409);
  return json({ collection: await overview(db, c, url.origin) });
}
