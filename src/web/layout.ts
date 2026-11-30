import { escape, html, raw, type Html } from "./html";

/** AGPL section 13: everyone who uses the service can get its source. */
export const SOURCE = "https://github.com/arvindang/dasha-worker";

const DESCRIPTION = "Accurate Vedic astrology charts for ChatGPT and Claude. Connect Dasha.fm and your AI works from real Swiss Ephemeris calculations — ascendant, nakshatras, dashas and transits — instead of guessing.";

interface Page {
  title: string;
  description?: string;
  ogTitle?: string;
  body: Html;
  /** Pages that show or handle a private link: no analytics, caching, indexing or footer links out. */
  private?: boolean;
  script?: string;
  jsonLd?: string;
  status?: number;
}

const BASE = { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" };
const PRIVATE = {
  "Content-Security-Policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};
const PUBLIC = {
  "Content-Security-Policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' https://static.cloudflareinsights.com; img-src 'self'; connect-src 'self' https://cloudflareinsights.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "Cache-Control": "public, max-age=300",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

export function page(url: URL, p: Page, analyticsToken?: string): Response {
  const here = `${url.origin}${url.pathname}`, description = p.description ?? DESCRIPTION, ogTitle = p.ogTitle ?? "Dasha.fm — Vedic chart data for your AI", image = `${url.origin}/og-image.png`;
  const doc = html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${p.title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="application-name" content="Dasha.fm">
<meta name="theme-color" content="#0d0d1a">
${p.private ? raw('<meta name="robots" content="noindex, nofollow">') : html`<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Dasha.fm">
<meta property="og:locale" content="en_US">
<meta property="og:title" content="${ogTitle}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${here}">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Dasha.fm — Vedic chart data for your AI">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${here}">`}
${p.jsonLd ? raw(`<script type="application/ld+json">${p.jsonLd.replaceAll("<", "\\u003c")}</script>`) : ""}
<link rel="icon" type="image/png" href="/favicon.png" sizes="any">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/app.css">
<link rel="stylesheet" href="/collection.css">
<script type="module" src="/js/copy.js"></script>
${p.script ? raw(`<script type="module" src="${escape(p.script)}"></script>`) : ""}
${!p.private && analyticsToken ? raw(`<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${escape(JSON.stringify({ token: analyticsToken }))}'></script>`) : ""}
</head>
<body>
<main>${p.body}</main>
<footer class="site-footer">
<p class="site-footer-meta">© ${new Date().getUTCFullYear()} Dasha.fm</p>
<p class="site-footer-contact">
<a class="site-footer-link" href="/learn">Learn</a> &nbsp;·&nbsp; <a class="site-footer-link" href="/privacy">Privacy</a> &nbsp;·&nbsp; <a class="site-footer-link" href="/terms">Terms</a> &nbsp;·&nbsp; <a class="site-footer-link" href="/support">Support</a> &nbsp;·&nbsp; <a class="site-footer-link" href="${SOURCE}" rel="noopener">Source code</a>
</p>
</footer>
</body>
</html>`;
  return new Response(doc.value, { status: p.status ?? 200, headers: { ...BASE, ...(p.private ? PRIVATE : PUBLIC) } });
}

export const copyField = (id: string, label: string, value: string, button = "Copy link") => html`<div class="connector-url" data-copy>
<label for="${id}" class="connector-url-label">${label}</label>
<input type="text" readonly value="${value}" id="${id}" class="connector-url-input">
<button type="button" class="btn btn-secondary">${button}</button>
</div>`;
