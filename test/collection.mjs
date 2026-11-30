// The private link: share page, Manage, replacing, erasing, clean-up, site pages.
import { base, connect, finish, freeze, manage, mcp, MUMBAI, ok, origin, PUNE, rows, sql, tool } from "./lib.mjs";
const page = async (path) => { const r = await fetch(new URL(path, base), { redirect: "manual" }); return { status: r.status, h: r.headers, html: await r.text() }; };
const a = await connect(); const [path, secret] = [new URL(a.link).pathname, new URL(a.link).hash.slice(1)];
await tool(a.access_token, "save_my_birth_details", { ...PUNE, time: "06:41" });
await tool(a.access_token, "save_person", { ...MUMBAI, name: "Zelda <b>Quux</b>", relationship: "partner" });
await tool(a.access_token, "save_person", { date: "1962-07-01", time: "23:15", latitude: 51.5074, longitude: -0.1278, timezone: "Europe/London", place: "London", name: "Nan", relationship: "family" });

// Off by default, and indistinguishable from a link that doesn't exist.
const off = await page(path), fake = await page(`/c/${"z".repeat(16)}`);
ok(off.status === 200 && off.html.replaceAll(path.slice(3), "X") === fake.html.replaceAll("z".repeat(16), "X"), "an unshared collection looks like one that doesn't exist");
ok(!/1990|Pune|Aquarius|Zelda/.test(off.html), "nothing is shown while sharing is off");
for (const [k, v] of [["cache-control", "no-store"], ["referrer-policy", "no-referrer"], ["x-frame-options", "DENY"]]) ok(off.h.get(k) === v, `share page ${k}`);
ok(/noindex/.test(off.h.get("x-robots-tag")) && /script-src 'self';/.test(off.h.get("content-security-policy")) && !off.html.includes("cloudflareinsights") && !off.h.getSetCookie().length, "share page: noindex, own scripts, no analytics, no cookies");

// Manage
const m = await manage(a.link, "open"); ok(m.status === 200 && m.body.collection.charts.length === 3 && m.body.collection.apps.length === 1 && !m.body.collection.shared, "the full link opens Manage", m);
ok(m.body.collection.charts[0].is_self && m.body.collection.charts[1].name === "Zelda <b>Quux</b>", "own chart first, names shown to the owner");
for (const [label, link, extra, headers, want] of [["wrong secret", a.link.slice(0, -1) + (a.link.endsWith("a") ? "b" : "a"), {}, {}, 404], ["no secret", a.link, { secret: "" }, {}, 404], ["other site", a.link, {}, { Origin: "https://evil.example" }, 403], ["form post", a.link, {}, { "Content-Type": "text/plain" }, 403], ["unknown action", a.link, {}, {}, 400]])
  ok((await manage(link, label === "unknown action" ? "nope" : "open", extra, headers)).status === want, `manage refuses: ${label}`);
ok((await fetch(`${base}${path}/manage`)).status === 405, "GET manage is a 405");
const z = m.body.collection.charts[1], own = m.body.collection.charts[0];
const ed = await manage(a.link, "edit", { id: z.id, name: "  Zed ", relationship: "friend" }); ok(ed.body.collection.charts[1].name === "Zed" && ed.body.collection.charts[1].relationship === "friend", "rename");
ok((await manage(a.link, "edit", { id: z.id, name: "x".repeat(81) })).status === 422 && (await manage(a.link, "edit", { id: z.id, name: "Z", relationship: "enemy" })).status === 422, "edits are validated");
await manage(a.link, "edit", { id: own.id, name: "Me", relationship: "partner" }); ok((await rows("SELECT relationship r FROM charts WHERE id = ?", own.id))[0].r === null, "your own chart has no relationship");
await manage(a.link, "edit", { id: z.id, name: "Zelda Quux", relationship: "partner" });

