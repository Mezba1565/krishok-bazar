// Public endpoints: crop list with fair price bands, product browsing, public impact numbers.
import { Router } from 'express';
import { getSettings } from '../db.js';
import { cropOut, productOut, PRODUCT_SELECT } from '../serialize.js';
import { toTaka } from '../pricing.js';

export default function marketRoutes(db) {
  const r = Router();

  r.get('/settings', (_req, res) => {
    const s = getSettings(db);
    res.json({ platformFeePct: s.platformFeePct, logisticsPerKg: toTaka(s.logisticsPerKg) });
  });

  r.get('/crops', (_req, res) => {
    const s = getSettings(db);
    const crops = db.prepare('SELECT * FROM crops ORDER BY category, name_en').all();
    res.json({ crops: crops.map(c => cropOut(c, s)) });
  });

  // Only active listings with stock, from farmers an admin has verified.
  r.get('/products', (req, res) => {
    const s = getSettings(db);
    const where = ["p.status = 'active'", 'p.quantity_kg > 0', 'u.verified = 1'];
    const args = [];
    if (req.query.crop) { where.push('p.crop_id = ?'); args.push(Number(req.query.crop)); }
    if (req.query.category) { where.push('c.category = ?'); args.push(String(req.query.category)); }
    if (req.query.district) { where.push('p.district = ?'); args.push(String(req.query.district)); }
    if (req.query.q) {
      where.push('(c.name_bn LIKE ? OR c.name_en LIKE ? OR u.name LIKE ?)');
      const q = `%${String(req.query.q).slice(0, 50)}%`;
      args.push(q, q, q);
    }
    const order = {
      price: 'p.price ASC',
      newest: 'p.created_at DESC, p.id DESC',
      savings: '(c.retail_ref - p.price) DESC',
    }[req.query.sort] || 'p.created_at DESC, p.id DESC';

    const rows = db.prepare(`${PRODUCT_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 200`).all(...args);
    let products = rows.map(p => productOut(p, s));
    // Savings sort must use the buyer's final price, which includes the fee.
    if (req.query.sort === 'savings') products.sort((a, b) => b.price.buyerSaves - a.price.buyerSaves);
    res.json({ products });
  });

  r.get('/products/:id', (req, res) => {
    const p = db.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND u.verified = 1`).get(Number(req.params.id));
    if (!p) return res.status(404).json({ error: 'not_found' });
    res.json({ product: productOut(p, getSettings(db)) });
  });

  // Impact numbers for the home page, from delivered orders only.
  r.get('/stats', (_req, res) => {
    const farmers = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'farmer' AND verified = 1").get().n;
    const listings = db.prepare(`
      SELECT COUNT(*) AS n FROM products p JOIN users u ON u.id = p.farmer_id
      WHERE p.status = 'active' AND p.quantity_kg > 0 AND u.verified = 1`).get().n;
    const d = db.prepare(`
      SELECT COUNT(*) AS orders, COALESCE(SUM(farmer_total), 0) AS farmer_total, COALESCE(SUM(total), 0) AS total
      FROM orders WHERE status = 'delivered'`).get();
    d.kg = db.prepare(`
      SELECT COALESCE(SUM(i.qty_kg), 0) AS kg FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.status = 'delivered'`).get().kg;
    const saved = db.prepare(`
      SELECT COALESCE(SUM((c.retail_ref - i.unit_price) * i.qty_kg), 0) AS saved
      FROM order_items i JOIN orders o ON o.id = i.order_id JOIN crops c ON c.id = i.crop_id
      WHERE o.status = 'delivered'`).get().saved;
    res.json({
      verifiedFarmers: farmers,
      activeListings: listings,
      deliveredOrders: d.orders,
      kgDelivered: Math.round(d.kg * 10) / 10,
      farmerSharePct: d.total ? Math.round((d.farmer_total / d.total) * 1000) / 10 : null,
      buyerSaved: toTaka(Math.round(saved)),
    });
  });

  return r;
}
