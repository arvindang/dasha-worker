/** HTML that is safe to insert as is. */
export class Html {
  constructor(readonly value: string) {}
  toString() {
    return this.value;
  }
}
export const raw = (s: string) => new Html(s);

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escape = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);

type Value = Html | string | number | null | undefined | false | Value[];
const render = (v: Value): string => (v instanceof Html ? v.value : Array.isArray(v) ? v.map(render).join("") : v === false ? "" : escape(v));

/** Tagged template: every interpolated value is escaped unless it is Html. */
export const html = (strings: TemplateStringsArray, ...values: Value[]) =>
  new Html(strings.reduce((out, s, i) => out + s + (i < values.length ? render(values[i]) : ""), ""));
