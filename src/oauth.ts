import { now, randomToken, s256, same, sha256 } from "./crypto";
import type { Env } from "./env";
import { ipOf, limited, overDailyLimit, readBody } from "./limits";

// Our own OAuth 2.1 server, matching the Doorkeeper one it replaces so existing
// ChatGPT and Claude connections keep working: authorization code with S256
// PKCE, public clients, RFC 7591 registration, rotating refresh tokens.

const SCOPE = "mcp", CODE_TTL = 600, ACCESS_TTL = 3600, MAX_FORM = 32_768, MAX_UNUSED_RETRIES = 5;

export const accountResource = (origin: string) => `${origin}/mcp/me`;

export const protectedResourceMetadata = (origin: string) => ({
  resource: accountResource(origin),
  resource_name: "Dasha.fm",
  authorization_servers: [origin],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ["header"],
  resource_documentation: `${origin}/`,
});

export const authorizationServerMetadata = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  revocation_endpoint: `${origin}/oauth/revoke`,
  registration_endpoint: `${origin}/oauth/register`,
  scopes_supported: [SCOPE],
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

const MESSAGES = {
  invalid_client: "Client authentication failed due to unknown client, no client authentication included, or unsupported authentication method.",
  invalid_grant: "The provided authorization grant is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.",
  invalid_scope: "The requested scope is invalid, unknown, or malformed.",
  unsupported_grant_type: "The authorization grant type is not supported by the authorization server.",
};

function tokenError(error: keyof typeof MESSAGES | "invalid_request", description: string = (MESSAGES as Record<string, string>)[error]): Response {
  return json({ error, error_description: description }, error === "invalid_client" ? 401 : 400, {
    "WWW-Authenticate": `Bearer realm="dasha.fm", error="${error}", error_description="${description}"`,
  });
}
const missing = (param: string) => tokenError("invalid_request", `Missing required parameter: ${param}.`);

export interface Client { id: number; client_id: string; name: string; redirect_uris: string }

export const findClient = (db: D1Database, clientId: string | null | undefined) =>
  clientId ? db.prepare("SELECT * FROM oauth_clients WHERE client_id = ?").bind(clientId).first<Client>() : Promise.resolve(null);

// ---- Registration (RFC 7591) ----

function redirectUriProblem(uri: unknown): "uri" | "fragment" | null {
  if (typeof uri !== "string" || uri.length > 2000 || /\s/.test(uri)) return "uri";
  let u: URL;
  try { u = new URL(uri); } catch { return "uri"; }
  const loopback = u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname);
  if (!(u.protocol === "https:" || loopback) || !u.hostname || u.username || u.password) return "uri";
  return uri.includes("#") ? "fragment" : null;
}

export async function register(request: Request, env: Env): Promise<Response> {
  const ip = ipOf(request);
  if (await limited(env.REGISTER_LIMIT, ip)) return json({ error: "too_many_requests" }, 429);

  const text = await readBody(request, MAX_FORM);
  let body: any;
  try { body = JSON.parse(text ?? ""); } catch { body = null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_client_metadata", error_description: "Request body must be valid JSON" }, 400);

  const uris: unknown[] = Array.isArray(body.redirect_uris) ? body.redirect_uris : body.redirect_uris == null ? [] : [body.redirect_uris];
  const problems = uris.map(redirectUriProblem);
  if (!uris.length || uris.length > 20 || problems.includes("uri")) {
    return json({ error: "invalid_redirect_uri", error_description: "redirect_uris must be a non-empty array of https or http://localhost URIs" }, 400);
  }
  if (problems.includes("fragment")) return json({ error: "invalid_client_metadata", error_description: "Redirect URI cannot contain a fragment." }, 400);
  if (await overDailyLimit(env, `register:${ip}`, 500)) return json({ error: "too_many_requests" }, 429);

  const name = (typeof body.client_name === "string" ? body.client_name : "").replace(/\p{C}+/gu, " ").trim().slice(0, 120) || "MCP Client";
  const clientId = randomToken(), createdAt = now();
  await env.DB.prepare("INSERT INTO oauth_clients (client_id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)").bind(clientId, name, JSON.stringify(uris), createdAt).run();
  return json({
    client_id: clientId,
    client_id_issued_at: createdAt,
    client_name: name,
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: SCOPE,
    application_type: typeof body.application_type === "string" ? body.application_type.slice(0, 40) : "web",
  }, 201);
}

// ---- Authorization requests ----

export interface AuthRequest { client: Client; redirectUri: string; state: string | null; challenge: string; resource: string | null }

/** 127.0.0.1 redirects may use any port (RFC 8252 §7.3). Everything else matches exactly. */
function redirectMatches(requested: string, registered: string): boolean {
  if (requested === registered) return true;
  try {
    const a = new URL(requested), b = new URL(registered);
    if (a.protocol !== "http:" || a.hostname !== "127.0.0.1" || b.hostname !== "127.0.0.1") return false;
    a.port = b.port = "";
    return a.href === b.href;
  } catch {
    return false;
  }
}

const sameResource = (resource: string | null, origin: string) => !resource || resource.replace(/\/$/, "") === accountResource(origin);

/** Errors are shown to the person, never redirected, as before. */
export async function readAuthRequest(params: URLSearchParams, env: Env, origin: string): Promise<AuthRequest | { error: string }> {
  for (const k of new Set(params.keys())) if (params.getAll(k).length > 1) return { error: "This connection request repeats a setting." };
  const client = await findClient(env.DB, params.get("client_id"));
  if (!client) return { error: "Dasha.fm doesn't recognize this app. Remove Dasha.fm from your assistant and add it again." };
  const redirectUri = params.get("redirect_uri") ?? "";
  if (!(JSON.parse(client.redirect_uris) as string[]).some((u) => redirectMatches(redirectUri, u))) return { error: "This app asked to send you somewhere it isn't registered for." };
  if (params.get("response_type") !== "code") return { error: "This app asked for a kind of access Dasha.fm doesn't offer." };
  const scope = params.get("scope")?.trim();
  if (scope && scope.split(/\s+/).some((s) => s !== SCOPE)) return { error: "This app asked for access Dasha.fm doesn't offer." };
  const challenge = params.get("code_challenge") ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge) || params.get("code_challenge_method") !== "S256") return { error: "This app's request isn't protected with PKCE (S256), so Dasha.fm can't accept it." };
  const resource = params.get("resource") || null;
  if (!sameResource(resource, origin)) return { error: "This app asked for access to a different address." };
  return { client, redirectUri, state: params.get("state"), challenge, resource };
}

