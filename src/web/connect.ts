import bcrypt from "bcryptjs";
import { createCollection, linkUrl, newLink, openLink, parseLink, validLink, type Link } from "../collections";
import { hmac, now, randomToken, same, sha256 } from "../crypto";
import type { Env } from "../env";
import { ipOf, limited, overDailyLimit, readBody } from "../limits";
import { issueCode, readAuthRequest, redirectBack, type AuthRequest } from "../oauth";
import { html, type Html } from "./html";
import { copyField, page } from "./layout";

// /oauth/authorize: an assistant asks for access, the person starts a
// collection or opens one with their private link, and goes back.

const CSRF = "__Host-dasha_connect", REVIEWER = "__Host-dasha_reviewer";
const FIELDS = ["client_id", "redirect_uri", "response_type", "scope", "state", "code_challenge", "code_challenge_method", "resource"];

const cookie = (request: Request, name: string) =>
  request.headers.get("Cookie")?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
const setCookie = (res: Response, name: string, value: string, maxAge: number) =>
  res.headers.append("Set-Cookie", `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`);

const failed = (url: URL, message: string, status = 400) =>
  page(url, {
    title: "Can't connect — Dasha.fm", private: true, status,
    body: html`<section class="oauth-consent"><div class="oauth-consent-card"><h1>This connection didn't work</h1><p>${message}</p>
<p><a href="/connect">How to connect Dasha.fm</a></p></div></section>`,
  });

export async function authorize(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const auth = await readAuthRequest(url.searchParams, env, url.origin);
    return "error" in auth ? failed(url, auth.error) : choose(request, env, url, auth, url.searchParams);
  }
  if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, POST" } });

  if (await limited(env.AUTH_LIMIT, ipOf(request))) return failed(url, "Too many tries from your network. Wait a minute, go back and try again.", 429);
  const text = await readBody(request, 32_768);
  if (text === null) return failed(url, "That request was too large.");
  const form = new URLSearchParams(text);
  const action = form.get("action"), csrf = form.get("csrf") ?? "", expected = cookie(request, CSRF) ?? "";
  const request_ = new URLSearchParams(FIELDS.flatMap((k) => form.getAll(k).map((v) => [k, v])));
  const auth = await readAuthRequest(request_, env, url.origin);
  if ("error" in auth) return failed(url, auth.error);
  if (!expected || !same(csrf, expected)) return choose(request, env, url, auth, request_, action === "create" || action === "start"
    ? "That page was open too long. If you saved a link from it, throw that one away and start again."
    : "That page was open too long. Please choose again.", 403);

  switch (action) {
    case "deny":
      return redirectBack(auth, { error: "access_denied", error_description: "The resource owner or authorization server denied the request." });
    case "start": {
      // Made now, so the link works the moment it's shown, even if they open it before Continue.
      if (await overDailyLimit(env, `create:${ipOf(request)}`, 100)) return failed(url, "Too many collections were started from your network today. Please try again tomorrow.", 429);
      let link = newLink();
      while (!(await createCollection(env.DB, link))) link = newLink();
      return saveLink(env, url, auth, request_, csrf, link);
    }
    case "create": {
      const link = { viewId: form.get("view_id"), secret: form.get("secret") };
      // Only a link this server just showed in this browser can start a collection.
      if (!validLink(link) || !same(form.get("signed") ?? "", await signLink(env, link, csrf))) return choose(request, env, url, auth, request_, TRY_AGAIN, 422);
      if (form.get("saved") !== "yes") return saveLink(env, url, auth, request_, csrf, link, "Save your link, then tick the box to continue.");
      // Start made it. Gone only if the link was replaced or erased since.
      const existing = await openLink(env.DB, link);
      return existing ? issueCode(env.DB, auth, existing.id) : choose(request, env, url, auth, request_, TRY_AGAIN, 422);
    }
    case "link":
      return useLink(request, env, url, auth, request_, form.get("link") ?? "");
    case "reviewer": {
      const id = await reviewerCollection(request, env);
      return id ? issueCode(env.DB, auth, id) : choose(request, env, url, auth, request_, "That reviewer sign-in has expired.", 422);
    }
    default:
      return choose(request, env, url, auth, request_);
  }
}

