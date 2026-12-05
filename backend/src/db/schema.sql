-- Airoconcept ma'lumotlar bazasi sxemasi (SQLite)
-- Pul summalari: butun son, so'mda.  Sana/vaqt: ISO matn (UTC).

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT UNIQUE,
  phone         TEXT UNIQUE,
  password_hash TEXT,
  role          TEXT NOT NULL CHECK (role IN ('owner','sales','accountant','coordinator','worker','agent')),
  title         TEXT,
  initials      TEXT,
  telegram_id   TEXT UNIQUE,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS leads (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  phone           TEXT,
  item            TEXT NOT NULL,
  source          TEXT NOT NULL DEFAULT 'Sayt',
  temp            TEXT NOT NULL DEFAULT 'warm' CHECK (temp IN ('hot','warm','cold')),
  stage           TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','measure','offer','contract','lost')),
  sum             INTEGER NOT NULL DEFAULT 0,
  manager_id      INTEGER REFERENCES users(id),
  note            TEXT,
  last_contact_at TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  number       TEXT NOT NULL UNIQUE,
  lead_id      INTEGER REFERENCES leads(id),
  client_name  TEXT NOT NULL,
  client_phone TEXT,
  item         TEXT NOT NULL,
  stage        TEXT NOT NULL CHECK (stage IN ('measure','design','production','delivery','install','closed')),
  total        INTEGER NOT NULL,
  paid         INTEGER NOT NULL DEFAULT 0,
  due_date     TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL,
  title      TEXT NOT NULL,
  method     TEXT NOT NULL CHECK (method IN ('naqd','karta')),
  amount     INTEGER NOT NULL,           -- musbat: kirim, manfiy: chiqim
  category   TEXT NOT NULL,              -- sotuv, xomashyo, ish_haqi, reklama, xizmat, ijara, boshlangich, boshqa
  order_id   INTEGER REFERENCES orders(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS stock_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  unit       TEXT NOT NULL,
  qty        INTEGER NOT NULL DEFAULT 0,
  min_qty    INTEGER NOT NULL DEFAULT 0,
  max_qty    INTEGER NOT NULL DEFAULT 100,
  unit_price INTEGER NOT NULL DEFAULT 0,
  supplier   TEXT
);

CREATE TABLE IF NOT EXISTS purchase_requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  stock_item_id INTEGER REFERENCES stock_items(id),
  title         TEXT NOT NULL,
  text          TEXT NOT NULL,
  supplier      TEXT,
  qty           INTEGER NOT NULL,
  sum           INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_by    INTEGER REFERENCES users(id),
  decided_by    INTEGER REFERENCES users(id),
  decided_at    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  order_id    INTEGER REFERENCES orders(id),
  assignee_id INTEGER REFERENCES users(id),
  due_at      TEXT NOT NULL,
  hours       INTEGER NOT NULL DEFAULT 2,
  done        INTEGER NOT NULL DEFAULT 0,
  done_at     TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- AI agent tavsiyalari (tasdiqlansa, agent harakatni bajaradi)
CREATE TABLE IF NOT EXISTS suggestions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  scope        TEXT NOT NULL,           -- crm | erp | coord
  kind         TEXT NOT NULL,
  tone         TEXT NOT NULL DEFAULT 'green',
  text         TEXT NOT NULL,
  action_label TEXT NOT NULL,
  action_type  TEXT NOT NULL,
  payload      TEXT NOT NULL DEFAULT '{}',
  dedup_key    TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','dismissed')),
  resolved_by  INTEGER REFERENCES users(id),
  resolved_at  TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   INTEGER,
  actor_name TEXT,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  INTEGER,
  details    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(stage);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_at);
CREATE INDEX IF NOT EXISTS idx_sugg_status ON suggestions(status, scope);
