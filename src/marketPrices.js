// Daily market prices (DAM style) imported as CSV: date,crop,farm_gate,retail (taka per kg).
// The latest row per crop becomes its reference price, and a fair band is suggested from it.
import { breakdown, toPaisa, toTaka } from './pricing.js';

export function parseCsv(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return { rows: [], errors: [{ line: 0, error: 'empty' }] };
  const head = lines[0].toLowerCase().split(',').map(s => s.trim());
  const col = name => head.indexOf(name);
  const need = ['date', 'crop', 'farm_gate', 'retail'];
  if (need.some(n => col(n) < 0)) return { rows: [], errors: [{ line: 1, error: 'bad_header', expected: need.join(',') }] };
  const rows = [], errors = [];
  lines.slice(1).forEach((line, n) => {
    const cells = line.split(',').map(s => s.trim().replace(/^"|"$/g, ''));
    const row = {
      line: n + 2, date: cells[col('date')], crop: cells[col('crop')],
      farmGate: toPaisa(cells[col('farm_gate')]), retail: toPaisa(cells[col('retail')]),
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date || '')) errors.push({ line: row.line, error: 'bad_date' });
    else if (!row.crop) errors.push({ line: row.line, error: 'no_crop' });
    else if (!(row.farmGate > 0) || !(row.retail > 0)) errors.push({ line: row.line, error: 'bad_price' });
    else if (row.farmGate > row.retail) errors.push({ line: row.line, error: 'farm_gate_above_retail' });
    else rows.push(row);
  });
  return { rows, errors };
}

// Floor: 90% of the farm-gate price. Ceiling: the highest farmer price whose buyer price stays
// at or below 90% of retail (so buyers always save at least 10%). Rounded to 50 paisa.
export function suggestBand(farmGate, retail, settings) {
  const min = Math.round((farmGate * 0.9) / 50) * 50;
  let max = Math.floor(((retail * 0.9 - settings.logisticsPerKg) / (1 + settings.platformFeePct / 100)) / 50) * 50;
  while (max > 0 && breakdown(max, settings).unitPrice > retail * 0.9) max -= 50;
  return { band_min: Math.max(50, min), band_max: Math.max(Math.max(50, min), max) };
}

export function importPrices(db, csv, settings) {
  const { rows, errors } = parseCsv(csv);
  const crops = db.prepare('SELECT * FROM crops').all();
  const find = name => crops.find(c => c.name_en.toLowerCase() === name.toLowerCase() || c.name_bn === name);
  const put = db.prepare(`
    INSERT INTO market_prices (crop_id, date, farm_gate, retail, source) VALUES (?, ?, ?, ?, 'DAM')
    ON CONFLICT(crop_id, date) DO UPDATE SET farm_gate = excluded.farm_gate, retail = excluded.retail`);
  let imported = 0;
  const touched = new Set();
  for (const r of rows) {
    const crop = find(r.crop);
    if (!crop) { errors.push({ line: r.line, error: 'unknown_crop', crop: r.crop }); continue; }
    put.run(crop.id, r.date, r.farmGate, r.retail);
    touched.add(crop.id);
    imported += 1;
  }
  const latest = db.prepare('SELECT * FROM market_prices WHERE crop_id = ? ORDER BY date DESC LIMIT 1');
  const update = db.prepare(`UPDATE crops SET farm_gate_ref = ?, retail_ref = ?, updated_at = datetime('now') WHERE id = ?`);
  const suggestions = [];
  for (const id of touched) {
    const m = latest.get(id);
    update.run(m.farm_gate, m.retail, id);
    const c = crops.find(x => x.id === id);
    const s = suggestBand(m.farm_gate, m.retail, settings);
    suggestions.push({
      cropId: id, nameBn: c.name_bn, nameEn: c.name_en, date: m.date,
      farmGate: toTaka(m.farm_gate), retail: toTaka(m.retail),
      currentMin: toTaka(c.band_min), currentMax: toTaka(c.band_max),
      suggestedMin: toTaka(s.band_min), suggestedMax: toTaka(s.band_max),
      changed: s.band_min !== c.band_min || s.band_max !== c.band_max,
    });
  }
  return { imported, errors, suggestions };
}