// Share page
// Assistants often send coordinates and their own words for the place.
await tool(a.access_token, "save_person", { ...PUNE, date: "1971-02-03", place: "Zelda Quux's home, 12 Main St, Pune" });
await tool(a.access_token, "save_person", { ...PUNE, date: "1972-02-03", place: undefined });
await tool(a.access_token, "save_person", { ...PUNE, date: "1973-02-03", latitude: 89.95, place: "North Polely Person" });
await tool(a.access_token, "save_person", { date: "1974-02-03", time: "10:00", place: "Springfield" });
await manage(a.link, "share", { on: true });
const on = await page(path); await manage(a.link, "share", { on: "yes" });
ok((await page(path)).html.includes("Opening"), "only a real true turns sharing on"); await manage(a.link, "share", { on: true });
ok(/14 March 1990/.test(on.html) && /Pune, Maharashtra, India/.test(on.html) && /Springfield, Illinois/.test(on.html) && /3 February 1973/.test(on.html) && /15 March 1990/.test(on.html) && /1 July 1962/.test(on.html) && /Aquarius ascendant/.test(on.html), "shared page shows dates, places and charts");
const visible = on.html.replace(/<head>[\s\S]*?<\/head>/, "").replace(path.slice(3), "");
for (const bad of ["Zelda", "Quux", "12 Main", "Polely", "Pune, India", "89.95", "Nan", "Me<", "partner", "family", "friend", "06:41", "06:30", "23:15", "18.52", "73.85", "51.5", "Asia/Kolkata", "Europe/London", secret, "Claude", "is_self", "your chart"]) ok(!visible.includes(bad), `shared page hides ${bad}`);
for (const r of await rows("SELECT id FROM charts WHERE collection_id = (SELECT id FROM collections WHERE view_id = ?)", path.slice(3))) ok(!new RegExp(`(id|data)[^>]*["=]${r.id}["\\s]`).test(visible), "no chart ids on the shared page");
ok(on.html.indexOf("1 July 1962") < on.html.indexOf("14 March 1990") && on.html.indexOf("14 March 1990") < on.html.indexOf("15 March 1990"), "ordered by date, not by whose it is");
await sql("UPDATE charts SET share_place = ? WHERE id = ?", '<script>alert(1)</script>', z.id); ok(!(await page(path)).html.includes("<script>alert"), "places are escaped"); await sql("UPDATE charts SET share_place = 'Mumbai, India' WHERE id = ?", z.id);
await tool(a.access_token, "save_person", { ...MUMBAI, date: "1975-02-03", place: "My secret place" }); await new Promise((r) => setTimeout(r, 400));
const later = (await page(path)).html; ok(/3 February 1975<\/h2><p class="share-place">Mumbai, Maharashtra, India/.test(later) && !later.includes("secret place"), "charts added while sharing get a city name too");
ok((await rows("SELECT place FROM charts WHERE date = '1975-02-03'"))[0].place === "My secret place", "the owner's own wording is kept for the owner");

// Remove and restore
await manage(a.link, "remove", { id: z.id });
ok((await tool(a.access_token, "get_my_chart", { person_id: z.id })).content[0].error === "person_not_found" && !(await page(path)).html.includes("15 March 1990"), "removed charts vanish from tools and the shared page");
ok((await manage(a.link, "open")).body.collection.removed.length === 1, "and wait in Recently removed");
await manage(a.link, "restore", { id: z.id }); ok((await tool(a.access_token, "get_my_chart", { person_id: z.id })).content[0].person?.name === "Zelda Quux", "restore brings it back");
await manage(a.link, "remove", { id: own.id }); ok((await tool(a.access_token, "get_my_chart")).content[0].error === "no_birth_details", "your own chart can be removed");
await tool(a.access_token, "save_my_birth_details", PUNE); const clash = await manage(a.link, "restore", { id: own.id }); ok(clash.status === 422 && /new chart/.test(clash.body.error), "restoring over a newer own chart explains itself", clash);

// Disconnect and replace
const second = await connect({ link: a.link }); const apps = (await manage(a.link, "open")).body.collection.apps; ok(apps.length === 2, "both assistants listed");
await manage(a.link, "disconnect", { id: apps[1].id }); ok((await mcp(second.access_token, "ping")).status === 401 && (await mcp(a.access_token, "ping")).status === 200, "disconnecting cuts off just that assistant");
const rep = await manage(a.link, "replace"); const fresh = rep.body.link.replace(/^https?:\/\/[^/]+/, origin);
ok(rep.status === 200 && fresh !== a.link && (await manage(a.link, "open")).status === 404 && (await manage(fresh, "open")).status === 200, "replacing kills the old link");
ok((await connect({ link: a.link })).res.status === 422 && (await page(path)).html.includes("Opening") && (await page(new URL(fresh).pathname)).html.includes("14 March 1990"), "the old link can't connect or be viewed; the new one can");
ok((await mcp(a.access_token, "ping")).status === 200, "connected assistants stay connected");

