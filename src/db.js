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
