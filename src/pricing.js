// Fair price engine. Pure functions only (no database), so the rules are easy to test and audit.
// All amounts are integer paisa per kg unless said otherwise.

export const toPaisa = taka => Math.round(Number(taka) * 100);
export const toTaka = paisa => Math.round(paisa) / 100;

// Is the farmer's price inside the crop's fair price band?
// The band stops gouging (too high) and also stops buyers or agents squeezing farmers (too low).
export function checkBand(price, crop) {
  if (!Number.isInteger(price) || price <= 0) {
    return { ok: false, reason: 'invalid_price' };
  }
  if (price < crop.band_min) return { ok: false, reason: 'below_band', min: crop.band_min, max: crop.band_max };
  if (price > crop.band_max) return { ok: false, reason: 'above_band', min: crop.band_min, max: crop.band_max };
  return { ok: true, min: crop.band_min, max: crop.band_max };
}

// Where every taka of the buyer's price goes, per kg.
export function breakdown(farmerPrice, settings) {
  const fee = Math.round((farmerPrice * settings.platformFeePct) / 100);
  const logistics = settings.logisticsPerKg;
  const unitPrice = farmerPrice + logistics + fee;
  return {
    farmerPrice,
    logistics,
    fee,
    unitPrice,
    farmerSharePct: Math.round((farmerPrice / unitPrice) * 1000) / 10,
  };
}

// How the price compares with the reference market (positive = good).
export function fairness(farmerPrice, unitPrice, crop) {
  return {
    buyerSaves: crop.retail_ref - unitPrice,             // vs city retail price
    farmerGains: farmerPrice - crop.farm_gate_ref,       // vs what a middleman pays at the farm gate
    retailRef: crop.retail_ref,
    farmGateRef: crop.farm_gate_ref,
  };
}

// Anti-hoarding: one buyer may take at most crop.max_kg_per_day of a crop in any 24 hours.
// alreadyKg = what this buyer ordered of this crop in the last 24h (cancelled orders excluded).
export function checkDailyLimit(requestedKg, alreadyKg, crop) {
  const left = Math.max(0, crop.max_kg_per_day - alreadyKg);
  return requestedKg <= left
    ? { ok: true, left }
    : { ok: false, reason: 'daily_limit', limit: crop.max_kg_per_day, left };
}

// Can the band ever give a buyer a price below retail? Used to warn admins when they set a band.
export function bandWarnings(crop, settings) {
  const warnings = [];
  const top = breakdown(crop.band_max, settings).unitPrice;
  if (top >= crop.retail_ref) warnings.push('band_max_not_below_retail');
  // A floor far below the farm-gate price lets buyers squeeze farmers; allow 20% room.
  if (crop.band_min < crop.farm_gate_ref * 0.8) warnings.push('band_min_below_farm_gate');
  return warnings;
}

// Quantities are in kg with at most one decimal (e.g. 0.5 kg).
export function normaliseKg(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 10) / 10 || null;
}