// Clean-up and erase
await manage(fresh, "remove", { id: z.id }); await fetch(`${base}/__cron`); ok((await rows("SELECT id FROM charts WHERE id = ?", z.id)).length === 1, "removed charts are kept at first");
await freeze(Date.now() + 31 * 864e5); await fetch(`${base}/__cron`); await freeze(); ok((await rows("SELECT id FROM charts WHERE id = ?", z.id)).length === 0, "and erased after 30 days");
const stay = await connect(); await tool(stay.access_token, "save_my_birth_details", PUNE);
const cid = (await rows("SELECT id FROM collections WHERE view_id = ?", new URL(fresh).pathname.slice(3)))[0].id;
const gone = await manage(fresh, "erase"); ok(gone.body.erased && (await mcp(a.access_token, "ping")).status === 401 && (await manage(fresh, "open")).status === 404, "erase disconnects and closes the link");
for (const t of ["charts", "oauth_grants", "oauth_codes", "one_time_links"]) ok((await rows(`SELECT count(*) n FROM ${t} WHERE collection_id = ?`, cid))[0].n === 0, `erase clears ${t}`);
ok((await rows("SELECT count(*) n FROM oauth_tokens t LEFT JOIN oauth_grants g ON g.id = t.grant_id WHERE g.id IS NULL"))[0].n === 0, "no orphaned tokens");
ok((await tool(stay.access_token, "list_my_people")).content[0].people.length === 1, "other collections are untouched");

// Site
for (const p of ["/", "/connect", "/connect/claude", "/privacy", "/terms", "/support", "/learn", "/learn/what-is-a-dasha", "/chart", "/people", "/settings", "/llms.txt", "/robots.txt", "/app.css", "/collection.css", "/js/collection.js", "/js/copy.js", "/favicon.png", "/og-image.png", "/openai.svg"]) ok((await page(p)).status === 200, `GET ${p}`);
const map = await page("/sitemap.xml"); const locs = [...map.html.matchAll(/<loc>(.*?)<\/loc>/g)].map((x) => new URL(x[1]).pathname); ok(locs.length === 12, "sitemap", locs);
for (const p of locs) {
  const { html } = await page(p);
  for (const [, href] of html.matchAll(/href="(\/[^"#]*)/g)) ok((await page(href)).status === 200, `${p} → ${href}`);
  const words = html.replace(/<[^>]+>/g, " "); const stale = words.match(/sign(ing)? (in|up)\b|your email|sign-in code|magic link|Hetzner|Resend/i);
  ok(!stale || /no account, no email|sign up for|sign in roughly|sign in the|sign in Vedic|needs no sign-in/i.test(words.slice(Math.max(0, stale.index - 40), stale.index + 60)), `${p} has no account wording`, stale && words.slice(stale.index - 40, stale.index + 40));
}
const home = await page("/"); ok(home.html.includes("test-token") && /form-action 'self'/.test(home.h.get("content-security-policy")), "analytics beacon on public pages only");
for (const p of ["/c/abc.", "/c/%20x", "/session/new", "/admin/users", "/wp-login.php", "/learn/nope", "/c/", "/oauth"]) { const r = await fetch(base + p, { redirect: "manual" }); ok(r.status === 302 && r.headers.get("location") === "/#", `${p} goes home and drops any secret`); }
ok((await fetch(`${base}/session`, { method: "POST", redirect: "manual" })).status === 302, "old form posts go home");
for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp/me", "/.well-known/oauth-authorization-server"]) { const r = await page(p); const w = JSON.parse((await import("./lib.mjs")).golden("protocol.json")[`GET ${p}`].body); ok(JSON.stringify(JSON.parse(r.html)).replaceAll(origin, "https://dasha.fm") === JSON.stringify(w), `${p} identical`); }
ok((await page("/.well-known/openai-apps-challenge")).html === "iDZVxG4A7LhKtBHAxDE-h50juQoEbG24nw6fgvpnaIw" && (await page("/.well-known/openid-configuration")).status === 404, "OpenAI challenge and OIDC 404");
for (const me of ["GET", "DELETE"]) ok((await fetch(`${base}/mcp/me`, { method: me })).status === 405, `${me} /mcp/me is a 405`);
// HTTPS
for (const [u, want] of [["http://dasha.fm/c/abc", "https://dasha.fm/c/abc"], ["https://www.dasha.fm/learn?x=1", "https://dasha.fm/learn?x=1"], ["http://www.dasha.fm/", "https://dasha.fm/"]]) { const r = await (await fetch(`${base}/__as?u=${encodeURIComponent(u)}`)).json(); ok(r.status === 301 && r.location === want, `${u} redirects`, r); }
const sec = await (await fetch(`${base}/__as?u=${encodeURIComponent("https://dasha.fm/up")}`)).json(); ok(sec.hsts === "max-age=31536000", "HSTS over https", sec);
ok((await fetch(`${base}${path}/manage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret, action: "open", pad: "x".repeat(20_000) }) })).status === 404, "oversized manage requests are refused");
finish("collection");
