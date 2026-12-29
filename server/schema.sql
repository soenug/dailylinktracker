CREATE OR REPLACE FUNCTION normalized(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(btrim(regexp_replace(normalize(coalesce(value, ''), NFKC), '\s+', ' ', 'g')));
$$;

CREATE OR REPLACE FUNCTION team_day(created_at bigint, tz text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT to_char((to_timestamp(created_at / 1000.0) AT TIME ZONE tz), 'YYYY-MM-DD');
$$;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'scrapper' CHECK (role IN ('admin', 'scrapper', 'bidder')),
  email TEXT UNIQUE,
  profile_version INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS links (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  url TEXT NOT NULL,
  url_key TEXT NOT NULL,
  company TEXT NOT NULL,
  company_key TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  tags JSONB NOT NULL,
  scan_status TEXT NOT NULL,
  scan_message TEXT NOT NULL,
  added_by TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'invalid')),
  status_note TEXT NOT NULL DEFAULT '',
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 0,
  edited_at BIGINT,
  edited_by TEXT,
  reviewed_at BIGINT,
  reviewed_by TEXT
);

CREATE INDEX IF NOT EXISTS link_duplicate ON links (company_key, url_key, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS link_date ON links (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS link_review_queue ON links (edited_at DESC, id DESC) WHERE needs_review = TRUE;

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  input JSONB NOT NULL,
  scan JSONB NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  label TEXT NOT NULL,
  label_key TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS invitations (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'scrapper', 'bidder')),
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  bidder_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('not_applied', 'applied', 'interviewing', 'offer')),
  PRIMARY KEY (bidder_id, link_id)
);

CREATE TABLE IF NOT EXISTS application_snapshots (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bidder_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  captured_at BIGINT NOT NULL,
  captured_by TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS application_snapshot_lookup
  ON application_snapshots (bidder_id, link_id, captured_at DESC, id DESC);
