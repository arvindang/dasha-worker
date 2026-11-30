import { claimLink, countCharts, findClaim, justSpent, linkUrl, openLink, spendClaim, type Link } from "../collections";
import { derivedId, sha256 } from "../crypto";
import type { Env } from "../env";
import { ipOf, limited, readBody } from "../limits";
import { html, type Html } from "./html";
import { copyField, page } from "./layout";

// Temporary: /claim#<token>, emailed once to people who had an account, swaps
// the email for a private link. The token sits after the # so opening the page
// doesn't send it anywhere. Pressing the button makes the link work, and the
// same claim shows the same link until the person says they've saved it.

const card = (url: URL, title: string, body: Html, status = 200, script?: string) =>
  page(url, { title: `${title} — Dasha.fm`, private: true, status, script, body: html`<section class="oauth-consent"><div class="oauth-consent-card"><h1>${title}</h1>${body}</div></section>` });

const gone = (url: URL) =>
  card(url, "This link no longer works", html`<p>It may have been used already, or have expired. If you saved your private link, open that instead.</p>
<p>Assistants you connected keep working either way. <a href="/support">Get help</a></p>`, 410);

const linkFor = async (env: Env, token: string): Promise<Link> =>
  ({ viewId: await derivedId(env.SIGNING_KEY, `claim-view:${token}`, 16), secret: await derivedId(env.SIGNING_KEY, `claim-secret:${token}`, 26) });

export async function claim(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" || request.method === "HEAD") {
    return card(url, "Get your private link", html`<p>Dasha.fm no longer uses email accounts. Your charts are now kept by one private link.</p>
<form method="post" action="/claim" id="claim" hidden><input type="hidden" name="token"><button class="btn btn-primary" name="action" value="show">Show my link</button></form>
<p id="claim-missing" hidden>This address is incomplete. Open the link from our email again, the whole of it.</p>
<noscript><p>This page needs JavaScript to read the link from our email.</p></noscript>`, 200, "/js/claim.js");
  }
  if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, POST" } });
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return new Response("Forbidden", { status: 403 });
  if (await limited(env.LINK_LIMIT, `claim:${ipOf(request)}`)) return card(url, "Too many tries", html`<p>Wait a minute and try again.</p>`, 429);

  const form = new URLSearchParams((await readBody(request, 4096)) ?? ""), token = form.get("token") ?? "", hash = await sha256(token);
  const finishing = form.get("action") === "finish" && form.get("saved") === "yes", collectionId = await findClaim(env.DB, hash);
  if (!collectionId && !(finishing && (await justSpent(env.DB, hash)))) return gone(url);

  const link = await linkFor(env, token);
  if (collectionId && !(await claimLink(env.DB, hash, link))) return gone(url);
  if (!finishing) return save(env, url, token, link, collectionId!, form.get("action") === "finish" ? "Save your link, then tick the box to continue." : undefined);
  await spendClaim(env.DB, hash);
  return (await openLink(env.DB, link)) ? new Response(null, { status: 303, headers: { Location: linkUrl(url.origin, link), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }) : gone(url);
}

async function save(env: Env, url: URL, token: string, link: Link, collectionId: number, problem?: string): Promise<Response> {
  const n = await countCharts(env.DB, collectionId);
  return card(url, "Save your private link", html`<p>This link opens your collection of ${n === 1 ? "1 chart" : `${n} charts`}. It's the only way back, so keep it somewhere safe, like a password manager or notes.</p>
${copyField("private-link", "Your private link", linkUrl(url.origin, link))}
<ul class="oauth-consent-scopes">
<li><strong>Keep it to yourself.</strong> Anyone with the whole link can see and change your collection.</li>
<li><strong>We can't recover it.</strong> Your charts are no longer tied to your email, so we can't look you up.</li>
<li><strong>Connected assistants keep working.</strong> You only need the link on a new computer or account.</li>
</ul>
${problem ? html`<p class="connect-problem" role="alert">${problem}</p>` : ""}
<form method="post" action="/claim"><input type="hidden" name="token" value="${token}">
<p class="field-checkbox"><input type="checkbox" id="saved" name="saved" value="yes" required> <label for="saved">I've saved my link. The one in the email can stop working.</label></p>
<div class="oauth-consent-actions"><button class="btn btn-primary" name="action" value="finish">Open my collection</button></div></form>`);
}
