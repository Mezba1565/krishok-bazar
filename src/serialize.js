// Turns database rows (paisa) into API objects (taka), with the price breakdown attached.
import { breakdown, fairness, toTaka } from './pricing.js';

export function cropOut(c, settings) {
  const atMax = breakdown(c.band_max, settings);
  return {
    id: c.id,
    nameBn: c.name_bn,
    nameEn: c.name_en,
    category: c.category,
    farmGateRef: toTaka(c.farm_gate_ref),
    retailRef: toTaka(c.retail_ref),
    bandMin: toTaka(c.band_min),
    bandMax: toTaka(c.band_max),
    maxKgPerDay: c.max_kg_per_day,
    buyerPriceAtBandMax: toTaka(atMax.unitPrice),
    updatedAt: c.updated_at,
  };
}

export function priceOut(farmerPrice, crop, settings) {
  const b = breakdown(farmerPrice, settings);
  const f = fairness(farmerPrice, b.unitPrice, crop);
  return {
    farmerPrice: toTaka(b.farmerPrice),
    logistics: toTaka(b.logistics),
    fee: toTaka(b.fee),
    unitPrice: toTaka(b.unitPrice),
    farmerSharePct: b.farmerSharePct,
    retailRef: toTaka(f.retailRef),
    farmGateRef: toTaka(f.farmGateRef),
    buyerSaves: toTaka(f.buyerSaves),
    farmerGains: toTaka(f.farmerGains),
  };
}

// Row from PRODUCT_SELECT below.
export function productOut(p, settings) {
  const crop = {
    band_min: p.band_min, band_max: p.band_max, retail_ref: p.retail_ref, farm_gate_ref: p.farm_gate_ref,
  };
  return {
    id: p.id,
    crop: { id: p.crop_id, nameBn: p.name_bn, nameEn: p.name_en, category: p.category, maxKgPerDay: p.max_kg_per_day },
    farmer: {
      id: p.farmer_id, name: p.farmer_name, district: p.district, verified: Boolean(p.farmer_verified),
      rating: p.farmer_rating ?? null, reviews: p.farmer_reviews ?? 0,
    },
    quantityKg: p.quantity_kg,
    harvestDate: p.harvest_date,
    description: p.description,
    status: p.status,
    price: priceOut(p.price, crop, settings),
    createdAt: p.created_at,
  };
}

export const PRODUCT_SELECT = `
  SELECT p.*, c.name_bn, c.name_en, c.category, c.band_min, c.band_max, c.retail_ref, c.farm_gate_ref,
         c.max_kg_per_day, u.name AS farmer_name, u.verified AS farmer_verified,
         (SELECT ROUND(AVG(rating), 1) FROM reviews WHERE farmer_id = p.farmer_id AND hidden = 0) AS farmer_rating,
         (SELECT COUNT(*) FROM reviews WHERE farmer_id = p.farmer_id AND hidden = 0) AS farmer_reviews
  FROM products p
  JOIN crops c ON c.id = p.crop_id
  JOIN users u ON u.id = p.farmer_id`;

// Money for one order line. Each part is rounded on its own so the parts always add up to the total.
export function lineParts(i) {
  const farmer = Math.round(i.farmer_price * i.qty_kg);
  const logistics = Math.round(i.logistics * i.qty_kg);
  const fee = Math.round(i.fee * i.qty_kg);
  return { farmer, logistics, fee, total: farmer + logistics + fee };
}

// After the hub check, money follows the accepted kg, not the ordered kg.
export const effective = i => (i.accepted_kg === null || i.accepted_kg === undefined ? i : { ...i, qty_kg: i.accepted_kg });

export function orderOut(o, items, { forBuyer = false } = {}) {
  return {
    id: o.id,
    status: o.status,
    deliveryAddress: o.delivery_address,
    paymentMethod: o.payment_method,
    farmerTotal: toTaka(o.farmer_total),
    logisticsTotal: toTaka(o.logistics_total),
    feeTotal: toTaka(o.fee_total),
    total: toTaka(o.total),
    finalTotal: o.final_total === null || o.final_total === undefined ? null : toTaka(o.final_total),
    refundTotal: toTaka(o.refund_total || 0),
    paymentStatus: o.payment_status,
    deliveryCode: forBuyer && !['delivered', 'cancelled'].includes(o.status) ? o.delivery_code : undefined,
    deliveredAt: o.delivered_at || null,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    buyer: o.buyer_name ? { name: o.buyer_name, phone: o.buyer_phone } : undefined,
    items: items.map(i => ({
      id: i.id,
      productId: i.product_id,
      cropBn: i.name_bn,
      cropEn: i.name_en,
      farmerName: i.farmer_name,
      farmerDistrict: i.farmer_district,
      qtyKg: i.qty_kg,
      farmerPrice: toTaka(i.farmer_price),
      logistics: toTaka(i.logistics),
      fee: toTaka(i.fee),
      unitPrice: toTaka(i.unit_price),
      lineTotal: toTaka(lineParts(i).total),
      acceptedKg: i.accepted_kg ?? null,
      qualityNote: i.quality_note || null,
      checked: Boolean(i.checked_at),
      farmerEarning: toTaka(lineParts(effective(i)).farmer),
      finalLineTotal: toTaka(lineParts(effective(i)).total),
      review: i.review_rating ? { rating: i.review_rating, comment: i.review_comment || null } : null,
    })),
  };
}

export const ITEM_SELECT = `
  SELECT i.*, c.name_bn, c.name_en, u.name AS farmer_name, u.district AS farmer_district,
         rv.rating AS review_rating, rv.comment AS review_comment
  FROM order_items i
  JOIN crops c ON c.id = i.crop_id
  JOIN users u ON u.id = i.farmer_id
  LEFT JOIN reviews rv ON rv.order_item_id = i.id`;

export function loadOrder(db, id, opts) {
  const o = db.prepare(`
    SELECT o.*, b.name AS buyer_name, b.phone AS buyer_phone
    FROM orders o JOIN users b ON b.id = o.buyer_id WHERE o.id = ?`).get(id);
  if (!o) return null;
  const items = db.prepare(`${ITEM_SELECT} WHERE i.order_id = ? ORDER BY i.id`).all(id);
  return orderOut(o, items, opts);
}
