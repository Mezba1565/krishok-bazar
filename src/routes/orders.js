// Buyer endpoints: place an order, list own orders, cancel while still pending.
import { Router } from 'express';
import { requireRole } from '../auth.js';
import { audit, getSettings, tx } from '../db.js';
import { breakdown, checkDailyLimit, normaliseKg } from '../pricing.js';
import { HttpError } from '../errors.js';
import { loadOrder, lineParts, orderOut, ITEM_SELECT } from '../serialize.js';

const MAX_LINES = 30;

export default function orderRoutes(db) {
  const r = Router();
  r.use(requireRole('buyer'));

  r.post('/', (req, res) => {
    const address = typeof req.body.delivery_address === 'string' ? req.body.delivery_address.trim().slice(0, 300) : '';
    if (address.length < 5) return res.status(400).json({ error: 'invalid_address' });
    if (!Array.isArray(req.body.items) || !req.body.items.length || req.body.items.length > MAX_LINES) {
      return res.status(400).json({ error: 'invalid_items' });
    }

    // Merge repeated products so one product = one line.
    const wanted = new Map();
    for (const it of req.body.items) {
      const id = Number(it?.product_id);
      const kg = normaliseKg(it?.qty_kg);
      if (!Number.isInteger(id) || !kg) return res.status(400).json({ error: 'invalid_items' });
      wanted.set(id, Math.round(((wanted.get(id) || 0) + kg) * 10) / 10);
    }

    const settings = getSettings(db);
    const getProduct = db.prepare(`
      SELECT p.*, c.max_kg_per_day, c.name_en, u.verified AS farmer_verified
      FROM products p JOIN crops c ON c.id = p.crop_id JOIN users u ON u.id = p.farmer_id
      WHERE p.id = ?`);
    const boughtToday = db.prepare(`
      SELECT COALESCE(SUM(i.qty_kg), 0) AS kg
      FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.buyer_id = ? AND i.crop_id = ? AND o.status != 'cancelled'
        AND o.created_at >= datetime('now', '-1 day')`);

    const orderId = tx(db, () => {
      const lines = [];
      const perCrop = new Map();
      for (const [productId, kg] of wanted) {
        const p = getProduct.get(productId);
        if (!p || p.status !== 'active' || !p.farmer_verified) {
          throw new HttpError(400, 'product_unavailable', { productId });
        }
        if (p.quantity_kg < kg) {
          throw new HttpError(400, 'not_enough_stock', { productId, available: p.quantity_kg });
        }
        const cropKg = Math.round(((perCrop.get(p.crop_id) || 0) + kg) * 10) / 10;
        perCrop.set(p.crop_id, cropKg);
        const limit = checkDailyLimit(cropKg, boughtToday.get(req.user.id, p.crop_id).kg,
          { max_kg_per_day: p.max_kg_per_day });
        if (!limit.ok) {
          throw new HttpError(400, 'daily_limit', { productId, crop: p.name_en, limit: limit.limit, left: limit.left });
        }
        const b = breakdown(p.price, settings);
        lines.push({
          product_id: p.id, farmer_id: p.farmer_id, crop_id: p.crop_id, qty_kg: kg,
          farmer_price: b.farmerPrice, logistics: b.logistics, fee: b.fee, unit_price: b.unitPrice,
        });
      }

      const totals = { farmer: 0, logistics: 0, fee: 0, total: 0 };
      for (const l of lines) {
        const parts = lineParts(l);
        for (const k of Object.keys(totals)) totals[k] += parts[k];
      }

      const { lastInsertRowid } = db.prepare(`
        INSERT INTO orders (buyer_id, delivery_address, farmer_total, logistics_total, fee_total, total)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .run(req.user.id, address, totals.farmer, totals.logistics, totals.fee, totals.total);
      const insertItem = db.prepare(`
        INSERT INTO order_items (order_id, product_id, farmer_id, crop_id, qty_kg, farmer_price, logistics, fee, unit_price)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const takeStock = db.prepare(`
        UPDATE products SET quantity_kg = ROUND(quantity_kg - ?, 1), updated_at = datetime('now')
        WHERE id = ? AND quantity_kg >= ?`);
      for (const l of lines) {
        insertItem.run(lastInsertRowid, l.product_id, l.farmer_id, l.crop_id, l.qty_kg,
          l.farmer_price, l.logistics, l.fee, l.unit_price);
        if (takeStock.run(l.qty_kg, l.product_id, l.qty_kg).changes !== 1) {
          throw new HttpError(409, 'not_enough_stock', { productId: l.product_id });
        }
      }
      audit(db, req.user.id, 'order_create', { orderId: Number(lastInsertRowid), total: totals.total / 100 });
      return Number(lastInsertRowid);
    });

    res.status(201).json({ order: loadOrder(db, orderId) });
  });

  r.get('/', (req, res) => {
    const orders = db.prepare('SELECT * FROM orders WHERE buyer_id = ? ORDER BY id DESC LIMIT 100').all(req.user.id);
    const items = db.prepare(`${ITEM_SELECT} WHERE i.order_id = ? ORDER BY i.id`);
    res.json({ orders: orders.map(o => orderOut(o, items.all(o.id))) });
  });

  r.post('/:id/cancel', (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND buyer_id = ?').get(Number(req.params.id), req.user.id);
    if (!o) return res.status(404).json({ error: 'not_found' });
    if (o.status !== 'pending') return res.status(400).json({ error: 'cannot_cancel' });
    cancelOrder(db, o.id, req.user.id);
    res.json({ order: loadOrder(db, o.id) });
  });

  return r;
}

// Shared with admin: mark cancelled and put the stock back.
export function cancelOrder(db, orderId, userId) {
  tx(db, () => {
    db.prepare("UPDATE orders SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").run(orderId);
    const restock = db.prepare('UPDATE products SET quantity_kg = ROUND(quantity_kg + ?, 1) WHERE id = ?');
    for (const i of db.prepare('SELECT product_id, qty_kg FROM order_items WHERE order_id = ?').all(orderId)) {
      restock.run(i.qty_kg, i.product_id);
    }
    audit(db, userId, 'order_cancel', { orderId });
  });
}
