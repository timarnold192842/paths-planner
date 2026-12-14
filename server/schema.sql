CREATE TABLE IF NOT EXISTS plan (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  device TEXT
);
CREATE TABLE IF NOT EXISTS plan_history (
  rev INTEGER PRIMARY KEY,
  body TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  device TEXT
);
CREATE TABLE IF NOT EXISTS login_fail (
  at INTEGER NOT NULL,
  ip TEXT
);
CREATE TABLE IF NOT EXISTS bank_item (
  item_id TEXT PRIMARY KEY,
  institution TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  needs_login INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bank_account (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  name TEXT, official TEXT, mask TEXT, type TEXT, subtype TEXT,
  current REAL, available REAL, credit_limit REAL, currency TEXT, as_of INTEGER
);
CREATE TABLE IF NOT EXISTS bank_log (at INTEGER NOT NULL, event TEXT NOT NULL, detail TEXT);
