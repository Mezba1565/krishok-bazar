// Database layer: one SQLite file (Node's built-in node:sqlite), schema created on open.
// All money is stored as integer paisa (1 taka = 100 paisa) so sums never drift.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  role          TEXT    NOT NULL CHECK (role IN ('farmer','buyer','admin')),
  name          TEXT    NOT NULL,
  phone         TEXT    NOT NULL UNIQUE,
  password_hash TEXT    NOT NULL,
  district      TEXT,
  address       TEXT,
  nid_last4     TEXT,
  verified      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT    NOT NULL
);

-- Crop catalogue + the fair price band for each crop (per kg, paisa).
-- farm_gate_ref / retail_ref are reference market prices (Phase 2: imported daily from DAM).
CREATE TABLE IF NOT EXISTS crops (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name_bn          TEXT    NOT NULL,
  name_en          TEXT    NOT NULL UNIQUE,
  category         TEXT    NOT NULL,
  farm_gate_ref    INTEGER NOT NULL,
  retail_ref       INTEGER NOT NULL,
  band_min         INTEGER NOT NULL,
  band_max         INTEGER NOT NULL,
  max_kg_per_day   INTEGER NOT NULL DEFAULT 20,
  updated_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  CHECK (band_min > 0 AND band_min <= band_max)
);

