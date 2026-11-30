import type { Env } from "./env";

export type Outcome = "ok" | "invalid" | "failed";

/**
 * One data point per tool call, for usage totals. Never the arguments, the
 * caller, the client or the country: the privacy page promises counts only.
 *
 *   blob1 tool · blob2 endpoint · blob3 outcome · double1 ms · index1 tool
 */
export async function track(env: Env, e: { tool: string; endpoint: "open" | "account"; outcome: Outcome; ms: number }): Promise<void> {
  try {
    env.EVENTS?.writeDataPoint({ blobs: [e.tool, e.endpoint, e.outcome], doubles: [e.ms], indexes: [e.tool] });
  } catch {}
}
