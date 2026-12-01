import { VedicChart } from "../vedic-chart";
import { localToUtc } from "../timezone";
import { html, raw, type Html } from "./html";
import learn from "./learn.json";
import { copyField, page, SOURCE } from "./layout";

const PLUGIN = "https://chatgpt.com/plugins/plugin_asdk_app_6abe7d92416c8191b403cadc58ef107d";
const UPDATED = "Updated 30 November 2026";

const ext = (href: string, label: string) => html`<a href="${href}" target="_blank" rel="noopener">${label}<span class="visually-hidden"> (opens in a new tab)</span></a>`;
const cta = html`<div class="welcome-cta welcome-cta--row"><a class="btn btn-primary" href="/connect">Connect your assistant</a></div>`;
const worksWith = html`<div class="works-with"><p class="works-with__label">Works with</p>
<ul class="works-with__list"><li><img src="/openai.svg" alt="" width="24" height="24"> ChatGPT</li><li><img src="/anthropic.svg" alt="" width="24" height="24"> Claude</li></ul>
<p class="works-with__note">${ext(PLUGIN, "See the Dasha.fm plugin in ChatGPT ↗")}</p></div>`;

let sample: { ascii: string; ascendant: string; moon: string } | undefined;
function sampleChart() {
  if (!sample) {
    const date = { year: 1990, month: 3, day: 14 }, time = { hour: 6, minute: 40, second: 0 }, timezone = "Asia/Kolkata";
    const chart = new VedicChart({ date, time, timezone, latitude: 18.5204, longitude: 73.8567, place: "Pune", placeLookedUp: true, timeApproximate: false, utc: localToUtc(timezone, 1990, 3, 14, 6, 40, 0) });
    sample = { ascii: chart.ascii(), ascendant: chart.ascendantSign, moon: chart.natal.Moon.nakshatra };
  }
  return sample;
}

const home = (keeps: boolean): Html => {
  const s = sampleChart();
  return html`<article class="welcome">
<section class="welcome-section welcome-hero">
<p class="welcome-wordmark"><a href="/">Dasha.fm</a></p>
<div class="asc-slot asc-slot--pulsar" aria-hidden="true"><span class="asc-pulsar">⊹</span></div>
<p class="welcome-eyebrow">Vedic chart data for your AI</p>
<h1 class="welcome-h1">Ask ChatGPT or Claude about your chart — with the real sky behind the answer.</h1>
<p class="welcome-lede">AI is good at interpreting a birth chart and bad at calculating one. Connect Dasha.fm and your assistant gets exact Vedic positions — ascendant, nakshatras, dashas, transits — from the Swiss Ephemeris instead of guessing. No more screenshotting chart sites.</p>
${cta}
<p class="welcome-signin">Free · no account, no email · about a minute</p>
${worksWith}
</section>
<section class="welcome-section welcome-why">
<h2 class="welcome-h2">Your AI can read a chart. It can't cast one.</h2>
<div class="welcome-prose">
<p>Ask a chatbot for your Vedic chart and it will answer confidently — and often wrongly. Planet positions come from memory, not an ephemeris. The ayanamsa gets skipped or misapplied. Historical timezones and daylight saving get fumbled, so the ascendant lands in the wrong sign. And dasha dates are simply invented.</p>
<p>Dasha.fm does the calculating. Your AI does the talking. Every answer starts from the same numbers a Jyotish program would give you.</p>
</div>
<figure class="welcome-diff"><figcaption class="welcome-diff__caption">Same person — born March 1</figcaption>
<div class="welcome-diff__row"><span class="welcome-diff__system">☉ Western <em>(tropical)</em></span><span class="welcome-diff__sign">♓ Pisces</span></div>
<div class="welcome-diff__row"><span class="welcome-diff__system">✦ Vedic <em>(sidereal)</em></span><span class="welcome-diff__sign">♒ Aquarius</span></div>
<p class="welcome-diff__note">~24° apart. Most AI answers quietly mix the two.</p></figure>
<p class="welcome-learn-more"><a href="/learn/vedic-astrology-for-beginners">Read our intro to Vedic astrology →</a></p>
</section>
<section class="welcome-section welcome-free">
<h2 class="welcome-h2">What your AI gets.</h2>
<section class="natal-chart-card natal-chart-card--solo" aria-label="Example natal chart for someone born 14 March 1990, 6:40 AM, in Pune">
<pre class="chart-ascii chart-animated">${s.ascii}</pre>
<p class="chart-caption">Example: born 14 March 1990, 6:40 AM, Pune · ${s.ascendant} ascendant · Moon in ${s.moon}</p></section>
<ul class="welcome-features welcome-features--three">
<li><h3>Natal chart</h3><p>Ascendant and the nine grahas with sign, degree, nakshatra, pada, whole-sign house and retrograde status.</p></li>
<li><h3>Dasha timeline</h3><p>Your Vimshottari mahadasha and antardasha with exact dates — and every period across your life.</p></li>
<li><h3>Transits</h3><p>Any date's sky, placed in your houses: what's crossing your natal planets, Vedic aspects, Sade Sati, tithi and moon phase.</p></li>
</ul>
<p class="welcome-transparency">Sidereal zodiac · Lahiri ayanamsa · whole-sign houses · mean nodes · Swiss Ephemeris. Every result says so, so your AI can too.</p>
</section>
<section class="welcome-section welcome-save" id="connect">
<h2 class="welcome-h2">Collect the charts that matter.</h2>
<div class="welcome-prose">
<p>Save your own chart, then your partner's, your parents', your friends'. Ask about any of them in any chat.</p>
<p>Your collection is kept by one private link instead of an account. Save the link, and paste it whenever you move to a new computer or assistant.</p></div>
${cta}
</section>
<section class="welcome-section welcome-anti">
<h2 class="welcome-h2">Then try asking.</h2>
<ul class="welcome-anti-list welcome-prompts">
<li>“I was born 14 March 1990 at 6:40am in Pune. What's my Vedic chart?”</li>
<li>“Which dasha am I in, and when does it change?”</li>
<li>“How do this week's transits hit my chart?”</li>
<li>“Am I in Sade Sati?”</li>
<li>“Save my sister's chart too.”</li>
<li>“Pull my partner Priya's chart from Dasha.fm and compare our Moon signs.”</li>
</ul></section>
<section class="welcome-section welcome-final">
<h2 class="welcome-h2">A few things we don't do.</h2>
<ul class="welcome-anti-list">
<li>We don't write readings. Your AI interprets; we just make sure it's working from the real sky.</li>
<li>We don't ask who you are. No account, email or password.</li>
<li>${keeps ? "With a collection, every chart your assistant casts is kept there for you. The open connector keeps nothing." : "We don't keep birth details unless you ask your assistant to save them."}</li>
<li>No tracking cookies, no ads. Delete your collection anytime.</li>
</ul>${cta}</section>
</article>`;
};

