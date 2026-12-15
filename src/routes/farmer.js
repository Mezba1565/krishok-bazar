// Farmer endpoints: own listings, orders that include the farmer's produce, earnings.
import { Router } from 'express';
import { requireRole } from '../auth.js';
import { getSettings } from '../db.js';
import { toPaisa, toTaka } from '../pricing.js';
import { productOut, PRODUCT_SELECT, lineParts, effective } from '../serialize.js';
import { createListing, updateListing } from '../listings.js';

export default function farmerRoutes(db) {
  const r = Router();
  r.use(requireRole('farmer'));

  r.get('/products', (req, res) => {
    const s = getSettings(db);
    const rows = db.prepare(`${PRODUCT_SELECT} WHERE p.farmer_id = ? ORDER BY p.id DESC`).all(req.user.id);
    res.json({ products: rows.map(p => productOut(p, s)), verified: Boolean(req.user.verified) });
  });

  r.post('/products', (req, res) => {
    const product = createListing(db, req.user, {
      cropId: req.body.crop_id, price: toPaisa(req.body.price), quantityKg: req.body.quantity_kg,
      harvestDate: req.body.harvest_date, description: req.body.description,
    });
    res.status(201).json({ product });
  });

  r.patch('/products/:id', (req, res) => {
    const changes = {
      price: req.body.price !== undefined ? toPaisa(req.body.price) : undefined,
      quantityKg: req.body.quantity_kg,
      status: req.body.status,
      description: req.body.description,
    };
    res.json({ product: updateListing(db, req.user, req.params.id, changes) });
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
        acceptedKg: i.accepted_kg ?? null,
        qualityNote: i.quality_note || null,
        farmerPrice: toTaka(i.farmer_price),
        earning: toTaka(lineParts(effective(i)).farmer),
      })),
    });
  });

  r.get('/summary', (req, res) => {
    const rows = db.prepare(`
      SELECT i.*, o.status FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE i.farmer_id = ? AND o.status != 'cancelled'`).all(req.user.id);
    let earned = 0, pending = 0, kg = 0;
    for (const i of rows) {
      const line = effective(i);
      const earn = lineParts(line).farmer;
      if (i.status === 'delivered') { earned += earn; kg += line.qty_kg; } else pending += earn;
    }
    const paidOut = db.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM payouts WHERE farmer_id = ? AND status = 'paid'")
      .get(req.user.id).s;
    const listings = db.prepare("SELECT COUNT(*) AS n FROM products WHERE farmer_id = ? AND status = 'active' AND quantity_kg > 0")
      .get(req.user.id).n;
    res.json({
      earned: toTaka(earned),
      paidOut: toTaka(paidOut),
      dueToYou: toTaka(earned - paidOut),
      pending: toTaka(pending),
      kgDelivered: Math.round(kg * 10) / 10,
      activeListings: listings,
      verified: Boolean(req.user.verified),
      phoneVerified: Boolean(req.user.phone_verified),
      ...ratingOf(db, req.user.id),
      farmerId: req.user.id,
    });
  });

  r.get('/payouts', (req, res) => {
    const rows = db.prepare('SELECT * FROM payouts WHERE farmer_id = ? ORDER BY id DESC LIMIT 100').all(req.user.id);
    res.json({
      payouts: rows.map(p => ({
        id: p.id, orderId: p.order_id, amount: toTaka(p.amount), status: p.status, method: p.method,
        reference: p.reference, createdAt: p.created_at, paidAt: p.paid_at,
      })),
    });
  });

  return r;
}

function ratingOf(db, farmerId) {
  const r = db.prepare('SELECT ROUND(AVG(rating), 1) AS avg, COUNT(*) AS n FROM reviews WHERE farmer_id = ? AND hidden = 0').get(farmerId);
  return { rating: r.avg, reviewCount: r.n };
}
