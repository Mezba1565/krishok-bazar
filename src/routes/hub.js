// District hub and delivery: pickup check (weight and quality per line) and delivery with the buyer's code.
// Agents with a hub district handle pickups from farmers in that district only; agents with no district
// (and admins) handle every district and the city deliveries.
import { Router } from 'express';
import { requireRole, makeLimiter } from '../auth.js';
import { audit, tx } from '../db.js';
import { toTaka } from '../pricing.js';
import { effective, lineParts, loadOrder } from '../serialize.js';
import { refundPayment, releasePayment } from '../payments.js';
import { digits } from '../otp.js';

export default function hubRoutes(db) {
  const r = Router();
  r.use(requireRole('agent', 'admin'));
  const codeLimiter = makeLimiter({ limit: 5, windowMs: 60 * 60 * 1000 });
  const scope = req => (req.user.role === 'agent' && req.user.hub_district ? req.user.hub_district : null);

  r.get('/pickups', (req, res) => {
    const district = scope(req);
    const rows = db.prepare(`
      SELECT i.*, o.created_at AS ordered_at, c.name_bn, c.name_en, u.name AS farmer_name, u.phone AS farmer_phone, u.district AS farmer_district
      FROM order_items i
      JOIN orders o ON o.id = i.order_id
      JOIN crops c ON c.id = i.crop_id
      JOIN users u ON u.id = i.farmer_id
      WHERE o.status = 'confirmed' AND i.checked_at IS NULL ${district ? 'AND u.district = ?' : ''}
      ORDER BY u.district, u.name, i.order_id`).all(...(district ? [district] : []));
    const farmers = new Map();
    for (const i of rows) {
      if (!farmers.has(i.farmer_id)) {
        farmers.set(i.farmer_id, {
          farmer: { id: i.farmer_id, name: i.farmer_name, phone: i.farmer_phone, district: i.farmer_district },
          items: [], totalKg: 0,
        });
      }
      const f = farmers.get(i.farmer_id);
      f.items.push({ itemId: i.id, orderId: i.order_id, cropBn: i.name_bn, cropEn: i.name_en, qtyKg: i.qty_kg, farmerPrice: toTaka(i.farmer_price) });
      f.totalKg = Math.round((f.totalKg + i.qty_kg) * 10) / 10;
    }
    res.json({ hubDistrict: district, pickups: [...farmers.values()] });
  });

  r.post('/items/:id/check', (req, res) => {
    const item = db.prepare(`
      SELECT i.*, o.status AS order_status, u.district AS farmer_district
      FROM order_items i JOIN orders o ON o.id = i.order_id JOIN users u ON u.id = i.farmer_id
      WHERE i.id = ?`).get(Number(req.params.id));
    if (!item) return res.status(404).json({ error: 'not_found' });
    const district = scope(req);
    if (district && item.farmer_district !== district) return res.status(403).json({ error: 'other_district' });
    if (item.order_status !== 'confirmed') return res.status(400).json({ error: 'order_not_confirmed' });
    if (item.checked_at) return res.status(400).json({ error: 'already_checked' });
    const kg = Number(req.body.accepted_kg);
    if (!Number.isFinite(kg) || kg < 0 || kg > item.qty_kg) return res.status(400).json({ error: 'invalid_accepted', max: item.qty_kg });
    const accepted = Math.round(kg * 10) / 10;
    const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
    if (accepted < item.qty_kg && !note) return res.status(400).json({ error: 'note_required' });

    const pickedUp = tx(db, () => {
      db.prepare(`UPDATE order_items SET accepted_kg = ?, quality_note = ?, checked_at = datetime('now'), checked_by = ? WHERE id = ?`)
        .run(accepted, note || null, req.user.id, item.id);
      audit(db, req.user.id, 'hub_check', { orderId: item.order_id, itemId: item.id, ordered: item.qty_kg, accepted, note: note || undefined });
      const left = db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE order_id = ? AND checked_at IS NULL').get(item.order_id).n;
      if (left) return false;
      // Every line checked: the order leaves the hub, priced on what was accepted.
      const lines = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(item.order_id);
      const final = lines.reduce((sum, l) => sum + lineParts(effective(l)).total, 0);
      db.prepare(`UPDATE orders SET status = 'picked_up', final_total = ?, updated_at = datetime('now') WHERE id = ?`).run(final, item.order_id);
      audit(db, req.user.id, 'order_status', { orderId: item.order_id, from: 'confirmed', to: 'picked_up', finalTotal: toTaka(final) });
      return true;
    });
    res.json({ ok: true, orderPickedUp: pickedUp, order: loadOrder(db, item.order_id) });
  });

  r.get('/deliveries', (req, res) => {
    if (scope(req)) return res.json({ deliveries: [] }); // district agents do pickups only
    const rows = db.prepare(`
      SELECT o.*, b.name AS buyer_name, b.phone AS buyer_phone FROM orders o JOIN users b ON b.id = o.buyer_id
      WHERE o.status = 'picked_up' ORDER BY o.id`).all();
    res.json({ deliveries: rows.map(o => loadOrder(db, o.id)) });
  });

  r.post('/orders/:id/deliver', (req, res) => {
    if (scope(req)) return res.status(403).json({ error: 'other_district' });
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(req.params.id));
    if (!o) return res.status(404).json({ error: 'not_found' });
    if (o.status !== 'picked_up') return res.status(400).json({ error: 'not_ready_for_delivery' });
    if (!codeLimiter(`order-${o.id}`)) return res.status(429).json({ error: 'too_many_attempts' });
    if (digits(req.body.code) !== o.delivery_code) return res.status(400).json({ error: 'wrong_delivery_code' });

    tx(db, () => {
      const lines = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id);
      const final = o.final_total ?? o.total;
      let refund = 0;
      if (o.payment_status === 'held') {
        refund = refundPayment(db, o.id, o.total - final); // rejected kg go back to the buyer
        releasePayment(db, o.id);
      }
      db.prepare(`UPDATE orders SET status = 'delivered', payment_status = 'paid', refund_total = ?, delivered_at = datetime('now'),
        updated_at = datetime('now') WHERE id = ?`).run(refund, o.id);

      // Each farmer is owed the farmer part of what was accepted.
      const owed = new Map();
      for (const l of lines) owed.set(l.farmer_id, (owed.get(l.farmer_id) || 0) + lineParts(effective(l)).farmer);
      const add = db.prepare('INSERT OR IGNORE INTO payouts (farmer_id, order_id, amount) VALUES (?, ?, ?)');
      for (const [farmerId, amount] of owed) if (amount > 0) add.run(farmerId, o.id, amount);
      audit(db, req.user.id, 'order_status', { orderId: o.id, from: 'picked_up', to: 'delivered', refund: toTaka(refund) });
    });
    res.json({ ok: true, order: loadOrder(db, o.id) });
  });

  return r;
}
