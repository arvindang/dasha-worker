// The chart widget: an MCP Apps view (also read by ChatGPT) that shows a natal chart in the chat.
// It draws nothing itself. The chart tools put the SVG in their result's _meta, which goes to the
// view and not to the model, and the view shows it. No network, no storage.

export const WIDGET_URI = "ui://dasha-fm/natal-chart.html";
export const WIDGET_MIME = "text/html;profile=mcp-app";
/** The key the chart tools' results carry the picture under. */
export const PICTURE_KEY = "dasha.fm/chart";

/** _meta for the chart tools in tools/list. */
export const TOOL_META = { ui: { resourceUri: WIDGET_URI }, "openai/outputTemplate": WIDGET_URI };

const RESOURCE_META = {
  ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
  "openai/widgetDescription": "The natal chart as a North Indian diagram.",
  "openai/widgetPrefersBorder": false,
  "openai/widgetCSP": { connect_domains: [], resource_domains: [] },
};

export const WIDGET_RESOURCE = { uri: WIDGET_URI, name: "natal-chart", title: "Natal chart", description: "Shows a natal chart as a North Indian diagram.", mimeType: WIDGET_MIME, _meta: RESOURCE_META };

const HTML = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Natal chart</title>
<style>
:root{color-scheme:dark;--surface:#161625;--text:#e0dfe6;--muted:#8a89a0;--line:#2a2a40;--accent:#a78bfa;--gold:#e8c794}
[data-theme=light]{color-scheme:light;--surface:#f6f5fb;--text:#1e1e30;--muted:#5f5e75;--line:#dcd8ec;--accent:#7c5cbf;--gold:#9a6b1f;--chart-bg:#f6f5fb;--chart-line:#a78bfa;--chart-asc:#7c5cbf;--chart-text:#1e1e30;--chart-muted:#6b6a80;--chart-accent:#7c5cbf;--chart-highlight:#9a6b1f}
*{box-sizing:border-box;margin:0}
html,body{background:transparent}
body{font-family:Georgia,"Times New Roman",serif;color:var(--text);padding:4px 0}
figure{max-width:376px;margin:0 auto;background:var(--surface);border-radius:12px;padding:12px 12px 10px}
svg{display:block;width:100%;height:auto}
figcaption{display:flex;justify-content:space-between;gap:8px;align-items:baseline;margin-top:8px;padding:0 4px;font-size:14px}
small.mark{color:var(--muted);font:11px "SF Mono",Menlo,Consolas,monospace;letter-spacing:.04em;white-space:nowrap}
.compare{max-width:780px;margin:0 auto}
.bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 4px 10px}
.bar .mark{margin-left:auto}
button{font:13px Georgia,"Times New Roman",serif;color:var(--text);background:transparent;border:1px solid var(--line);border-radius:999px;padding:3px 12px;cursor:pointer}
button[aria-pressed=true]{background:var(--surface);border-color:var(--accent);color:var(--text)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.grid figure{max-width:none;padding:8px 8px 6px}
.grid figcaption{font-size:13px;margin-top:6px}
.overlay figure{max-width:440px}
.legend{display:flex;flex-wrap:wrap;gap:4px 14px}
.legend span::before{content:"";display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px;background:var(--text)}
.legend .b{font-style:italic;color:var(--gold)}
.legend .b::before{background:var(--gold)}
.chips{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin:0 0 10px}
[hidden]{display:none!important}
</style>
</head>
<body>
<main id="app"></main>
<script>
(() => {
  const KEY = ${JSON.stringify(PICTURE_KEY)};
  const root = document.documentElement, app = document.getElementById("app");
  const theme = (t) => { if (t === "light" || t === "dark") root.dataset.theme = t; };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const svgNode = (s) => {
    const d = typeof s === "string" && new DOMParser().parseFromString(s, "image/svg+xml").documentElement;
    return d && d.nodeName === "svg" ? document.importNode(d, true) : el("div");
  };
  const mark = () => el("small", "mark", "DASHA.FM");
  const card = (svg, caption, withMark) => {
    const f = el("figure"), c = el("figcaption");
    c.append(typeof caption === "string" ? el("span", "", caption) : caption);
    if (withMark) c.append(mark());
    f.append(svgNode(svg), c);
    return f;
  };
  const toggle = (buttons, on) => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === on)));

  // Two to eight charts: side by side, or the others' grahas overlaid on the first person's houses.
  const compare = (p) => {
    const wrap = el("div", "compare"), bar = el("div", "bar"), base = p.charts[0].name;
    const side = el("div", "grid");
    p.charts.forEach((c) => side.append(card(c.svg, c.name + " · " + c.caption)));
    const overlay = el("div", "overlay"), chips = el("div", "chips"), slot = el("div");
    const showOverlay = (o, chip) => {
      const legend = el("span", "legend");
      legend.append(el("span", "", base), el("span", "b", o.name));
      slot.replaceChildren(card(o.svg, legend));
      if (chip) toggle([...chips.children], chip);
      size();
    };
    p.overlays.forEach((o, i) => { const b = el("button", "", o.name); b.onclick = () => showOverlay(o, b); chips.append(b); if (i === 0) b.setAttribute("aria-pressed", "true"); });
    if (p.overlays.length > 1) overlay.append(chips);
    overlay.append(slot);
    showOverlay(p.overlays[0]);
    const modes = [["Side by side", side], ["Overlay on " + base, overlay]].map(([label, view]) => {
      const b = el("button", "", label);
      b.onclick = () => { side.hidden = view !== side; overlay.hidden = view !== overlay; toggle(modes, b); size(); };
      return b;
    });
    bar.append(...modes, mark());
    wrap.append(bar, side, overlay);
    app.replaceChildren(wrap);
    // Two people read best overlaid; more, side by side.
    modes[p.charts.length === 2 ? 1 : 0].onclick();
  };

  const show = (meta) => {
    const p = meta && meta[KEY];
    if (!p) return;
    if (typeof p.svg === "string") app.replaceChildren(card(p.svg, p.caption || "", true));
    else if (Array.isArray(p.charts) && Array.isArray(p.overlays) && p.charts.length && p.overlays.length) compare(p);
    else return;
    size();
  };

  // MCP Apps: JSON-RPC over postMessage with the host.
  let id = 0;
  const send = (m) => window.parent.postMessage({ jsonrpc: "2.0", ...m }, "*");
  const size = () => send({ method: "ui/notifications/size-changed", params: { height: Math.ceil(document.body.getBoundingClientRect().height) } });
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (m.id === 0 && m.result) {
      theme(m.result.hostContext && m.result.hostContext.theme);
      send({ method: "ui/notifications/initialized" });
      return;
    }
    if (m.method === "ui/notifications/tool-result") show(m.params && m.params._meta);
    else if (m.method === "ui/notifications/host-context-changed") theme(m.params && m.params.theme);
    else if (m.method && m.id !== undefined) send({ id: m.id, result: {} }); // ping, teardown
  });
  send({ id: id++, method: "ui/initialize", params: { protocolVersion: "2026-01-26", appInfo: { name: "dasha-fm-chart", version: "1.0.0" }, appCapabilities: {} } });
  new ResizeObserver(size).observe(document.body);

  // ChatGPT also hands the result over as window.openai.
  const fromOpenAI = () => { const o = window.openai; if (!o) return; theme(o.theme); show(o.toolResponseMetadata); };
  window.addEventListener("openai:set_globals", fromOpenAI);
  fromOpenAI();
})();
</script>
</body>
</html>
`;

export const WIDGET_HTML = HTML;
