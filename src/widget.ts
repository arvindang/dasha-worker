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
:root{color-scheme:dark;--surface:#161625;--text:#e0dfe6;--muted:#8a89a0}
[data-theme=light]{color-scheme:light;--surface:#f6f5fb;--text:#1e1e30;--muted:#5f5e75;--chart-bg:#f6f5fb;--chart-line:#a78bfa;--chart-asc:#7c5cbf;--chart-text:#1e1e30;--chart-muted:#6b6a80;--chart-accent:#7c5cbf;--chart-highlight:#9a6b1f}
*{box-sizing:border-box;margin:0}
html,body{background:transparent}
body{font-family:Georgia,"Times New Roman",serif;color:var(--text);padding:4px 0}
figure{max-width:376px;margin:0 auto;background:var(--surface);border-radius:12px;padding:12px 12px 10px}
figure:empty,figure[hidden]{display:none}
svg{display:block;width:100%;height:auto}
figcaption{display:flex;justify-content:space-between;gap:8px;align-items:baseline;margin-top:8px;padding:0 4px;font-size:14px}
figcaption small{color:var(--muted);font:11px "SF Mono",Menlo,Consolas,monospace;letter-spacing:.04em;white-space:nowrap}
</style>
</head>
<body>
<figure id="chart" hidden><div id="svg"></div><figcaption><span id="caption"></span><small>DASHA.FM</small></figcaption></figure>
<script>
(() => {
  const KEY = ${JSON.stringify(PICTURE_KEY)};
  const root = document.documentElement, figure = document.getElementById("chart");
  const theme = (t) => { if (t === "light" || t === "dark") root.dataset.theme = t; };
  const show = (meta) => {
    const p = meta && meta[KEY];
    if (!p || typeof p.svg !== "string") return;
    const doc = new DOMParser().parseFromString(p.svg, "image/svg+xml");
    const svg = doc.documentElement;
    if (svg.nodeName !== "svg") return;
    document.getElementById("svg").replaceChildren(document.importNode(svg, true));
    document.getElementById("caption").textContent = p.caption || "";
    figure.hidden = false;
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