const connect = (origin: string, keeps: boolean): Html => html`<section class="birth-profile-edit">
<p class="welcome-wordmark"><a href="/">Dasha.fm</a></p>
<h1>Connect your assistant</h1>
<p>Dasha.fm opens a window where you start a collection or paste your private link. ${keeps ? "Then ask your assistant about your chart: every chart it casts is kept in your collection." : "Then ask your assistant to save your birth details."}</p>
<h2 class="connector-client">ChatGPT</h2>
<ol class="mcp-steps">
<li>Open the ${ext(PLUGIN, "Dasha.fm plugin in ChatGPT")} and click <strong>Connect</strong>.</li>
<li>Choose <strong>Start a collection</strong>, or paste your private link.</li>
<li>Start a new chat and ask about your chart. If ChatGPT doesn't use Dasha.fm, pick it from the tools menu first.</li>
</ol>
<h2 class="connector-client">Claude</h2>
<p class="connector-help">Dasha.fm isn't in Claude's connector directory yet, so add it as a custom connector.</p>
${copyField("connector-url-account", "Connector URL", `${origin}/mcp/me`, "Copy URL")}
<ol class="mcp-steps">
<li>Open ${ext("https://claude.ai/customize/connectors", "claude.ai/customize/connectors")}, click <strong>+</strong>, then <strong>Add custom connector</strong>.</li>
<li>Paste the URL above. Name it “Dasha.fm”. Leave the advanced settings blank.</li>
<li>Choose <strong>Start a collection</strong>, or paste your private link.</li>
</ol>
<details class="connector-alt"><summary>Advanced: use without saving anything</summary>
<p>Pass birth details in each chat. This connector needs no sign-in and stores nothing.</p>
${copyField("connector-url-open", "Connector URL", `${origin}/mcp`, "Copy URL")}
<p>In Claude, add it as a custom connector, as above. In ChatGPT, turn on <strong>Developer mode</strong> under <strong>Settings → Security and login</strong>, open ${ext("https://chatgpt.com/plugins", "ChatGPT Plugins")}, choose <strong>Add → Create MCP App</strong>, paste the URL as the <strong>Server URL</strong> and set <strong>Authentication</strong> to <strong>No authentication</strong>.</p>
</details></section>`;