async function useLink(request: Request, env: Env, url: URL, auth: AuthRequest, params: URLSearchParams, pasted: string): Promise<Response> {
  if (await limited(env.LINK_LIMIT, ipOf(request))) return choose(request, env, url, auth, params, "Too many tries. Wait a minute and try again.", 429);
  if (/\/claim#/i.test(pasted)) return choose(request, env, url, auth, params, "That's the link from our email. Open it in your browser first to get your private link.", 422);
  const link = parseLink(pasted);
  if (!link) return choose(request, env, url, auth, params, "That isn't a Dasha.fm private link. It looks like dasha.fm/c/… with a # and more letters after it.", 422);
  if (!link.secret) return choose(request, env, url, auth, params, "That's only the sharing half of the link. Paste the whole link, including the # and everything after it.", 422);
  const collection = await openLink(env.DB, link);
  if (!collection) return choose(request, env, url, auth, params, "That link doesn't open a collection. It may have been replaced by a newer one.", 422);
  return issueCode(env.DB, auth, collection.id);
}

const hidden = (params: URLSearchParams, csrf: string) =>
  [...FIELDS.filter((k) => params.has(k)).map((k) => html`<input type="hidden" name="${k}" value="${params.get(k)}">`), html`<input type="hidden" name="csrf" value="${csrf}">`];

const destination = (auth: AuthRequest) => new URL(auth.redirectUri).host;

async function choose(request: Request, env: Env, url: URL, auth: AuthRequest, params: URLSearchParams, problem?: string, status = 200): Promise<Response> {
  const csrf = cookie(request, CSRF) ?? randomToken();
  const fields = hidden(params, csrf);
  const reviewer = await reviewerCollection(request, env);
  const body: Html = html`<section class="oauth-consent"><div class="oauth-consent-card">
<h1>Connect ${auth.client.name} to Dasha.fm</h1>
<p class="oauth-consent-subtitle">You'll go back to <strong>${destination(auth)}</strong>. If you didn't just ask for this, close this page.</p>
${problem ? html`<p class="connect-problem" role="alert">${problem}</p>` : ""}
<ul class="oauth-consent-scopes">
<li>Read the charts in your collection, and calculate dashas and transits from them</li>
<li>Save or update birth details when you ask it to</li>
</ul>
${reviewer ? html`<form method="post" action="/oauth/authorize">${fields}<button class="btn btn-primary" name="action" value="reviewer">Use the reviewer collection</button></form>` : ""}
<form method="post" action="/oauth/authorize" class="connect-start">${fields}
<h2>New here?</h2>
<p>Start a collection for your chart and the people you add. No account, no email.</p>
<button class="btn btn-primary" name="action" value="start">Start a collection</button></form>
<form method="post" action="/oauth/authorize" class="connect-link">${fields}
<h2>Have a collection?</h2>
<p>Used Dasha.fm with your email before? Open the link we emailed you first.</p>
<div class="field"><label for="link">Your private link</label>
<input type="text" id="link" name="link" placeholder="https://dasha.fm/c/…#…" autocomplete="off" autocapitalize="off" spellcheck="false" required></div>
<button class="btn btn-secondary" name="action" value="link">Open my collection</button></form>
<form method="post" action="/oauth/authorize">${fields}<button class="connect-deny" name="action" value="deny">Cancel</button></form>
</div></section>`;
  const res = page(url, { title: "Connect to Dasha.fm", private: true, body, status });
  setCookie(res, CSRF, csrf, 3600);
  return res;
}

const TRY_AGAIN = "Something went wrong. If you saved a link from the last page, throw that one away and start again.";
const signLink = (env: Env, link: Link, csrf: string) => hmac(env.SIGNING_KEY, `link:${link.viewId}:${link.secret}:${csrf}`);

async function saveLink(env: Env, url: URL, auth: AuthRequest, params: URLSearchParams, csrf: string, link: Link, problem?: string): Promise<Response> {
  const body = html`<section class="oauth-consent"><div class="oauth-consent-card">
<h1>Save your private link</h1>
<p>This link is the only way back to your collection. Keep it somewhere safe, like a password manager or notes.</p>
${copyField("private-link", "Your private link", linkUrl(url.origin, link))}
<ul class="oauth-consent-scopes">
<li><strong>Keep it to yourself.</strong> Anyone with the whole link can see and change your collection.</li>
<li><strong>We can't recover it.</strong> Without the link or a connected assistant, the collection is gone.</li>
<li><strong>New computer or account?</strong> Paste this link when you connect.</li>
</ul>
${problem ? html`<p class="connect-problem" role="alert">${problem}</p>` : ""}
<form method="post" action="/oauth/authorize">${hidden(params, csrf)}
<input type="hidden" name="view_id" value="${link.viewId}"><input type="hidden" name="secret" value="${link.secret}"><input type="hidden" name="signed" value="${await signLink(env, link, csrf)}">
<p class="field-checkbox"><input type="checkbox" id="saved" name="saved" value="yes" required> <label for="saved">I've saved my link</label></p>
<div class="oauth-consent-actions"><button class="btn btn-primary" name="action" value="create">Continue to ${auth.client.name}</button></div>
</form></div></section>`;
  const res = page(url, { title: "Save your link — Dasha.fm", private: true, body });
  setCookie(res, CSRF, csrf, 3600); // a fresh hour to save it
  return res;
}

// ---- OpenAI plugin reviewers (temporary) ----

async function reviewerCollection(request: Request, env: Env): Promise<number | null> {
  const token = env.REVIEWER_SIGN_IN_ENABLED === "true" && cookie(request, REVIEWER);
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT o.collection_id FROM one_time_links o JOIN reviewers r ON r.collection_id = o.collection_id WHERE o.token_hash = ? AND o.purpose = 'reviewer' AND o.expires_at > ?",
  ).bind(await sha256(token), now()).first<{ collection_id: number }>();
  return row?.collection_id ?? null;
}