CREATE TABLE IF NOT EXISTS products (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  farmer_id    INTEGER NOT NULL REFERENCES users(id),
  crop_id      INTEGER NOT NULL REFERENCES crops(id),
  price        INTEGER NOT NULL,           -- farmer's own price per kg (paisa)
  quantity_kg  REAL    NOT NULL CHECK (quantity_kg >= 0),
  harvest_date TEXT,
  district     TEXT    NOT NULL,
  description  TEXT,
  status       TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  buyer_id         INTEGER NOT NULL REFERENCES users(id),
  status           TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','confirmed','picked_up','delivered','cancelled')),
  delivery_address TEXT    NOT NULL,
  payment_method   TEXT    NOT NULL DEFAULT 'cod',
  farmer_total     INTEGER NOT NULL,
  logistics_total  INTEGER NOT NULL,
  fee_total        INTEGER NOT NULL,
  total            INTEGER NOT NULL,
  created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Prices are copied into each line so the breakdown the buyer saw never changes later.
CREATE TABLE IF NOT EXISTS order_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id    INTEGER NOT NULL REFERENCES products(id),
  farmer_id     INTEGER NOT NULL REFERENCES users(id),
  crop_id       INTEGER NOT NULL REFERENCES crops(id),
  qty_kg        REAL    NOT NULL CHECK (qty_kg > 0),
  farmer_price  INTEGER NOT NULL,
  logistics     INTEGER NOT NULL,
  fee           INTEGER NOT NULL,
  unit_price    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER,
  action     TEXT NOT NULL,
  details    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_products_crop   ON products(crop_id, status);
CREATE INDEX IF NOT EXISTS idx_products_farmer ON products(farmer_id);
CREATE INDEX IF NOT EXISTS idx_items_order     ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_items_farmer    ON order_items(farmer_id);
CREATE INDEX IF NOT EXISTS idx_orders_buyer    ON orders(buyer_id, created_at);
`;

// Each step runs once, in order; PRAGMA user_version remembers how far a database has got.
// Step 1 is SCHEMA above. Never edit a step that has shipped: add a new one.
const MIGRATIONS = [
  null,
  null,
  // 2: Phase 2 pilot. Hub agents, delivery code, escrow payments, payouts, phone OTP, market prices, alerts.
  db => {
    // users.role gains 'agent': SQLite cannot change a CHECK, so the table is rebuilt.
    db.exec(`
      CREATE TABLE users_v2 (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        role           TEXT    NOT NULL CHECK (role IN ('farmer','buyer','admin','agent')),
        name           TEXT    NOT NULL,
        phone          TEXT    NOT NULL UNIQUE,
        password_hash  TEXT    NOT NULL,
        district       TEXT,
        address        TEXT,
        nid_last4      TEXT,
        verified       INTEGER NOT NULL DEFAULT 0,
        created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
        phone_verified INTEGER NOT NULL DEFAULT 0,
        hub_district   TEXT
      );
      INSERT INTO users_v2 (id, role, name, phone, password_hash, district, address, nid_last4, verified, created_at, phone_verified)
        SELECT id, role, name, phone, password_hash, district, address, nid_last4, verified, created_at, 1 FROM users;
      DROP TABLE users;
      ALTER TABLE users_v2 RENAME TO users;

      ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'cod_due';
      ALTER TABLE orders ADD COLUMN delivery_code  TEXT;
      ALTER TABLE orders ADD COLUMN final_total    INTEGER;
      ALTER TABLE orders ADD COLUMN refund_total   INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE orders ADD COLUMN delivered_at   TEXT;

      ALTER TABLE order_items ADD COLUMN accepted_kg  REAL;
      ALTER TABLE order_items ADD COLUMN quality_note TEXT;
      ALTER TABLE order_items ADD COLUMN checked_at   TEXT;
      ALTER TABLE order_items ADD COLUMN checked_by   INTEGER REFERENCES users(id);

      CREATE TABLE payments (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id    INTEGER NOT NULL REFERENCES orders(id),
        provider    TEXT    NOT NULL,
        provider_id TEXT,
        trx_id      TEXT,
        amount      INTEGER NOT NULL,
        refunded    INTEGER NOT NULL DEFAULT 0,
        status      TEXT    NOT NULL CHECK (status IN ('initiated','held','released','refunded','failed')),
        created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
        updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE payouts (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        farmer_id  INTEGER NOT NULL REFERENCES users(id),
        order_id   INTEGER NOT NULL REFERENCES orders(id),
        amount     INTEGER NOT NULL,
        status     TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid')),
        method     TEXT,
        reference  TEXT,
        created_at TEXT    NOT NULL DEFAULT (datetime('now')),
        paid_at    TEXT,
        UNIQUE (farmer_id, order_id)
      );

      CREATE TABLE otp_codes (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        phone      TEXT    NOT NULL,
        purpose    TEXT    NOT NULL,
        code_hash  TEXT    NOT NULL,
        attempts   INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT    NOT NULL,
        created_at TEXT    NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE market_prices (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        crop_id    INTEGER NOT NULL REFERENCES crops(id),
        date       TEXT    NOT NULL,
        farm_gate  INTEGER NOT NULL,
        retail     INTEGER NOT NULL,
        source     TEXT    NOT NULL DEFAULT 'DAM',
        created_at TEXT    NOT NULL DEFAULT (datetime('now')),
        UNIQUE (crop_id, date)
      );

      CREATE TABLE price_history (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES products(id),
        farmer_id  INTEGER NOT NULL REFERENCES users(id),
        crop_id    INTEGER NOT NULL REFERENCES crops(id),
        district   TEXT    NOT NULL,
        old_price  INTEGER,
        new_price  INTEGER NOT NULL,
        changed_at TEXT    NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE alerts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        kind        TEXT    NOT NULL,
        crop_id     INTEGER REFERENCES crops(id),
        district    TEXT,
        details     TEXT,
        status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
        created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
        resolved_by INTEGER REFERENCES users(id),
        resolved_at TEXT
      );

      CREATE INDEX idx_payments_order ON payments(order_id);
      CREATE INDEX idx_payouts_farmer ON payouts(farmer_id, status);
      CREATE INDEX idx_otp_phone      ON otp_codes(phone, purpose);
      CREATE INDEX idx_history_crop   ON price_history(crop_id, district, changed_at);
      CREATE INDEX idx_alerts_status  ON alerts(status);
    `);
  },
  // 3: Phase 3: buyer reviews of delivered lines, and the SMS command log.
  db => {
    db.exec(`
      CREATE TABLE reviews (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        order_item_id INTEGER NOT NULL UNIQUE REFERENCES order_items(id),
        order_id      INTEGER NOT NULL REFERENCES orders(id),
        buyer_id      INTEGER NOT NULL REFERENCES users(id),
        farmer_id     INTEGER NOT NULL REFERENCES users(id),
        rating        INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment       TEXT,
        hidden        INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE sms_log (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        phone      TEXT    NOT NULL,
        text       TEXT    NOT NULL,
        reply      TEXT,
        ok         INTEGER NOT NULL DEFAULT 0,
        created_at TEXT    NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_reviews_farmer ON reviews(farmer_id, hidden);
      CREATE INDEX idx_sms_log_phone  ON sms_log(phone, created_at);
    `);
  },
];
export const SCHEMA_VERSION = MIGRATIONS.length - 1;

function migrate(db) {
  let version = db.prepare('PRAGMA user_version').get().user_version;
  if (version === 0) version = 1; // SCHEMA above is step 1
  if (version >= SCHEMA_VERSION) return;
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    for (let v = version + 1; v <= SCHEMA_VERSION; v++) {
      db.exec('BEGIN');
      try {
        MIGRATIONS[v](db);
        db.exec(`PRAGMA user_version = ${v}`);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export const DEFAULT_SETTINGS = {
  platform_fee_pct: '5',      // transparent, fixed platform fee in % of the farmer's price
  logistics_per_kg: '600',    // paisa per kg: pickup, hub, packing, city delivery
};

export function openDb(file = process.env.DB_FILE || 'data/krishok-bazar.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  const put = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) put.run(k, v);
  return db;
}

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = Object.fromEntries(rows.map(r => [r.key, r.value]));
  return {
    platformFeePct: Number(s.platform_fee_pct ?? DEFAULT_SETTINGS.platform_fee_pct),
    logisticsPerKg: Number(s.logistics_per_kg ?? DEFAULT_SETTINGS.logistics_per_kg),
  };
}

// Run fn inside one write transaction; roll back on any error.
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function audit(db, userId, action, details) {
  db.prepare('INSERT INTO audit_log (user_id, action, details) VALUES (?, ?, ?)')
    .run(userId ?? null, action, details ? JSON.stringify(details) : null);
}
