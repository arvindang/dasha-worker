const BASE32 = "abcdefghijkmnpqrstuvwxyz23456789"; // 32 symbols; no l, o, 0, 1

/** Random characters, 5 bits each. */
export function randomId(length: number): string {
  let s = "";
  for (const b of crypto.getRandomValues(new Uint8Array(length))) s += BASE32[b & 31];
  return s;
}

/** Characters as above from a keyed hash: the same message always gives the same ones. */
export async function derivedId(key: string | undefined, message: string, length: number): Promise<string> {
  let bytes = "";
  for (let i = 0; bytes.length < length * 2; i++) bytes += await hmac(key, `${message}:${i}`);
  let s = "";
  for (let i = 0; i < length; i++) s += BASE32[parseInt(bytes.slice(i * 2, i * 2 + 2), 16) & 31];
  return s;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export const base64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** 256 random bits for codes and tokens. */
export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer);

const digest = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
export const sha256 = async (s: string) => hex(await digest(s));
export const s256 = async (s: string) => base64url(await digest(s));

/** Compares without leaking where two equal-length strings first differ. */
export function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const now = () => Math.floor(Date.now() / 1000);

/** Keyed hash. Throws without a key, so nothing falls back to an unsigned value. */
export async function hmac(key: string | undefined, message: string): Promise<string> {
  if (!key || key.length < 16) throw new Error("SIGNING_KEY is not set");
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message)));
}
