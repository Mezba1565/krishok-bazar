import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown, checkBand, checkDailyLimit, fairness, bandWarnings, normaliseKg, toPaisa } from '../src/pricing.js';

const settings = { platformFeePct: 5, logisticsPerKg: 600 };
const tomato = { band_min: 3000, band_max: 5000, retail_ref: 7000, farm_gate_ref: 3500, max_kg_per_day: 10 };

test('breakdown: buyer price = farmer + logistics + fee, and parts add up', () => {
  const b = breakdown(4000, settings);
  assert.equal(b.fee, 200);
  assert.equal(b.logistics, 600);
  assert.equal(b.unitPrice, 4800);
  assert.equal(b.farmerPrice + b.logistics + b.fee, b.unitPrice);
  assert.equal(b.farmerSharePct, 83.3);
});

test('band: accepts inside, rejects above and below', () => {
  assert.equal(checkBand(4000, tomato).ok, true);
  assert.equal(checkBand(3000, tomato).ok, true);
  assert.equal(checkBand(5000, tomato).ok, true);
  assert.equal(checkBand(5001, tomato).reason, 'above_band');
  assert.equal(checkBand(2999, tomato).reason, 'below_band');
  assert.equal(checkBand(0, tomato).reason, 'invalid_price');
  assert.equal(checkBand(NaN, tomato).reason, 'invalid_price');
});

test('fairness: buyer saves vs retail, farmer gains vs farm gate', () => {
  const f = fairness(4000, 4800, tomato);
  assert.equal(f.buyerSaves, 2200);
  assert.equal(f.farmerGains, 500);
});

test('daily limit stops one buyer hoarding a crop', () => {
  assert.deepEqual(checkDailyLimit(4, 6, tomato), { ok: true, left: 4 });
  const no = checkDailyLimit(5, 6, tomato);
  assert.equal(no.ok, false);
  assert.equal(no.left, 4);
  assert.equal(checkDailyLimit(1, 12, tomato).left, 0);
});

test('band warnings flag bands that cannot beat retail', () => {
  assert.deepEqual(bandWarnings(tomato, settings), []);
  assert.ok(bandWarnings({ ...tomato, band_max: 6500 }, settings).includes('band_max_not_below_retail'));
  assert.ok(bandWarnings({ ...tomato, band_min: 2000 }, settings).includes('band_min_below_farm_gate'));
});

test('quantities and money parse safely', () => {
  assert.equal(normaliseKg('2.55'), 2.6);
  assert.equal(normaliseKg(-1), null);
  assert.equal(normaliseKg('abc'), null);
  assert.equal(normaliseKg(0.01), null);
  assert.equal(toPaisa('42.5'), 4250);
  assert.equal(toPaisa(0.1 + 0.2), 30);
});
