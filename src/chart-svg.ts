import type { Bodies } from "./ephemeris";
import { SIGNS } from "./ephemeris";

const ABBREVS: Record<string, string> = { Sun: "Su", Moon: "Mo", Mars: "Ma", Mercury: "Me", Jupiter: "Ju", Venus: "Ve", Saturn: "Sa", Rahu: "Ra", Ketu: "Ke" };
const ORDER = Object.keys(ABBREVS);

const S = 360, H = S / 2, Q = S / 4;
type Pt = [number, number];

// North Indian layout: houses fixed, 1 at the top centre, then counter-clockwise.
const HOUSES: Pt[][] = [
  [[H, 0], [H + Q, Q], [H, H], [H - Q, Q]], // 1
  [[0, 0], [H, 0], [H - Q, Q]],
  [[0, 0], [H - Q, Q], [0, H]],
  [[0, H], [H - Q, Q], [H, H], [H - Q, H + Q]], // 4
  [[0, H], [H - Q, H + Q], [0, S]],
  [[0, S], [H - Q, H + Q], [H, S]],
  [[H, S], [H - Q, H + Q], [H, H], [H + Q, H + Q]], // 7
  [[H, S], [H + Q, H + Q], [S, S]],
  [[S, S], [H + Q, H + Q], [S, H]],
  [[S, H], [H + Q, H + Q], [H, H], [H + Q, Q]], // 10
  [[S, H], [H + Q, Q], [S, 0]],
  [[S, 0], [H + Q, Q], [H, 0]],
];