export function redirectBack(auth: AuthRequest, params: Record<string, string>): Response {
  const url = new URL(auth.redirectUri);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (auth.state) url.searchParams.set("state", auth.state);
  return new Response(null, { status: 302, headers: { Location: url.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

export async function issueCode(db: D1Database, auth: AuthRequest, collectionId: number): Promise<Response> {
  const code = randomToken();
  await db.prepare("INSERT INTO oauth_codes (code_hash, client, collection_id, redirect_uri, code_challenge, scope, resource, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(await sha256(code), auth.client.id, collectionId, auth.redirectUri, auth.challenge, SCOPE, auth.resource, now() + CODE_TTL).run();
  return redirectBack(auth, { code });
}

// ---- Tokens ----

async function newTokens(scope: string, resource: string | null) {
  const access = randomToken(), refresh = randomToken(), created = now();
  return {
    values: [await sha256(access), await sha256(refresh), scope, resource, created + ACCESS_TTL, created] as const,
    body: { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL, refresh_token: refresh, scope, created_at: created },
  };
}

export async function token(request: Request, env: Env): Promise<Response> {
  const p = await form(request);
  if (!p) return tokenError("invalid_request", "The request is too large.");
  // Hosted assistants share addresses, so limit by what is being redeemed.
  if (await limited(env.TOKEN_LIMIT, await sha256(p.get("refresh_token") ?? p.get("code") ?? ipOf(request)))) return json({ error: "slow_down" }, 429);
  const grantType = p.get("grant_type");
  if (!grantType) return missing("grant_type");
  const client = await findClient(env.DB, clientIdOf(request, p));
  if (grantType === "authorization_code") return redeemCode(p, client, env.DB);
  if (grantType === "refresh_token") return refresh(p, client, env.DB);
  return tokenError("unsupported_grant_type");
}

async function redeemCode(p: URLSearchParams, client: Client | null, db: D1Database): Promise<Response> {
  const code = p.get("code"), verifier = p.get("code_verifier"), redirectUri = p.get("redirect_uri");
  if (!code) return missing("code");
  if (!client) return tokenError("invalid_client");
  if (!verifier) return missing("code_verifier");
  if (!redirectUri) return missing("redirect_uri");

  const hash = await sha256(code);
  const row = await db.prepare("SELECT * FROM oauth_codes WHERE code_hash = ?").bind(hash)
    .first<{ client: number; collection_id: number; redirect_uri: string; code_challenge: string; scope: string; resource: string | null; expires_at: number; used_at: number | null }>();
  const ok = row && row.client === client.id && !row.used_at && row.expires_at > now() && row.redirect_uri === redirectUri && same(await s256(verifier), row.code_challenge);
  if (!ok) return tokenError("invalid_grant");

  // One winner if the code is redeemed twice at once.
  const won = await db.prepare("UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL RETURNING 1").bind(now(), hash).first();
  if (!won) return tokenError("invalid_grant");

  const t = await newTokens(row.scope, row.resource);
  await db.batch([
    db.prepare("INSERT INTO oauth_grants (client, collection_id, created_at, last_used_at) VALUES (?, ?, ?, ?)").bind(client.id, row.collection_id, now(), now()),
    db.prepare("INSERT INTO oauth_tokens (grant_id, access_hash, refresh_hash, scope, resource, expires_at, created_at) VALUES (last_insert_rowid(), ?, ?, ?, ?, ?, ?)").bind(...t.values),
    db.prepare("UPDATE oauth_clients SET connected_at = ? WHERE id = ? AND connected_at IS NULL").bind(now(), client.id),
  ]);
  return json(t.body);
}

/**
 * The old refresh token stays valid until the new access token is first used
 * (see authenticate), so a client that never got this reply can retry.
 */
async function refresh(p: URLSearchParams, client: Client | null, db: D1Database): Promise<Response> {
  const given = p.get("refresh_token");
  if (!given) return missing("refresh_token");
  const hash = await sha256(given);
  const row = await db.prepare(
    `SELECT t.grant_id, t.scope, t.resource, t.revoked_at, g.client, g.revoked_at AS grant_revoked, c.deleted_at
     FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id JOIN collections c ON c.id = g.collection_id WHERE t.refresh_hash = ?`,
  ).bind(hash).first<{ grant_id: number; scope: string; resource: string | null; revoked_at: number | null; client: number; grant_revoked: number | null; deleted_at: number | null }>();
  if (!row || row.revoked_at || row.grant_revoked || row.deleted_at) return tokenError("invalid_grant");
  if (clientGiven(p) && !client) return tokenError("invalid_client");
  if (!client || row.client !== client.id) return tokenError("invalid_grant");
  const scope = p.get("scope")?.trim();
  if (scope && scope.split(/\s+/).some((s) => !row.scope.split(" ").includes(s))) return tokenError("invalid_scope");

  const t = await newTokens(row.scope, row.resource);
  await db.batch([
    db.prepare("INSERT INTO oauth_tokens (grant_id, access_hash, refresh_hash, scope, resource, expires_at, created_at, previous_refresh_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(row.grant_id, ...t.values, hash),
    // Retries that were never used pile up otherwise. Keep the newest few.
    db.prepare("DELETE FROM oauth_tokens WHERE previous_refresh_hash = ?1 AND id NOT IN (SELECT id FROM oauth_tokens WHERE previous_refresh_hash = ?1 ORDER BY id DESC LIMIT ?2)").bind(hash, MAX_UNUSED_RETRIES),
  ]);
  return json(t.body);
}

export async function revoke(request: Request, env: Env): Promise<Response> {
  const p = await form(request);
  if (!p) return json({ error: "invalid_request" }, 400);
  const client = await findClient(env.DB, clientIdOf(request, p));
  if (!client) return json({ error: "unauthorized_client", error_description: "You are not authorized to revoke this token" }, 403);
  const given = p.get("token");
  if (given) {
    const hash = await sha256(given), t = now();
    const row = await env.DB.prepare(
      "SELECT t.id, t.grant_id, t.refresh_hash FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE (t.access_hash = ?1 OR t.refresh_hash = ?1) AND g.client = ?2",
    ).bind(hash, client.id).first<{ id: number; grant_id: number; refresh_hash: string | null }>();
    if (row) {
      await env.DB.batch([
        // The token, and the ones it was going to replace.
        env.DB.prepare("UPDATE oauth_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(t, row.id),
        ...(row.refresh_hash ? [revokeChain(env.DB, row.grant_id, row.refresh_hash)] : []),
        // Nothing left to use: the connection is over.
        env.DB.prepare("UPDATE oauth_grants SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM oauth_tokens WHERE grant_id = ?2 AND revoked_at IS NULL)").bind(t, row.grant_id),
      ]);
    }
  }
  return json({});
}

/** Revokes a token and every earlier one still waiting to be replaced by it. */
const revokeChain = (db: D1Database, grantId: number, refreshHash: string) =>
  db.prepare(
    `WITH RECURSIVE chain(h) AS (SELECT ?1 UNION SELECT t.previous_refresh_hash FROM oauth_tokens t JOIN chain ON t.refresh_hash = chain.h WHERE t.previous_refresh_hash IS NOT NULL)
     UPDATE oauth_tokens SET revoked_at = ?2 WHERE grant_id = ?3 AND revoked_at IS NULL AND refresh_hash IN (SELECT h FROM chain)`,
  ).bind(refreshHash, now(), grantId);

export interface Session { collectionId: number; grantId: number }

/** The collection a bearer token opens, or null. */
export async function authenticate(request: Request, env: Env, origin: string): Promise<Session | { problem: string }> {
  const bearer = request.headers.get("Authorization")?.match(/^Bearer +([^\s]+)$/i)?.[1];
  const row = bearer && await env.DB.prepare(
    `SELECT t.id, t.previous_refresh_hash, t.resource, t.expires_at, t.revoked_at, g.id AS grant_id, g.collection_id, g.revoked_at AS grant_revoked, c.deleted_at
     FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id JOIN collections c ON c.id = g.collection_id WHERE t.access_hash = ?`,
  ).bind(await sha256(bearer)).first<{ id: number; previous_refresh_hash: string | null; resource: string | null; expires_at: number; revoked_at: number | null; grant_id: number; collection_id: number; grant_revoked: number | null; deleted_at: number | null }>();
  if (!row || row.revoked_at || row.grant_revoked || row.deleted_at || row.expires_at <= now()) return { problem: "Access token is missing or invalid" };
  // A blank resource came from a client that skipped RFC 8707 (some ChatGPT flows).
  if (!sameResource(row.resource, origin)) return { problem: "Token audience does not match this resource" };
  if (row.previous_refresh_hash) {
    await env.DB.batch([
      revokeChain(env.DB, row.grant_id, row.previous_refresh_hash),
      env.DB.prepare("UPDATE oauth_tokens SET previous_refresh_hash = NULL WHERE id = ?").bind(row.id),
    ]);
  }
  return { collectionId: row.collection_id, grantId: row.grant_id };
}

/**
 * No token: just where to sign in (RFC 6750 section 3.1), which clients read as "authorize".
 * A token we refuse: invalid_token, which they read as "try refreshing or authorize again".
 */
export const unauthorized = (origin: string, description: string, tokenGiven = true) =>
  json({ error: "invalid_token", error_description: description }, 401, {
    "WWW-Authenticate": tokenGiven
      ? `Bearer realm="dasha.fm", error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp/me"`
      : `Bearer realm="dasha.fm", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp/me", scope="${SCOPE}"`,
  });

async function form(request: Request): Promise<URLSearchParams | null> {
  const text = await readBody(request, MAX_FORM);
  if (text === null) return null;
  if ((request.headers.get("Content-Type") ?? "").includes("application/json")) {
    try { return new URLSearchParams(Object.entries(JSON.parse(text)).map(([k, v]) => [k, String(v)])); } catch { return new URLSearchParams(); }
  }
  return new URLSearchParams(text);
}

const clientGiven = (p: URLSearchParams) => !!p.get("client_id");

function clientIdOf(request: Request, p: URLSearchParams): string | null {
  const basic = request.headers.get("Authorization")?.match(/^Basic +(.+)$/i)?.[1];
  if (basic) try { return decodeURIComponent(atob(basic).split(":")[0]); } catch { return null; }
  return p.get("client_id");
}

// ---- Housekeeping, daily ----

export async function cleanUp(db: D1Database, keepDeleted: number): Promise<void> {
  const t = now(), day = 86400;
  await db.batch([
    db.prepare("DELETE FROM oauth_codes WHERE expires_at < ?").bind(t - day),
    db.prepare("DELETE FROM oauth_tokens WHERE revoked_at < ?").bind(t - 30 * day),
    db.prepare("DELETE FROM oauth_grants WHERE revoked_at < ?").bind(t - 30 * day),
    db.prepare("DELETE FROM one_time_links WHERE expires_at < ?").bind(t - day),
    db.prepare("DELETE FROM daily_limits WHERE day < ?").bind(new Date((t - 2 * day) * 1000).toISOString().slice(0, 10)),
    db.prepare("DELETE FROM charts WHERE deleted_at < ?").bind(t - keepDeleted),
    db.prepare("INSERT OR IGNORE INTO retired_views (view_id, retired_at) SELECT view_id, ? FROM collections WHERE deleted_at < ?").bind(t, t - keepDeleted),
    db.prepare("DELETE FROM collections WHERE deleted_at < ?").bind(t - keepDeleted),
    // Registered but never once connected. Clients that ever connected are kept,
    // because an assistant may come back with the same id.
    db.prepare("DELETE FROM oauth_clients WHERE connected_at IS NULL AND created_at < ? AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client = oauth_clients.id) AND NOT EXISTS (SELECT 1 FROM oauth_codes x WHERE x.client = oauth_clients.id)").bind(t - 90 * day),
    // Moved from the Rails app, never claimed and nothing connected: nobody can open it.
    db.prepare("DELETE FROM collections WHERE moved_at < ? AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.collection_id = collections.id AND g.revoked_at IS NULL)").bind(t - 180 * day),
    // Started, never used, and nothing connected for half a year.
    db.prepare("DELETE FROM collections WHERE created_at < ?1 AND coalesce(last_used_at, 0) < ?1 AND NOT EXISTS (SELECT 1 FROM charts c WHERE c.collection_id = collections.id) AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.collection_id = collections.id AND g.revoked_at IS NULL)").bind(t - 180 * day),
  ]);
}
