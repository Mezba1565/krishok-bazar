// Admin endpoints: verify farmers, set fair price bands, move orders through the hub, see the audit log.
import { Router } from 'express';
import { requireRole } from '../auth.js';
import { audit, getSettings, tx } from '../db.js';
import { bandWarnings, toPaisa, toTaka } from '../pricing.js';
import { cropOut, loadOrder, orderOut, ITEM_SELECT } from '../serialize.js';
import { cancelOrder } from './orders.js';
import { hashPassword, PHONE_RE } from '../auth.js';
import { importPrices } from '../marketPrices.js';
import { DISTRICTS } from '../districts.js';
import { handleSms } from '../smsCommands.js';

// Admin moves: confirm or cancel. Pickup happens through the hub check, delivery through the buyer's code (routes/hub.js).
const NEXT_STATUS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['cancelled'],
  picked_up: [],
  delivered: [],
  cancelled: [],
};

const CATEGORIES = ['vegetable', 'fruit', 'grain', 'spice', 'leafy'];

export default function adminRoutes(db) {
  const r = Router();
  r.use(requireRole('admin'));

  r.get('/stats', (_req, res) => {
    const count = sql => db.prepare(sql).get().n;
    const byStatus = Object.fromEntries(
      db.prepare('SELECT status, COUNT(*) AS n FROM orders GROUP BY status').all().map(x => [x.status, x.n]));
    const money = db.prepare(`
      SELECT COALESCE(SUM(total), 0) AS gmv, COALESCE(SUM(farmer_total), 0) AS farmer,
             COALESCE(SUM(fee_total), 0) AS fee, COALESCE(SUM(logistics_total), 0) AS logistics
      FROM orders WHERE status = 'delivered'`).get();
    res.json({
      farmers: count("SELECT COUNT(*) AS n FROM users WHERE role = 'farmer'"),
      farmersPending: count("SELECT COUNT(*) AS n FROM users WHERE role = 'farmer' AND verified = 0"),
      openAlerts: count("SELECT COUNT(*) AS n FROM alerts WHERE status = 'open'"),
      payoutsDue: toTaka(db.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM payouts WHERE status = 'pending'").get().s),
      heldInEscrow: toTaka(db.prepare(`SELECT COALESCE(SUM(amount - refunded), 0) AS s FROM payments WHERE status = 'held'`).get().s),
      buyers: count("SELECT COUNT(*) AS n FROM users WHERE role = 'buyer'"),
      activeListings: count("SELECT COUNT(*) AS n FROM products WHERE status = 'active' AND quantity_kg > 0"),
      ordersByStatus: byStatus,
      deliveredGmv: toTaka(money.gmv),
      paidToFarmers: toTaka(money.farmer),
      platformFees: toTaka(money.fee),
      logistics: toTaka(money.logistics),
      farmerSharePct: money.gmv ? Math.round((money.farmer / money.gmv) * 1000) / 10 : null,
    });
  });

  r.get('/farmers', (req, res) => {
    const onlyPending = req.query.pending === '1';
    const rows = db.prepare(`
      SELECT u.id, u.name, u.phone, u.district, u.nid_last4, u.verified, u.phone_verified, u.created_at,
             (SELECT COUNT(*) FROM products p WHERE p.farmer_id = u.id) AS listings
      FROM users u WHERE u.role = 'farmer' ${onlyPending ? 'AND u.verified = 0' : ''}
      ORDER BY u.verified ASC, u.id DESC`).all();
    res.json({
      farmers: rows.map(f => ({
        id: f.id, name: f.name, phone: f.phone, district: f.district, nidLast4: f.nid_last4,
        verified: Boolean(f.verified), phoneVerified: Boolean(f.phone_verified), createdAt: f.created_at, listings: f.listings,
      })),
    });
  });

  r.post('/farmers/:id/verify', (req, res) => {
    const verified = req.body.verified === false ? 0 : 1;
    const result = db.prepare("UPDATE users SET verified = ? WHERE id = ? AND role = 'farmer'")
      .run(verified, Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: 'not_found' });
    audit(db, req.user.id, verified ? 'farmer_verify' : 'farmer_unverify', { farmerId: Number(req.params.id) });
    res.json({ ok: true, verified: Boolean(verified) });
  });

  r.get('/crops', (_req, res) => {
    const s = getSettings(db);
    const crops = db.prepare('SELECT * FROM crops ORDER BY category, name_en').all();
    res.json({ crops: crops.map(c => ({ ...cropOut(c, s), warnings: bandWarnings(c, s) })) });
  });

  r.post('/crops', (req, res) => {
    const c = readCrop(req.body);
    if (c.error) return res.status(400).json(c);
    if (db.prepare('SELECT 1 FROM crops WHERE name_en = ?').get(c.name_en)) {
      return res.status(409).json({ error: 'crop_exists' });
    }
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO crops (name_bn, name_en, category, farm_gate_ref, retail_ref, band_min, band_max, max_kg_per_day)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(c.name_bn, c.name_en, c.category, c.farm_gate_ref, c.retail_ref, c.band_min, c.band_max, c.max_kg_per_day);
    audit(db, req.user.id, 'crop_create', { cropId: Number(lastInsertRowid), name: c.name_en });
    sendCrop(db, res, lastInsertRowid, 201);
  });

  r.patch('/crops/:id', (req, res) => {
    const old = db.prepare('SELECT * FROM crops WHERE id = ?').get(Number(req.params.id));
    if (!old) return res.status(404).json({ error: 'not_found' });
    const merged = {
      name_bn: old.name_bn, name_en: old.name_en, category: old.category,
      farm_gate_ref: toTaka(old.farm_gate_ref), retail_ref: toTaka(old.retail_ref),
      band_min: toTaka(old.band_min), band_max: toTaka(old.band_max), max_kg_per_day: old.max_kg_per_day,
      ...req.body,
    };
    const c = readCrop(merged);
    if (c.error) return res.status(400).json(c);
    db.prepare(`
      UPDATE crops SET name_bn = ?, name_en = ?, category = ?, farm_gate_ref = ?, retail_ref = ?,
        band_min = ?, band_max = ?, max_kg_per_day = ?, updated_at = datetime('now')
      WHERE id = ?`)
      .run(c.name_bn, c.name_en, c.category, c.farm_gate_ref, c.retail_ref, c.band_min, c.band_max, c.max_kg_per_day, old.id);
    audit(db, req.user.id, 'band_change', {
      cropId: old.id, name: old.name_en,
      from: [toTaka(old.band_min), toTaka(old.band_max)], to: [toTaka(c.band_min), toTaka(c.band_max)],
    });
    // Listings now outside the new band are paused, so nobody sells above (or below) the fair band.
    const paused = db.prepare(`
      UPDATE products SET status = 'paused', updated_at = datetime('now')
      WHERE crop_id = ? AND status = 'active' AND (price < ? OR price > ?)`).run(old.id, c.band_min, c.band_max).changes;
    sendCrop(db, res, old.id, 200, { pausedListings: paused });
  });

  r.get('/orders', (req, res) => {
    const status = typeof req.query.status === 'string' && NEXT_STATUS[req.query.status] ? req.query.status : null;
    const orders = db.prepare(`
      SELECT o.*, b.name AS buyer_name, b.phone AS buyer_phone FROM orders o JOIN users b ON b.id = o.buyer_id
      ${status ? 'WHERE o.status = ?' : ''} ORDER BY o.id DESC LIMIT 200`).all(...(status ? [status] : []));
    const items = db.prepare(`${ITEM_SELECT} WHERE i.order_id = ? ORDER BY i.id`);
    res.json({
      orders: orders.map(o => ({ ...orderOut(o, items.all(o.id)), nextStatuses: NEXT_STATUS[o.status] })),
    });
  });

  r.post('/orders/:id/status', (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(req.params.id));
    if (!o) return res.status(404).json({ error: 'not_found' });
    const to = req.body.status;
    if (!NEXT_STATUS[o.status].includes(to)) {
      return res.status(400).json({ error: 'bad_transition', from: o.status, allowed: NEXT_STATUS[o.status] });
    }
    if (to === 'confirmed' && !['cod_due', 'held'].includes(o.payment_status)) {
      return res.status(400).json({ error: 'not_paid' });
    }
    if (to === 'cancelled') {
      cancelOrder(db, o.id, req.user.id);
    } else {
      tx(db, () => {
        db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(to, o.id);
        audit(db, req.user.id, 'order_status', { orderId: o.id, from: o.status, to });
      });
    }
    const order = loadOrder(db, o.id);
    res.json({ order: { ...order, nextStatuses: NEXT_STATUS[order.status] } });
  });

  r.get('/settings', (_req, res) => {
    const s = getSettings(db);
    res.json({ platformFeePct: s.platformFeePct, logisticsPerKg: toTaka(s.logisticsPerKg) });
  });

  r.patch('/settings', (req, res) => {
    const fee = req.body.platform_fee_pct;
    const logistics = req.body.logistics_per_kg;
    if (fee !== undefined && !(Number(fee) >= 0 && Number(fee) <= 20)) return res.status(400).json({ error: 'invalid_fee' });
    if (logistics !== undefined && !(Number(logistics) >= 0 && Number(logistics) <= 100)) {
      return res.status(400).json({ error: 'invalid_logistics' });
    }
    const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    if (fee !== undefined) put.run('platform_fee_pct', String(Number(fee)));
    if (logistics !== undefined) put.run('logistics_per_kg', String(toPaisa(logistics)));
    audit(db, req.user.id, 'settings_change', { platform_fee_pct: fee, logistics_per_kg: logistics });
    const s = getSettings(db);
    res.json({ platformFeePct: s.platformFeePct, logisticsPerKg: toTaka(s.logisticsPerKg) });
  });

  // ---- Hub agents ----
  r.get('/agents', (_req, res) => {
    const rows = db.prepare("SELECT id, name, phone, hub_district, created_at FROM users WHERE role = 'agent' ORDER BY id").all();
    res.json({ agents: rows.map(a => ({ id: a.id, name: a.name, phone: a.phone, hubDistrict: a.hub_district, createdAt: a.created_at })) });
  });

  r.post('/agents', (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
    const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const hub = req.body.hub_district || null;
    if (name.length < 2) return res.status(400).json({ error: 'invalid_name' });
    if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'invalid_phone' });
    if (password.length < 6) return res.status(400).json({ error: 'weak_password' });
    if (hub && !DISTRICTS.includes(hub)) return res.status(400).json({ error: 'invalid_district' });
    if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) return res.status(409).json({ error: 'phone_taken' });
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO users (role, name, phone, password_hash, district, verified, phone_verified, hub_district)
      VALUES ('agent', ?, ?, ?, ?, 1, 1, ?)`).run(name, phone, hashPassword(password), hub || 'Dhaka', hub);
    audit(db, req.user.id, 'agent_create', { agentId: Number(lastInsertRowid), hub });
    res.status(201).json({ agent: { id: Number(lastInsertRowid), name, phone, hubDistrict: hub } });
  });

  // ---- Farmer payouts (money owed after delivery) ----
  r.get('/payouts', (req, res) => {
    const status = req.query.status === 'paid' ? 'paid' : 'pending';
    const rows = db.prepare(`
      SELECT p.*, u.name AS farmer_name, u.phone AS farmer_phone, u.district FROM payouts p JOIN users u ON u.id = p.farmer_id
      WHERE p.status = ? ORDER BY p.id DESC LIMIT 200`).all(status);
    res.json({
      payouts: rows.map(p => ({
        id: p.id, orderId: p.order_id, amount: toTaka(p.amount), status: p.status, method: p.method, reference: p.reference,
        farmer: { id: p.farmer_id, name: p.farmer_name, phone: p.farmer_phone, district: p.district },
        createdAt: p.created_at, paidAt: p.paid_at,
      })),
    });
  });

  r.post('/payouts/:id/pay', (req, res) => {
    const method = ['bkash', 'nagad', 'bank', 'cash'].includes(req.body.method) ? req.body.method : null;
    if (!method) return res.status(400).json({ error: 'invalid_payment_method' });
    const reference = typeof req.body.reference === 'string' ? req.body.reference.trim().slice(0, 60) : '';
    const result = db.prepare(`
      UPDATE payouts SET status = 'paid', method = ?, reference = ?, paid_at = datetime('now') WHERE id = ? AND status = 'pending'`)
      .run(method, reference || null, Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: 'not_found' });
    audit(db, req.user.id, 'payout_paid', { payoutId: Number(req.params.id), method, reference: reference || undefined });
    res.json({ ok: true });
  });

  // ---- Market prices (DAM CSV) ----
  r.post('/market-prices/import', (req, res) => {
    if (typeof req.body.csv !== 'string' || req.body.csv.length > 200000) return res.status(400).json({ error: 'invalid_csv' });
    const result = tx(db, () => importPrices(db, req.body.csv, getSettings(db)));
    audit(db, req.user.id, 'market_import', { imported: result.imported, errors: result.errors.length });
    res.json(result);
  });

  r.get('/market-prices', (req, res) => {
    const crop = Number(req.query.crop) || null;
    const rows = db.prepare(`
      SELECT m.*, c.name_bn, c.name_en FROM market_prices m JOIN crops c ON c.id = m.crop_id
      ${crop ? 'WHERE m.crop_id = ?' : ''} ORDER BY m.date DESC, c.name_en LIMIT 200`).all(...(crop ? [crop] : []));
    res.json({
      prices: rows.map(m => ({
        cropId: m.crop_id, nameBn: m.name_bn, nameEn: m.name_en, date: m.date,
        farmGate: toTaka(m.farm_gate), retail: toTaka(m.retail), source: m.source,
      })),
    });
  });

  // ---- Syndicate alerts ----
  r.get('/alerts', (req, res) => {
    const status = req.query.status === 'resolved' ? 'resolved' : 'open';
    const rows = db.prepare(`
      SELECT a.*, c.name_bn, c.name_en FROM alerts a LEFT JOIN crops c ON c.id = a.crop_id
      WHERE a.status = ? ORDER BY a.id DESC LIMIT 100`).all(status);
    res.json({
      alerts: rows.map(a => ({
        id: a.id, kind: a.kind, cropId: a.crop_id, cropBn: a.name_bn, cropEn: a.name_en, district: a.district,
        details: a.details ? JSON.parse(a.details) : null, status: a.status, createdAt: a.created_at,
      })),
    });
  });

  r.post('/alerts/:id/resolve', (req, res) => {
    const result = db.prepare(`
      UPDATE alerts SET status = 'resolved', resolved_by = ?, resolved_at = datetime('now') WHERE id = ? AND status = 'open'`)
      .run(req.user.id, Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: 'not_found' });
    audit(db, req.user.id, 'alert_resolve', { alertId: Number(req.params.id), note: req.body.note || undefined });
    res.json({ ok: true });
  });

  // ---- Reviews: admin can hide abusive ones (kept for the record, not deleted) ----
  r.get('/reviews', (_req, res) => {
    const rows = db.prepare(`
      SELECT r.*, b.name AS buyer_name, f.name AS farmer_name, c.name_bn
      FROM reviews r JOIN users b ON b.id = r.buyer_id JOIN users f ON f.id = r.farmer_id
      JOIN order_items i ON i.id = r.order_item_id JOIN crops c ON c.id = i.crop_id
      ORDER BY r.id DESC LIMIT 200`).all();
    res.json({
      reviews: rows.map(r => ({
        id: r.id, orderId: r.order_id, rating: r.rating, comment: r.comment, hidden: Boolean(r.hidden),
        buyer: r.buyer_name, farmer: r.farmer_name, cropBn: r.name_bn, createdAt: r.created_at,
      })),
    });
  });

  r.post('/reviews/:id/hide', (req, res) => {
    const hidden = req.body.hidden === false ? 0 : 1;
    const result = db.prepare('UPDATE reviews SET hidden = ? WHERE id = ?').run(hidden, Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: 'not_found' });
    audit(db, req.user.id, hidden ? 'review_hide' : 'review_show', { reviewId: Number(req.params.id) });
    res.json({ ok: true });
  });

  // ---- SMS: try farmer SMS commands without a gateway, and read the log ----
  r.post('/sms-sim', async (req, res) => {
    const phone = String(req.body.phone || '').trim();
    if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'invalid_phone' });
    res.json(await handleSms(db, phone, req.body.text));
  });

  r.get('/sms-log', (_req, res) => {
    const rows = db.prepare('SELECT * FROM sms_log ORDER BY id DESC LIMIT 100').all();
    res.json({ log: rows.map(l => ({ id: l.id, phone: l.phone, text: l.text, reply: l.reply, ok: Boolean(l.ok), createdAt: l.created_at })) });
  });

  r.get('/audit', (_req, res) => {
    const rows = db.prepare(`
      SELECT a.*, u.name AS user_name, u.role AS user_role
      FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 100`).all();
    res.json({
      entries: rows.map(a => ({
        id: a.id, action: a.action, user: a.user_name, role: a.user_role,
        details: a.details ? JSON.parse(a.details) : null, createdAt: a.created_at,
      })),
    });
  });

  return r;
}

function readCrop(b) {
  const name_bn = typeof b.name_bn === 'string' ? b.name_bn.trim().slice(0, 40) : '';
  const name_en = typeof b.name_en === 'string' ? b.name_en.trim().slice(0, 40) : '';
  if (!name_bn || !name_en) return { error: 'invalid_name' };
  if (!CATEGORIES.includes(b.category)) return { error: 'invalid_category' };
  const nums = ['farm_gate_ref', 'retail_ref', 'band_min', 'band_max'].map(k => toPaisa(b[k]));
  if (nums.some(n => !Number.isInteger(n) || n <= 0)) return { error: 'invalid_price' };
  const [farm_gate_ref, retail_ref, band_min, band_max] = nums;
  if (band_min > band_max) return { error: 'band_min_above_max' };
  if (farm_gate_ref > retail_ref) return { error: 'farm_gate_above_retail' };
  const max_kg_per_day = Number(b.max_kg_per_day);
  if (!Number.isInteger(max_kg_per_day) || max_kg_per_day < 1 || max_kg_per_day > 1000) return { error: 'invalid_limit' };
  return { name_bn, name_en, category: b.category, farm_gate_ref, retail_ref, band_min, band_max, max_kg_per_day };
}

function sendCrop(db, res, id, status, extra = {}) {
  const s = getSettings(db);
  const c = db.prepare('SELECT * FROM crops WHERE id = ?').get(id);
  res.status(status).json({ crop: { ...cropOut(c, s), warnings: bandWarnings(c, s) }, ...extra });
}
