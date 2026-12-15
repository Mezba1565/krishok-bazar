// Demand forecast per crop for the next 7 days, from the last 8 weeks of orders.
// Method: Holt's linear exponential smoothing (level + trend) on weekly ordered kg.
// It is an estimate to help farmers plan what to harvest and list; it is shown with its data.
import { toTaka } from './pricing.js';

export const WEEKS = 8;
const ALPHA = 0.5; // how fast the level follows new weeks
const BETA = 0.3;  // how fast the trend follows

// series: oldest -> newest. Returns the next value (never below 0).
export function holt(series) {
  if (!series.length) return 0;
  if (series.length === 1) return Math.max(0, series[0]);
  let level = series[0];
  let trend = series[1] - series[0];
  for (let t = 1; t < series.length; t++) {
    const prev = level;
    level = ALPHA * series[t] + (1 - ALPHA) * (level + trend);
    trend = BETA * (level - prev) + (1 - BETA) * trend;
  }
  return Math.max(0, level + trend);
}

const round1 = n => Math.round(n * 10) / 10;

export function forecast(db, { now = new Date() } = {}) {
  const end = now.getTime();
  const weekMs = 7 * 864e5;
  const start = new Date(end - WEEKS * weekMs).toISOString().replace('T', ' ').slice(0, 19);
  // Demand = kg ordered (not cancelled), counted in the week the order was placed.
  const rows = db.prepare(`
    SELECT i.crop_id, i.qty_kg, o.created_at FROM order_items i JOIN orders o ON o.id = i.order_id
    WHERE o.status != 'cancelled' AND o.created_at >= ?`).all(start);
  const crops = db.prepare('SELECT id, name_bn, name_en, farm_gate_ref, band_max FROM crops ORDER BY name_en').all();
  const history = new Map(crops.map(c => [c.id, Array(WEEKS).fill(0)]));
  for (const r of rows) {
    const age = end - Date.parse(`${r.created_at.replace(' ', 'T')}Z`);
    const k = WEEKS - 1 - Math.floor(age / weekMs); // 0 = oldest week, WEEKS-1 = last 7 days
    if (k >= 0 && k < WEEKS && history.has(r.crop_id)) history.get(r.crop_id)[k] += r.qty_kg;
  }
  const stock = new Map(db.prepare(`
    SELECT p.crop_id, SUM(p.quantity_kg) AS kg FROM products p JOIN users u ON u.id = p.farmer_id
    WHERE p.status = 'active' AND u.verified = 1 GROUP BY p.crop_id`).all().map(s => [s.crop_id, s.kg]));

  return crops.map(c => {
    const h = history.get(c.id).map(round1);
    const weeksWithData = h.filter(v => v > 0).length;
    const last = h[WEEKS - 1];
    // Too little data for a trend: use the average of the weeks we have.
    const next = weeksWithData >= 3 ? holt(h) : h.reduce((a, b) => a + b, 0) / WEEKS;
    const stockKg = round1(stock.get(c.id) || 0);
    const forecastKg = round1(next);
    // How many weeks the listed stock lasts at the forecast demand.
    const weeksOfStock = forecastKg > 0 ? round1(stockKg / forecastKg) : null;
    let signal = 'unknown';
    if (weeksWithData >= 3) signal = weeksOfStock === null || weeksOfStock > 4 ? 'surplus' : weeksOfStock < 1 ? 'short' : 'balanced';
    return {
      cropId: c.id, nameBn: c.name_bn, nameEn: c.name_en,
      history: h, lastWeekKg: last, forecastKg,
      changePct: last > 0 ? Math.round(((forecastKg - last) / last) * 100) : null,
      stockKg, weeksOfStock, signal,
      confidence: weeksWithData >= 6 ? 'good' : weeksWithData >= 3 ? 'low' : 'none',
      bandMax: toTaka(c.band_max),
    };
  });
}