const section = (title: string, body: Html) => html`<section class="welcome-section welcome-why"><h2 class="welcome-h2">${title}</h2><div class="welcome-prose">${body}</div></section>`;
const list = (...items: (Html | string)[]) => html`<ul class="welcome-anti-list">${items.map((i) => html`<li>${i}</li>`)}</ul>`;
const article = (eyebrow: string, h1: string, lede: string, ...sections: Html[]) => html`<article class="welcome"><section class="welcome-section welcome-hero"><p class="welcome-wordmark"><a href="/">Dasha.fm</a></p><p class="welcome-eyebrow">${eyebrow}</p><h1 class="welcome-h1">${h1}</h1><p class="welcome-lede">${lede}</p></section>${sections}</article>`;

const privacy = (keeps: boolean): Html => article(
  "Privacy", "What we collect and what we don't.",
  "Dasha.fm calculates Vedic astrology charts for the AI assistant you already use. We collect as little as that takes. No ads, no selling data, no tracking cookies.",
  section("The short version", html`<p class="welcome-fine-print">${UPDATED}</p>${list(
    html`<strong>Open connector:</strong> the birth details your AI sends are used to calculate the chart and then discarded. We don't store them, and we keep them out of our logs. (Place-name lookups are held in server memory for up to an hour so repeat questions are fast; they're never written to disk.)`,
    html`<strong>Your collection:</strong> we keep the birth details ${keeps ? "of every chart your assistant casts while connected to it" : "you ask your assistant to save"}, so it can pull those charts without you repeating yourself. We don't know who you are: there's no account, email or password.`,
    "We don't write readings and don't send your data to any AI company. The AI you connect receives the chart data it asks for, under that company's own policy.",
    "Open your private link to see everything we hold, change it, download it or delete it.")}`),
  section("What we collect", list(
    html`<strong>Birth details</strong>, ${keeps ? "for each chart cast in your collection" : "only if you save them"}: date, time (and whether it's approximate) and place, plus the latitude, longitude and timezone we resolve from it, and an optional name and relationship.`,
    keeps
      ? html`<strong>Other people's birth details</strong>, when your assistant casts their chart, kept only in your collection. Please cast someone's chart only if they're happy for you to, and remove it from your private link if they'd rather you didn't keep it.`
      : html`<strong>Other people's birth details</strong>, only if you save them, kept only in your collection. Please save someone's details only if they're happy for you to.`,
    html`<strong>A scrambled copy of your private link's secret</strong>, so we can check it. We can't read the link back or recover it for you.`,
    html`<strong>Connections:</strong> which assistant apps you've connected, when, and when each last used your collection. Disconnect any of them from your private link.`,
    html`<strong>Usage counts:</strong> how often each tool is called, how long it took and whether it worked. Not who called it, and not your birth details. Cloudflare Web Analytics counts page views without cookies, but not on private-link or connect pages.`)),
  section("Your private link", html`<p>The whole link, including the part after the #, opens your collection to anyone who has it. Keep it to yourself, and replace it if someone else may have seen it. If you give it to an assistant in a chat, it's part of that chat's history.</p>
<p>The part before the # shows nothing unless you turn sharing on. Then anyone with that shorter link can see each birth date, place and chart, without names or times. The place is the nearest city, never the text you or your assistant typed. That isn't anonymous: dates and places can identify people.</p>`),
  section("Cookies", html`<p>Connecting an assistant sets one short-lived cookie that protects that form. Nothing else: no sign-in, advertising or analytics cookies.</p>`),
  section("Who else sees your data", list(
    html`<strong>The AI assistant you connect</strong> (for example ChatGPT or Claude) receives the chart data its tools request. What happens to it there is covered by that provider's privacy policy.`,
    html`<strong>Photon (Komoot)</strong> receives place names to turn them into coordinates (and, while sharing is on, rounded coordinates to find the city), and <strong>Open-Meteo</strong> receives those coordinates to look up the timezone. Nothing that identifies you is attached.`,
    html`<strong>Cloudflare</strong> hosts Dasha.fm and its database, and counts page views. ${ext("https://www.cloudflare.com/privacypolicy/", "Cloudflare privacy policy")}.`)),
  html`<section class="welcome-section welcome-why"><h2 class="welcome-h2">Where it lives, how long it stays</h2><div class="welcome-prose">
<p>Everything lives in one Cloudflare database for as long as your collection exists. A chart you remove can be restored for 30 days and is then erased. Deleting everything erases your collection and disconnects your assistants immediately. The database keeps restore points for 30 days, after which deleted data is gone from those too.</p></div></section>`,
  section("If you had an account before", html`<p>Dasha.fm used to sign people in by email. When it moved, on 30 November 2026, each account's saved charts and connected assistants came across into a collection, but email addresses didn't, and we never used them again. Assistants that were connected stay connected to those charts. The old system and its backups, the last place the addresses existed, are deleted within two weeks of the move. A moved collection with no connected assistant is erased after six months.</p>`),
  section("Your rights", html`<p>Under GDPR, UK GDPR and CCPA you can access, correct and delete your data. Your private link shows everything we hold and lets you do all three. Because we don't know who anyone is, we can't look up a collection without its link. You can also complain to your local data protection authority.</p>`),
  section("Children", html`<p>Dasha.fm isn't intended for anyone under 16.</p>`),
  section("Changes and contact", html`<p>We'll update this page when something material changes. Dasha.fm is run by Arvin Dang. Write to <a href="mailto:support@dasha.fm">support@dasha.fm</a>.</p>`));

