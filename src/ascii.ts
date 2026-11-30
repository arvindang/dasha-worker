import type { Bodies } from "./ephemeris";
import { center } from "./ruby";

const ABBREVS: Record<string, string> = { Sun: "Su", Moon: "Mo", Mars: "Ma", Mercury: "Me", Jupiter: "Ju", Venus: "Ve", Saturn: "Sa", Rahu: "Ra", Ketu: "Ke" };

/** The North Indian chart as text. */
export function asciiChart(bodies: Bodies, label = "NATAL CHART"): string {
  const byHouse: string[][] = Array.from({ length: 13 }, () => []);
  for (const [name, b] of Object.entries(bodies)) if (b.house) byHouse[b.house].push(ABBREVS[name]);
  const cell = (house: number, row: number) => center(byHouse[house].slice(row * 3, row * 3 + 3).join(" "), 9);
  const num = (house: number) => center(String(house), 9);
  const full = (hs: number[]) => [0, 1].map((r) => `│${hs.map((h) => cell(h, r)).join("│")}│`).concat(`│${hs.map(num).join("│")}│`);
  const sides = (l: number, r: number) => {
    const row = (a: string, b: string) => `│${a}│${" ".repeat(19)}│${b}│`;
    return [row(cell(l, 0), cell(r, 0)), row(cell(l, 1), cell(r, 1)), row(num(l), num(r))];
  };
  return [
    "┌─────────┬─────────┬─────────┬─────────┐",
    ...full([12, 1, 2, 3]),
    "├─────────┼─────────┼─────────┼─────────┤",
    ...sides(11, 4),
    `├─────────┤${center(label, 19)}├─────────┤`,
    ...sides(10, 5),
    "├─────────┼─────────┼─────────┼─────────┤",
    ...full([9, 8, 7, 6]),
    "└─────────┴─────────┴─────────┴─────────┘",
    "",
  ].join("\n");
}
