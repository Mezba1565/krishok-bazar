// Creating and changing a farmer's listing. Shared by the farmer web page and SMS commands,
// so both follow the same fair price band and stock rules.
import { audit, getSettings } from './db.js';
import { HttpError } from './errors.js';
import { checkBand, normaliseKg, toTaka } from './pricing.js';
import { productOut, PRODUCT_SELECT } from './serialize.js';
import { recordPrice } from './alerts.js';

export const MAX_STOCK_KG = 100000;

function bandCheck(price, crop) {
  const band = checkBand(price, crop);
  if (!band.ok) throw new HttpError(400, band.reason, { min: band.min && toTaka(band.min), max: band.max && toTaka(band.max) });
}

function validDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

const loadOut = (db, id) => productOut(db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(id), getSettings(db));

// price is in paisa. Returns the new product as the API shows it.
export function createListing(db, user, { cropId, price, quantityKg, harvestDate, description, via = 'web' }) {
  const crop = db.prepare('SELECT * FROM crops WHERE id = ?').get(Number(cropId));
  if (!crop) throw new HttpError(400, 'invalid_crop');
  bandCheck(price, crop);
  const qty = normaliseKg(quantityKg);
  if (!qty || qty > MAX_STOCK_KG) throw new HttpError(400, 'invalid_quantity');
  const harvest = validDate(harvestDate);
  if (harvestDate && !harvest) throw new HttpError(400, 'invalid_date');
  const desc = typeof description === 'string' ? description.trim().slice(0, 300) : null;

  const id = Number(db.prepare(`
    INSERT INTO products (farmer_id, crop_id, price, quantity_kg, harvest_date, district, description)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(user.id, crop.id, price, qty, harvest, user.district, desc || null).lastInsertRowid);
  audit(db, user.id, 'product_create', { productId: id, crop: crop.name_en, price: toTaka(price), qty, via });
  recordPrice(db, { id, farmer_id: user.id, crop_id: crop.id, district: user.district, price }, null);
  return loadOut(db, id);
}

// changes: { price (paisa), quantityKg, status, description }, each optional.
export function updateListing(db, user, productId, changes, via = 'web') {
  const p = db.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND p.farmer_id = ?`).get(Number(productId), user.id);
  if (!p) throw new HttpError(404, 'not_found');

  const next = { price: p.price, quantity_kg: p.quantity_kg, status: p.status, description: p.description };
  if (changes.price !== undefined) {
    next.price = changes.price;
    bandCheck(next.price, { band_min: p.band_min, band_max: p.band_max });
  }
  if (changes.quantityKg !== undefined) {
    const n = Number(changes.quantityKg);
    if (!Number.isFinite(n) || n < 0 || n > MAX_STOCK_KG) throw new HttpError(400, 'invalid_quantity');
    next.quantity_kg = Math.round(n * 10) / 10;
  }
  if (changes.status !== undefined) {
    if (!['active', 'paused'].includes(changes.status)) throw new HttpError(400, 'invalid_status');
    next.status = changes.status;
  }
  if (typeof changes.description === 'string') next.description = changes.description.trim().slice(0, 300) || null;

  db.prepare(`
    UPDATE products SET price = ?, quantity_kg = ?, status = ?, description = ?, updated_at = datetime('now')
    WHERE id = ?`).run(next.price, next.quantity_kg, next.status, next.description, p.id);
  if (next.price !== p.price) {
    audit(db, user.id, 'price_change', { productId: p.id, from: toTaka(p.price), to: toTaka(next.price), via });
    recordPrice(db, { ...p, price: next.price }, p.price);
  }
  return loadOut(db, p.id);
}
