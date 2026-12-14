// Farmer endpoints: own listings, orders that include the farmer's produce, earnings.
import { Router } from 'express';
import { requireRole } from '../auth.js';
import { audit, getSettings } from '../db.js';
import { checkBand, normaliseKg, toPaisa, toTaka } from '../pricing.js';
import { productOut, PRODUCT_SELECT, lineParts } from '../serialize.js';

const MAX_STOCK_KG = 100000;

export default function farmerRoutes(db) {
  const r = Router();
  r.use(requireRole('farmer'));

  r.get('/products', (req, res) => {
    const s = getSettings(db);
    const rows = db.prepare(`${PRODUCT_SELECT} WHERE p.farmer_id = ? ORDER BY p.id DESC`).all(req.user.id);
    res.json({ products: rows.map(p => productOut(p, s)), verified: Boolean(req.user.verified) });
  });

  r.post('/products', (req, res) => {
    const crop = db.prepare('SELECT * FROM crops WHERE id = ?').get(Number(req.body.crop_id));
    if (!crop) return res.status(400).json({ error: 'invalid_crop' });

    const price = toPaisa(req.body.price);
    const band = checkBand(price, crop);
    if (!band.ok) return res.status(400).json(bandError(band));

    const qty = normaliseKg(req.body.quantity_kg);
    if (!qty || qty > MAX_STOCK_KG) return res.status(400).json({ error: 'invalid_quantity' });

    const harvest = validDate(req.body.harvest_date);
    if (req.body.harvest_date && !harvest) return res.status(400).json({ error: 'invalid_date' });
    const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 300) : null;

    const { lastInsertRowid } = db.prepare(`
      INSERT INTO products (farmer_id, crop_id, price, quantity_kg, harvest_date, district, description)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(req.user.id, crop.id, price, qty, harvest, req.user.district, description || null);
    audit(db, req.user.id, 'product_create', { productId: Number(lastInsertRowid), crop: crop.name_en, price: toTaka(price), qty });

    const row = db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(lastInsertRowid);
    res.status(201).json({ product: productOut(row, getSettings(db)) });
  });

  r.patch('/products/:id', (req, res) => {
    const p = db.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND p.farmer_id = ?`).get(Number(req.params.id), req.user.id);
    if (!p) return res.status(404).json({ error: 'not_found' });

    const next = { price: p.price, quantity_kg: p.quantity_kg, status: p.status, description: p.description };
    if (req.body.price !== undefined) {
      next.price = toPaisa(req.body.price);
      const band = checkBand(next.price, { band_min: p.band_min, band_max: p.band_max });
      if (!band.ok) return res.status(400).json(bandError(band));
    }
    if (req.body.quantity_kg !== undefined) {
      const n = Number(req.body.quantity_kg);
      if (!Number.isFinite(n) || n < 0 || n > MAX_STOCK_KG) return res.status(400).json({ error: 'invalid_quantity' });
      next.quantity_kg = Math.round(n * 10) / 10;
    }
    if (req.body.status !== undefined) {
      if (!['active', 'paused'].includes(req.body.status)) return res.status(400).json({ error: 'invalid_status' });
      next.status = req.body.status;
    }
    if (typeof req.body.description === 'string') next.description = req.body.description.trim().slice(0, 300) || null;

    db.prepare(`
      UPDATE products SET price = ?, quantity_kg = ?, status = ?, description = ?, updated_at = datetime('now')
      WHERE id = ?`).run(next.price, next.quantity_kg, next.status, next.description, p.id);
    if (next.price !== p.price) {
      audit(db, req.user.id, 'price_change', { productId: p.id, from: toTaka(p.price), to: toTaka(next.price) });
    }
    const row = db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(p.id);
    res.json({ product: productOut(row, getSettings(db)) });
  });

  // Order lines with this farmer's produce. The buyer's phone is not shared: the hub handles delivery.
  r.get('/orders', (req, res) => {
    const rows = db.prepare(`
      SELECT i.*, o.status, o.created_at, c.name_bn, c.name_en
      FROM order_items i
      JOIN orders o ON o.id = i.order_id
      JOIN crops c ON c.id = i.crop_id
      WHERE i.farmer_id = ?
      ORDER BY o.id DESC LIMIT 200`).all(req.user.id);
    res.json({
      lines: rows.map(i => ({
        orderId: i.order_id,
        status: i.status,
        createdAt: i.created_at,
        cropBn: i.name_bn,
        cropEn: i.name_en,
        qtyKg: i.qty_kg,
        farmerPrice: toTaka(i.farmer_price),
        earning: toTaka(lineParts(i).farmer),
      })),
    });
  });

  r.get('/summary', (req, res) => {
    const rows = db.prepare(`
      SELECT i.*, o.status FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE i.farmer_id = ? AND o.status != 'cancelled'`).all(req.user.id);
    let paid = 0, pending = 0, kg = 0;
    for (const i of rows) {
      const earn = lineParts(i).farmer;
      if (i.status === 'delivered') { paid += earn; kg += i.qty_kg; } else pending += earn;
    }
    const listings = db.prepare("SELECT COUNT(*) AS n FROM products WHERE farmer_id = ? AND status = 'active' AND quantity_kg > 0")
      .get(req.user.id).n;
    res.json({
      earned: toTaka(paid),
      pending: toTaka(pending),
      kgDelivered: Math.round(kg * 10) / 10,
      activeListings: listings,
      verified: Boolean(req.user.verified),
    });
  });

  return r;
}

function bandError(band) {
  return { error: band.reason, min: band.min && toTaka(band.min), max: band.max && toTaka(band.max) };
}

function validDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}
