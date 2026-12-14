// Syndicate warning signs, checked whenever a listing's price is set or changed.
//  coordinated_rise: 3+ different farmers in one district raised the same crop's price by 15%+ within 24 hours.
//  cap_cluster:      4+ active listings of a crop and 80%+ of them sit at the top of the fair band.
import { toTaka } from './pricing.js';

export const RISE_PCT = 15;
export const RISE_FARMERS = 3;
export const CLUSTER_MIN = 4;
export const CLUSTER_SHARE = 0.8;

export function recordPrice(db, product, oldPrice) {
  db.prepare(`INSERT INTO price_history (product_id, farmer_id, crop_id, district, old_price, new_price) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(product.id, product.farmer_id, product.crop_id, product.district, oldPrice ?? null, product.price);
  return detect(db, product.crop_id, product.district);
}

function openAlert(db, kind, cropId, district) {
  return db.prepare(`SELECT 1 FROM alerts WHERE kind = ? AND crop_id = ? AND COALESCE(district, '') = ? AND status = 'open'`)
    .get(kind, cropId, district || '');
}

function raise(db, kind, cropId, district, details) {
  if (openAlert(db, kind, cropId, district)) return null;
  const { lastInsertRowid } = db.prepare('INSERT INTO alerts (kind, crop_id, district, details) VALUES (?, ?, ?, ?)')
    .run(kind, cropId, district || null, JSON.stringify(details));
  return Number(lastInsertRowid);
}

export function detect(db, cropId, district) {
  const raised = [];
  const risers = db.prepare(`
    SELECT h.farmer_id, MAX((h.new_price - h.old_price) * 100.0 / h.old_price) AS pct, MAX(h.new_price) AS price
    FROM price_history h
    WHERE h.crop_id = ? AND h.district = ? AND h.old_price IS NOT NULL AND h.new_price > h.old_price
      AND h.changed_at >= datetime('now', '-1 day')
    GROUP BY h.farmer_id HAVING pct >= ?`).all(cropId, district, RISE_PCT);
  if (risers.length >= RISE_FARMERS) {
    const id = raise(db, 'coordinated_rise', cropId, district, {
      farmers: risers.length, maxRisePct: Math.round(Math.max(...risers.map(r => r.pct))),
      prices: risers.map(r => toTaka(r.price)),
    });
    if (id) raised.push(id);
  }

  const c = db.prepare(`
    SELECT COUNT(*) AS n, SUM(CASE WHEN p.price >= c.band_max THEN 1 ELSE 0 END) AS at_cap, c.band_max
    FROM products p JOIN crops c ON c.id = p.crop_id
    WHERE p.crop_id = ? AND p.status = 'active' AND p.quantity_kg > 0`).get(cropId);
  if (c.n >= CLUSTER_MIN && c.at_cap / c.n >= CLUSTER_SHARE) {
    const id = raise(db, 'cap_cluster', cropId, null, { listings: c.n, atCap: c.at_cap, bandMax: toTaka(c.band_max) });
    if (id) raised.push(id);
  }
  return raised;
}