const DUMMY = "$2b$12$C6UzMDM.H6dfI/f/IKcEeO7ZB6iRk1m1Yk6c0vJm2o4QxJ9n0w9yS";

export async function reviewerSignIn(request: Request, env: Env): Promise<Response> {
  if (env.REVIEWER_SIGN_IN_ENABLED !== "true") return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  let problem = "";
  if (request.method === "POST") {
    if ((await limited(env.REVIEWER_LIMIT, ipOf(request))) || (await overDailyLimit(env, `reviewer:${ipOf(request)}`, 50))) return new Response("Too many requests", { status: 429 });
    const form = new URLSearchParams((await readBody(request, 8192)) ?? ""), expected = cookie(request, CSRF) ?? "";
    const row = await env.DB.prepare("SELECT password_digest, collection_id FROM reviewers WHERE email = ?").bind((form.get("email_address") ?? "").trim().toLowerCase()).first<{ password_digest: string; collection_id: number }>();
    // bcrypt ignores anything past 72 bytes.
    const good = await bcrypt.compare((form.get("reviewer_password") ?? "").slice(0, 72), row?.password_digest ?? DUMMY);
    if (row && good && expected && same(form.get("csrf") ?? "", expected)) {
      const token = randomToken();
      await env.DB.prepare("INSERT INTO one_time_links (token_hash, purpose, collection_id, expires_at) VALUES (?, 'reviewer', ?, ?)").bind(await sha256(token), row.collection_id, now() + 900).run();
      const res = page(url, { title: "Reviewer — Dasha.fm", private: true, body: html`<section class="oauth-consent"><div class="oauth-consent-card"><h1>Signed in as reviewer</h1><p>Return to your assistant and connect Dasha.fm in this browser within 15 minutes. Choose <strong>Use the reviewer collection</strong>.</p></div></section>` });
      setCookie(res, REVIEWER, token, 900);
      return res;
    }
    problem = "That email or password didn't work.";
  }
  const csrf = cookie(request, CSRF) ?? randomToken();
  const res = page(url, {
    title: "Reviewer sign-in — Dasha.fm", private: true, status: problem ? 422 : 200,
    body: html`<section class="oauth-consent"><div class="oauth-consent-card"><h1>Reviewer sign-in</h1>${problem ? html`<p class="connect-problem" role="alert">${problem}</p>` : ""}
<form method="post" action="/reviewer_session"><input type="hidden" name="csrf" value="${csrf}">
<div class="field"><label for="email_address">Email</label><input type="email" id="email_address" name="email_address" autocomplete="username" required></div>
<div class="field"><label for="reviewer_password">Password</label><input type="password" id="reviewer_password" name="reviewer_password" autocomplete="current-password" required></div>
<button class="btn btn-primary">Sign in</button></form></div></section>`,
  });
  setCookie(res, CSRF, csrf, 3600);
  return res;
}
