import { hmac } from "./crypto";
import type { Env } from "./env";

export const ipOf = (request: Request) => request.headers.get("CF-Connecting-IP") ?? "unknown";

/** True when the caller should be turned away. */
export const limited = async (limit: RateLimit | undefined, key: string) => !!limit && !(await limit.limit({ key })).success;

/** Daily counter. The key is scrambled with a secret, so no address is stored. */
export async function overDailyLimit(env: Env, key: string, max: number): Promise<boolean> {
  const day = new Date(Date.now()).toISOString().slice(0, 10);
  const row = await env.DB.prepare("INSERT INTO daily_limits (key, day, count) VALUES (?, ?, 1) ON CONFLICT (key, day) DO UPDATE SET count = count + 1 RETURNING count")
    .bind(await hmac(env.SIGNING_KEY, `${day}:${key}`), day).first<{ count: number }>();
  return row!.count > max;
}

/** The body as text, or null once it passes the cap, whatever Content-Length says. */
export async function readBody(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("Content-Length") ?? 0) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader(), decoder = new TextDecoder();
  let size = 0, text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}
