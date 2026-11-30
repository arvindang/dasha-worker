-- Times are Unix seconds. Secrets, codes and tokens are stored as SHA-256 hex.
CREATE TABLE collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  view_id TEXT NOT NULL UNIQUE,
  secret_hash TEXT NOT NULL,
  shared INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  moved_at INTEGER, -- came from the Rails app and nobody has its link yet
  deleted_at INTEGER
);

-- Replaced or erased links. They can never be used again, by anyone.
CREATE TABLE retired_views (
  view_id TEXT PRIMARY KEY,
  retired_at INTEGER NOT NULL
);

CREATE TABLE charts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  is_self INTEGER NOT NULL DEFAULT 0,
  name TEXT,
  relationship TEXT,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  time_approximate INTEGER NOT NULL DEFAULT 0,
  place TEXT NOT NULL,
  share_place TEXT, -- a city name from the geocoder; the only place text the share page shows
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  timezone TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE (collection_id, id)
);
CREATE UNIQUE INDEX charts_one_self ON charts(collection_id) WHERE is_self = 1 AND deleted_at IS NULL;
CREATE INDEX charts_by_birth ON charts(collection_id, date);

-- How any two charts relate, for the family view to come. The composite keys
-- mean a link can't join charts from different collections.
CREATE TABLE chart_links (
  collection_id INTEGER NOT NULL,
  from_chart_id INTEGER NOT NULL,
  to_chart_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('parent_of', 'partner', 'sibling', 'friend', 'colleague', 'other')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (from_chart_id, to_chart_id, kind),
  CHECK (from_chart_id <> to_chart_id),
  FOREIGN KEY (collection_id, from_chart_id) REFERENCES charts(collection_id, id) ON DELETE CASCADE,
  FOREIGN KEY (collection_id, to_chart_id) REFERENCES charts(collection_id, id) ON DELETE CASCADE
);
CREATE INDEX chart_links_to ON chart_links(to_chart_id);

CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  UNIQUE (collection_id, id),
  UNIQUE (collection_id, name)
);
CREATE TABLE group_members (
  collection_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  chart_id INTEGER NOT NULL,
  PRIMARY KEY (group_id, chart_id),
  FOREIGN KEY (collection_id, group_id) REFERENCES groups(collection_id, id) ON DELETE CASCADE,
  FOREIGN KEY (collection_id, chart_id) REFERENCES charts(collection_id, id) ON DELETE CASCADE
);

CREATE TABLE oauth_clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL, -- JSON array
  created_at INTEGER NOT NULL,
  connected_at INTEGER -- set on first use; clients that never connect are cleaned up
);

CREATE TABLE oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client INTEGER NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- One connected assistant. Its tokens inherit its collection.
CREATE TABLE oauth_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client INTEGER NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX oauth_grants_collection ON oauth_grants(collection_id);

CREATE TABLE oauth_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grant_id INTEGER NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
  access_hash TEXT NOT NULL UNIQUE,
  refresh_hash TEXT UNIQUE,
  previous_refresh_hash TEXT,
  scope TEXT NOT NULL,
  resource TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX oauth_tokens_grant ON oauth_tokens(grant_id);

-- Pages opened once by a person: claim (existing users), open and switch (from chat).
CREATE TABLE one_time_links (
  token_hash TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('claim', 'open', 'switch', 'reviewer')),
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  grant_id INTEGER REFERENCES oauth_grants(id) ON DELETE CASCADE,
  target_collection_id INTEGER REFERENCES collections(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Daily counters (registration, new collections, reviewer sign-in), keyed by an HMAC of the address and day.
CREATE TABLE daily_limits (
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, day)
);

-- Temporary: OpenAI's plugin reviewers sign in with a password until the listing changes.
CREATE TABLE reviewers (
  email TEXT PRIMARY KEY,
  password_digest TEXT NOT NULL,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE
);

-- Usage totals carried over from the Rails app.
CREATE TABLE tool_call_counts (
  day TEXT NOT NULL,
  tool TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  calls INTEGER NOT NULL,
  PRIMARY KEY (day, tool, endpoint)
);