const centroid = (p: Pt[]): Pt => [p.reduce((s, v) => s + v[0], 0) / p.length, p.reduce((s, v) => s + v[1], 0) / p.length];
/** The corner nearest the chart's centre, where the sign number sits. */
const inner = (p: Pt[]): Pt => p.reduce((a, b) => (Math.hypot(b[0] - H, b[1] - H) < Math.hypot(a[0] - H, a[1] - H) ? b : a));
const r = (n: number) => Math.round(n * 10) / 10;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]};`);

// Site palette (public/app.css). Variables let a page restyle it; the fallbacks keep it right anywhere.
const STYLE = `.dc-bg{fill:var(--chart-bg,#161625)}.dc-asc{fill:var(--chart-asc,#a78bfa);fill-opacity:.12}.dc-ln{fill:none;stroke:var(--chart-line,#7c5cbf);stroke-width:1.25;stroke-linejoin:round}.dc-num{fill:var(--chart-muted,#8a89a0);font:12px "SF Mono",Menlo,Consolas,monospace}.dc-p{fill:var(--chart-text,#e0dfe6);font:15px Georgia,"Times New Roman",serif}.dc-sm{font-size:12.5px}.dc-sm .dc-deg,.dc-sm .dc-r{font-size:10px}.dc-deg{fill:var(--chart-muted,#8a89a0);font-size:11px}.dc-r{fill:var(--chart-accent,#a78bfa);font-size:11px}.dc-as{fill:var(--chart-highlight,#e8c794)}.dc-o .dc-as{fill:var(--chart-accent,#a78bfa)}.dc-b,.dc-b .dc-as{fill:var(--chart-highlight,#e8c794);font-style:italic}.dc-b .dc-deg{fill:var(--chart-highlight,#e8c794);fill-opacity:.7}`;

/** Rows of labels, each row centred. With shortFirst, a short row comes first instead of last. */
function grid(n: number, cols: number, colW: number, x: number, ys: (row: number) => number, shortFirst = false): Pt[] {
  const rows = Math.ceil(n / cols), short = n - (rows - 1) * cols;
  return Array.from({ length: n }, (_, k) => {
    const j = shortFirst ? k - short + cols : k;
    const row = shortFirst && k < short ? 0 : Math.floor(j / cols);
    const start = row === 0 && shortFirst ? 0 : shortFirst ? short + (row - 1) * cols : row * cols;
    const inRow = row === (shortFirst ? 0 : rows - 1) ? short : cols;
    return [x + (k - start - (inRow - 1) / 2) * colW, ys(row)];
  });
}

/** Where each label in a house goes. Crowded houses (a stellium can put 8 bodies in one) spread out to fit. */
function place(labels: string[], poly: Pt[], cx: number, cy: number): Pt[] {
  const n = labels.length;
  if (poly.length === 4) {
    // Diamonds: one column, or two once crowded, centred a little above the middle.
    const cols = n > 4 ? 2 : 1, lineH = n > 4 ? 15 : 18, rows = Math.ceil(n / cols);
    return grid(n, cols, 64, cx, (row) => cy - 6 - ((rows - 1) * lineH) / 2 + row * lineH);
  }
  if (cx === Q || cx === H + Q) {
    // Top and bottom triangles are widest at the chart's edge: crowded rows start there.
    if (n <= 3) return grid(n, 1, 0, cx, (row) => cy - ((n - 1) * 15) / 2 + row * 15);
    // Read top to bottom either way: at the bottom, the short row goes innermost, on top.
    const cols = n <= 4 ? 2 : 3, rows = Math.ceil(n / cols), colW = cols === 2 ? 58 : 50;
    return cy < H
      ? grid(n, cols, colW, cx, (row) => 14 + row * 15)
      : grid(n, cols, colW, cx, (row) => S - 14 - (rows - 1 - row) * 15, true);
  }
  // Side triangles are tall and narrow: always one column, tighter when crowded.
  const lineH = n > 6 ? 13 : n > 4 ? 14 : 16, x = cx + (cx < H ? -3 : 3) * (n > 4 ? 1 : 0);
  return grid(n, 1, 0, x, (row) => cy - ((n - 1) * lineH) / 2 + row * lineH);
}

const label = (name: string, deg: number, retrograde?: boolean) =>
  `<tspan${name === "Asc" ? ' class="dc-as"' : ""}>${name}</tspan>${retrograde ? `<tspan class="dc-r" dx="1">℞</tspan>` : ""}<tspan class="dc-deg" dx="2">${Math.floor(deg)}°</tspan>`;

/** Labels for one chart's ascendant and grahas, by house of the host chart (counted from its first sign). */
function labels(bodies: Bodies, first: number, cls: string, byHouse: { html: string; cls: string }[][]) {
  const houseOf = (sign: string) => ((SIGNS.indexOf(sign) - first + 12) % 12);
  byHouse[houseOf(bodies.Ascendant.sign)].push({ html: label("Asc", bodies.Ascendant.degree), cls });
  for (const name of ORDER) if (bodies[name]) byHouse[houseOf(bodies[name].sign)].push({ html: label(ABBREVS[name], bodies[name].degree, bodies[name].retrograde), cls });
}

/**
 * The North Indian chart as a self-contained SVG: houses fixed with the ascendant at the top,
 * each house showing its sign number and the planets in it with their degree in sign.
 * With overlay, a second chart's ascendant and grahas are placed in this chart's houses by sign,
 * in gold italics.
 */
export function chartSvg(bodies: Bodies, title = "North Indian birth chart", overlay?: Bodies): string {
  const asc = bodies.Ascendant;
  const first = SIGNS.indexOf(asc.sign);
  const byHouse: { html: string; cls: string }[][] = Array.from({ length: 12 }, () => []);
  labels(bodies, first, "", byHouse);
  if (overlay) labels(overlay, first, " dc-b", byHouse);

  const houses = HOUSES.map((poly, i) => {
    const [cx, cy] = centroid(poly), [ix, iy] = inner(poly);
    const sign = ((first + i) % 12) + 1;
    const here = byHouse[i];
    const text = place(here.map((l) => l.html), poly, cx, cy).map(([x, y], n) => `<text class="dc-p${here.length > 4 ? " dc-sm" : ""}${here[n].cls}" x="${r(x)}" y="${r(y)}" text-anchor="middle" dominant-baseline="central">${here[n].html}</text>`).join("");
    const nx = cx + (ix - cx) * 0.72, ny = cy + (iy - cy) * 0.72;
    return `<g data-house="${i + 1}" data-sign="${sign}"><text class="dc-num" x="${r(nx)}" y="${r(ny)}" text-anchor="middle" dominant-baseline="central">${sign}</text>${text}</g>`;
  }).join("");

  const pad = 8, size = S + pad * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg"${overlay ? ' class="dc-o"' : ""} viewBox="${-pad} ${-pad} ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(title)}: ${esc(asc.sign)} ascendant"><title>${esc(title)}</title><style>${STYLE}</style>`
    + `<rect class="dc-bg" x="${-pad}" y="${-pad}" width="${size}" height="${size}" rx="8"/>`
    + `<polygon class="dc-asc" points="${HOUSES[0].map((p) => p.join(",")).join(" ")}"/>`
    + `<path class="dc-ln" d="M0 0H${S}V${S}H0Z M0 0L${S} ${S} M${S} 0L0 ${S} M${H} 0L${S} ${H}L${H} ${S}L0 ${H}Z"/>`
    + houses + `</svg>`;
}