const terms = (): Html => article(
  "Terms of Use", "A few simple agreements.",
  "Dasha.fm calculates Vedic astrology charts for AI assistants. It's free and run by one person as a side project. These are the basic rules for using it, written to be read once.",
  section("What this is", html`<p class="welcome-fine-print">${UPDATED}</p><p>Dasha.fm calculates sidereal natal charts, Vimshottari dashas and planetary transits with the Swiss Ephemeris, and serves them to AI assistants through an MCP connector. We don't write interpretations. Anything your AI says about what a placement means is generated by that AI, not by us.</p>`),
  section("What this isn't", list(
    "Not medical, financial, legal, psychological, relationship or career advice. Vedic astrology is a contemplative tradition, and that's how we treat it.",
    "Not a guaranteed-uptime service. There's no SLA; we fix things when we notice.",
    "Not a guarantee that a chart is right for you. Results are only as accurate as the birth time and place you give, and they follow the conventions stated with every result.")),
  section("Your collection", list(
    "Your private link is the only key to your collection. Keep it safe: we can't recover it.",
    "You're responsible for who you give it to and the apps you connect. You can replace the link or disconnect any app.",
    "Save and share other people's birth details only if they're happy for you to.",
    "You need to be at least 16.")),
  section("Acceptable use", html`<p>Don't:</p>${list(
    "Use Dasha.fm to do anything illegal under your local laws.",
    "Try to open someone else's collection.",
    "Hammer, scrape or resell the connector, or rebrand it as your own service. Normal use through an AI assistant is exactly what it's for.")}`),
  section("Free, for now", html`<p>Dasha.fm is free. If we ever add a paid tier we'll say so in advance, and the basic chart calculations will stay free. We may discontinue features or the whole service with reasonable notice on this site.</p>`),
  section("Ending the relationship", html`<p>You can delete your collection at any time from your private link. Deletion is immediate and final. We can remove collections that violate these terms or threaten the integrity of the service.</p>`),
  section("Disclaimers", html`<p>The service is provided "as is" — meaning we don't promise it's bug-free, continuously available, or fit for any particular purpose. To the extent the law allows, we are not liable for indirect, incidental, or consequential damages arising from use of the service.</p><p>Nothing in these terms limits any rights you have under consumer protection law that cannot be waived by agreement.</p>`));

