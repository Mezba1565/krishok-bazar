// Phase 3 features: reviews from delivered buyers only, SMS commands for farmers, demand forecast.
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seed, DEMO_USERS } from '../src/seed.js';
import { outbox } from '../src/sms.js';
import { holt, forecast } from '../src/forecast.js';
import { findCrop } from '../src/smsCommands.js';
import { localPhone } from '../src/routes/sms.js';

let server, base, db;
before(async () => {
  db = openDb(':memory:');
  seed(db);
  server = createApp(db).listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

function client(headers = {}) {
  let cookie = '';
  return async (path, { method = 'GET', body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...headers, ...(cookie && { cookie }), 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}',
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}
async function login(who) {
  const c = client();
  assert.equal((await c('/auth/login', { method: 'POST', body: DEMO_USERS[who] })).status, 200, who);
  return c;
}

test('only the buyer of a delivered line can review it, once; admin can hide a review', async () => {
  const buyer = await login('buyer');
  const admin = await login('admin');
  const { orders } = (await buyer('/orders')).body;
  const delivered = orders.find(o => o.status === 'delivered');
  const open = orders.find(o => o.status !== 'delivered');
  const item = delivered.items[0];
  const farmerId = db.prepare('SELECT farmer_id FROM order_items WHERE id = ?').get(item.id).farmer_id;
  const before = (await client()(`/farmers/${farmerId}`)).body;

  assert.equal((await buyer(`/orders/${open.id}/reviews`, { method: 'POST', body: { item_id: open.items[0].id, rating: 5 } })).body.error, 'not_delivered');
  assert.equal((await buyer(`/orders/${delivered.id}/reviews`, { method: 'POST', body: { item_id: item.id, rating: 9 } })).body.error, 'invalid_rating');
  const ok = await buyer(`/orders/${delivered.id}/reviews`, { method: 'POST', body: { item_id: item.id, rating: 4, comment: 'Taja chilo' } });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.order.items.find(i => i.id === item.id).review, { rating: 4, comment: 'Taja chilo' });
  assert.equal((await buyer(`/orders/${delivered.id}/reviews`, { method: 'POST', body: { item_id: item.id, rating: 1 } })).status, 409);

  // Someone else's order cannot be reviewed.
  const other = client();
  await other('/auth/login', { method: 'POST', body: { phone: '01900000011', password: 'demo1234' } });
  assert.equal((await other(`/orders/${delivered.id}/reviews`, { method: 'POST', body: { item_id: item.id, rating: 1 } })).status, 404);

  // The rating shows on the farmer's products and public profile.
  const prof = (await client()(`/farmers/${farmerId}`)).body;
  assert.equal(prof.reviewCount, before.reviewCount + 1);
  assert.equal(prof.reviews[0].buyer, 'তানভীর');
  assert.equal(prof.reviews[0].comment, 'Taja chilo');
  const p = (await client()('/products')).body.products.find(x => x.farmer.id === farmerId);
  assert.equal(p.farmer.rating, prof.rating);
  assert.equal(p.farmer.reviews, prof.reviewCount);

  const rv = (await admin('/admin/reviews')).body.reviews.find(r => r.comment === 'Taja chilo');
  await admin(`/admin/reviews/${rv.id}/hide`, { method: 'POST', body: { hidden: true } });
  assert.equal((await client()(`/farmers/${farmerId}`)).body.reviewCount, before.reviewCount);
});

test('farmer SMS commands: list, price inside the band, stock, stop, my, rate, in English or Bangla', async () => {
  const admin = await login('admin');
  const sms = text => admin('/admin/sms-sim', { method: 'POST', body: { phone: '01800000001', text } });

  const listed = (await sms('LIST tomato 50 40')).body;
  assert.equal(listed.ok, true, listed.reply);
  const id = Number(listed.reply.match(/ID (\d+)/)[1]);
  assert.match(listed.reply, /Kreta dibe Tk/);
  assert.ok(outbox.at(-1).text === listed.reply, 'reply goes back by SMS');

  const bn = (await sms('বিক্রি কাঁচা মরিচ ১০ ৬০')).body;
  assert.equal(bn.ok, true, bn.reply);
  assert.match(bn.reply, /Green chilli 10kg Tk60/);

  const high = (await sms(`PRICE ${id} 90`)).body;
  assert.equal(high.ok, false);
  assert.match(high.reply, /Tk30-50/);
  assert.equal((await sms(`দাম ${id} ৪৫`)).body.ok, true);
  assert.equal(db.prepare('SELECT price FROM products WHERE id = ?').get(id).price, 4500);

  assert.equal((await sms(`STOCK ${id} 30`)).body.ok, true);
  assert.equal(db.prepare('SELECT quantity_kg FROM products WHERE id = ?').get(id).quantity_kg, 30);
  assert.equal((await sms(`STOP ${id}`)).body.ok, true);
  assert.equal(db.prepare('SELECT status FROM products WHERE id = ?').get(id).status, 'paused');
  assert.match((await sms('MY')).body.reply, /ID \d+ /);
  assert.match((await sms('RATE potato')).body.reply, /Potato: apnar dam Tk18-Tk30/);
  assert.match((await sms('LIST xyz 5 10')).body.reply, /paoa jayni/);
  assert.equal((await sms('hello')).body.ok, false);

  // Another farmer's listing cannot be changed by SMS.
  const other = (await admin('/admin/sms-sim', { method: 'POST', body: { phone: '01800000002', text: `STOCK ${id} 1` } })).body;
  assert.equal(other.ok, false);

  // A number with no farmer account gets a polite no.
  assert.equal((await admin('/admin/sms-sim', { method: 'POST', body: { phone: '01999999999', text: 'MY' } })).body.ok, false);
  assert.ok((await admin('/admin/sms-log')).body.log.length >= 10);
});

test('SMS webhook needs the shared secret', async () => {
  delete process.env.SMS_INBOUND_SECRET;
  assert.equal((await client()('/sms/inbound', { method: 'POST', body: { from: '8801800000001', text: 'MY' } })).status, 503);
  process.env.SMS_INBOUND_SECRET = 's3cret-value';
  assert.equal((await client({ 'x-sms-secret': 'wrong' })('/sms/inbound', { method: 'POST', body: { from: '8801800000001', text: 'MY' } })).status, 401);
  const ok = await client({ 'x-sms-secret': 's3cret-value' })('/sms/inbound', { method: 'POST', body: { from: '+8801800000001', text: 'MY' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  delete process.env.SMS_INBOUND_SECRET;
  assert.equal(localPhone('+880 1800-000001'), '01800000001');
});

test('crop names match in English, Bangla, without spaces, or by a unique start', () => {
  assert.equal(findCrop(db, 'TOMATO').name_en, 'Tomato');
  assert.equal(findCrop(db, 'টমেটো').name_en, 'Tomato');
  assert.equal(findCrop(db, 'greenchilli').name_en, 'Green chilli');
  assert.equal(findCrop(db, 'caul').name_en, 'Cauliflower');
  assert.equal(findCrop(db, 'po'), null); // too short
});

test('demand forecast follows the trend and compares it with listed stock', async () => {
  assert.equal(holt([10, 10, 10, 10]), 10);
  assert.ok(holt([10, 20, 30, 40]) > 40, 'a rising series forecasts higher');
  assert.ok(holt([40, 30, 20, 10]) < 10, 'a falling series forecasts lower');
  assert.equal(holt([5, 2, 0, 0, 0, 0]), 0, 'never below zero');

  const { crops, weeks } = (await client()('/forecast')).body;
  assert.equal(weeks, 8);
  const tomato = crops.find(c => c.nameEn === 'Tomato');
  assert.equal(tomato.history.length, 8);
  assert.equal(tomato.confidence, 'good');
  assert.ok(tomato.forecastKg > tomato.history[0], 'tomato demand is rising in the demo data');
  assert.ok(['short', 'balanced', 'surplus'].includes(tomato.signal));
  const rows = forecast(db);
  assert.ok(rows.some(c => c.confidence === 'none' && c.signal === 'unknown'), 'crops without history say so');
});