const support = (): Html => article(
  "Dasha.fm / Support", "We're here to help.", "Questions about your chart, your collection, or connecting your AI assistant? Send us a note.",
  section("Source code", html`<p>Dasha.fm is free software under the <a href="https://www.gnu.org/licenses/agpl-3.0.html" rel="noopener">GNU Affero General Public License v3</a>. ${ext(SOURCE, "Get the source code ↗")}, including the Swiss Ephemeris it's built on.</p>`),
  section("Contact Dasha support", html`<p><a href="mailto:support@dasha.fm?subject=Dasha.fm%20support">support@dasha.fm ↗</a></p><p>For a bug report, include your browser and device, which assistant you're using, the steps that led to the problem, and the error message. Please don't send your private link or private birth details, and remove personal information from screenshots.</p>`),
  section("Do I need an account?", html`<p>No. Your charts are kept in a collection that opens with one private link. The open connector doesn't save anything at all.</p>`),
  section("I lost my private link", html`<p>We can't recover it, because we don't know whose collection is whose. If an assistant is still connected, it can still use your charts. Otherwise, start a new collection.</p>`),
  section("How do I connect ChatGPT or Claude?", html`<p>Follow the steps on <a href="/connect">the connect page</a>. If a connection stops working, disconnect it in your assistant, connect again and paste your private link.</p>`),
  section("Why does my chart differ from another site?", html`<p>Dasha uses Swiss Ephemeris calculations with the sidereal Lahiri ayanamsa, whole-sign houses, and the mean lunar node. Check that both charts use the same conventions, birth date, local birth time, city, and timezone. An approximate birth time can change the ascendant and houses.</p><p>Dasha calculates chart data; your AI assistant interprets it. If a reading seems wrong, ask your assistant to fetch the chart again and state its assumptions.</p>`),
  section("How do I edit or delete my saved details?", html`<p>Open your private link to rename or remove charts, disconnect assistants, replace the link or delete everything. To correct a birth time or place, ask your assistant to update it.</p><p>Read our <a href="/privacy">privacy policy</a> and <a href="/terms">terms of use</a> for more information.</p>`));

const openCollection = (): Html => html`<section class="birth-profile-edit"><p class="welcome-wordmark"><a href="/">Dasha.fm</a></p><h1>Open your collection</h1>
<p>Your charts open with your private link. It looks like <code>dasha.fm/c/…#…</code>. Use the one you saved when you connected.</p>
<p>Had an account before? Your saved charts came across, and assistants you'd connected still reach them: ask yours to list your people.</p>
<p>No link yet? <a href="/connect">Connect your assistant</a> and start a collection. Your assistant can save and correct birth details for you.</p>
<p><a href="/support">More help</a></p></section>`;

const jsonLd = (origin: string) => JSON.stringify({
  "@context": "https://schema.org", "@type": "WebApplication", name: "Dasha.fm", url: `${origin}/`, applicationCategory: "LifestyleApplication", operatingSystem: "Any",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  description: "An MCP connector that gives ChatGPT and Claude accurate Vedic astrology calculations: sidereal natal charts, nakshatras, Vimshottari dashas and transits, computed with the Swiss Ephemeris.",
  sameAs: ["https://www.threads.com/@arvindang"],
});

const ARTICLES = learn as Record<string, { title: string; og: string; description: string; main: string; ld: string }>;

/** A public page for this path, or null. */
export function sitePage(url: URL, analyticsToken?: string, keeps = false): Response | null {
  const show = (p: Parameters<typeof page>[1]) => page(url, p, analyticsToken);
  switch (url.pathname) {
    case "/": return show({ title: "Dasha.fm — Vedic chart data for ChatGPT and Claude", body: home(keeps), jsonLd: jsonLd(url.origin) });
    case "/connect": case "/connect/chatgpt": case "/connect/claude": return show({ title: "Connect your assistant — Dasha.fm", body: connect(url.origin, keeps) });
    case "/privacy": return show({ title: "Privacy — Dasha.fm", ogTitle: "Privacy — Dasha.fm", description: "What Dasha.fm collects and what it doesn't.", body: privacy(keeps) });
    case "/terms": return show({ title: "Terms — Dasha.fm", ogTitle: "Terms — Dasha.fm", description: "What Dasha.fm is, what it isn't, and the simple rules of using it.", body: terms() });
    case "/support": return show({ title: "Support — Dasha.fm", ogTitle: "Support — Dasha.fm", description: "Help with Dasha.fm charts, collections, and connections to ChatGPT or Claude.", body: support() });
    case "/chart": case "/people": case "/settings": return show({ title: "Open your collection — Dasha.fm", body: openCollection() });
    case "/sitemap.xml": return sitemap(url.origin);
  }
  const slug = url.pathname === "/learn" ? "" : url.pathname.match(/^\/learn\/([a-z0-9-]+)$/)?.[1];
  const a = slug !== undefined && Object.hasOwn(ARTICLES, slug) ? ARTICLES[slug] : null;
  if (!a) return null;
  return show({ title: a.title, ogTitle: a.og, description: a.description, body: raw(a.main.replaceAll("https://dasha.fm", url.origin)), jsonLd: a.ld || undefined });
}

function sitemap(origin: string): Response {
  const urls = ["/", "/connect", ...Object.keys(ARTICLES).map((s) => (s ? `/learn/${s}` : "/learn")), "/support", "/privacy", "/terms"];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${origin}${u}</loc></url>`).join("\n")}\n</urlset>\n`, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
