// End-to-end API tests on an in-memory database with the demo data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seed, DEMO_USERS } from '../src/seed.js';

let server, base, db;

before(async () => {
  db = openDb(':memory:');
  seed(db);
  server = createApp(db).listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

// Tiny client that keeps its own session cookie.
function client() {
  let cookie = '';
  return async (path, { method = 'GET', body, raw } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(cookie && { cookie }), ...(raw ? {} : { 'content-type': 'application/json' }) },
      body: raw ?? (body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}'),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}

async function login(role) {
  const c = client();
  const r = await c('/auth/login', { method: 'POST', body: DEMO_USERS[role] });
  assert.equal(r.status, 200, `login ${role}`);
  return c;
}

test('public: only verified farmers are listed, with a breakdown', async () => {
  const r = await client()('/products');
  assert.equal(r.status, 200);
  assert.ok(r.body.products.length > 5);
  assert.ok(r.body.products.every(p => p.farmer.verified));
  const p = r.body.products[0].price;
  assert.equal(Math.round((p.farmerPrice + p.logistics + p.fee) * 100), Math.round(p.unitPrice * 100));
  assert.ok(r.body.products.every(x => x.price.unitPrice < x.price.retailRef), 'every listing beats retail');
});

test('auth: wrong password is refused, register validates input', async () => {
  const c = client();
  assert.equal((await c('/auth/login', { method: 'POST', body: { phone: DEMO_USERS.buyer.phone, password: 'nope' } })).status, 401);
  assert.equal((await c('/auth/register', { method: 'POST', body: { role: 'admin', name: 'X', phone: '01711111111', password: 'secret1', district: 'Dhaka' } })).body.error, 'invalid_role');
  assert.equal((await c('/auth/register', { method: 'POST', body: { role: 'farmer', name: 'Karim', phone: '01711111111', password: 'secret1', district: 'Dhaka' } })).body.error, 'invalid_nid');
  assert.equal((await c('/auth/register', { method: 'POST', body: { role: 'buyer', name: 'Rina', phone: '12345', password: 'secret1', district: 'Dhaka' } })).body.error, 'invalid_phone');
});

test('writes must be JSON (CSRF guard)', async () => {
  const c = await login('buyer');
  const r = await c('/orders', { method: 'POST', raw: 'delivery_address=x' });
  assert.equal(r.status, 415);
});

test('roles: buyer cannot use admin or farmer endpoints', async () => {
  const c = await login('buyer');
  assert.equal((await c('/admin/stats')).status, 403);
  assert.equal((await c('/farmer/products')).status, 403);
  assert.equal((await client()('/orders')).status, 401);
});

test('farmer: price outside the fair band is refused', async () => {
  const c = await login('farmer');
  const crops = (await c('/crops')).body.crops;
  const tomato = crops.find(x => x.nameEn === 'Tomato');
  const high = await c('/farmer/products', { method: 'POST', body: { crop_id: tomato.id, price: tomato.bandMax + 1, quantity_kg: 50 } });
  assert.equal(high.status, 400);
  assert.equal(high.body.error, 'above_band');
  const low = await c('/farmer/products', { method: 'POST', body: { crop_id: tomato.id, price: tomato.bandMin - 1, quantity_kg: 50 } });
  assert.equal(low.body.error, 'below_band');
  const ok = await c('/farmer/products', { method: 'POST', body: { crop_id: tomato.id, price: tomato.bandMin + 5, quantity_kg: 50, harvest_date: '2026-12-10' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.product.price.farmerPrice, tomato.bandMin + 5);
});

test('new farmer is hidden until an admin verifies them', async () => {
  const f = client();
  const reg = await f('/auth/register', { method: 'POST', body: { role: 'farmer', name: 'নতুন কৃষক', phone: '01812345678', password: 'secret1', district: 'Pabna', nid_last4: '4321' } });
  assert.equal(reg.status, 201);
  const crop = (await f('/crops')).body.crops.find(x => x.nameEn === 'Onion');
  const made = await f('/farmer/products', { method: 'POST', body: { crop_id: crop.id, price: crop.bandMin, quantity_kg: 100 } });
  const id = made.body.product.id;
  assert.equal((await client()(`/products/${id}`)).status, 404);

  const admin = await login('admin');
  assert.equal((await admin(`/admin/farmers/${reg.body.user.id}/verify`, { method: 'POST', body: { verified: true } })).status, 200);
  assert.equal((await client()(`/products/${id}`)).status, 200);
});

test('order: stock moves, totals add up, daily limit blocks hoarding, cancel restocks', async () => {
  const buyer = await login('buyer');
  const products = (await buyer('/products?q=Green')).body.products;
  const chilli = products[0];
  assert.equal(chilli.crop.maxKgPerDay, 3);

  const order = await buyer('/orders', { method: 'POST', body: { delivery_address: 'Mirpur 10, Dhaka', items: [{ product_id: chilli.id, qty_kg: 2 }] } });
  assert.equal(order.status, 201);
  const o = order.body.order;
  assert.equal(o.status, 'pending');
  assert.equal(Math.round((o.farmerTotal + o.logisticsTotal + o.feeTotal) * 100), Math.round(o.total * 100));
  assert.equal(o.items[0].unitPrice, chilli.price.unitPrice);
  const after1 = (await buyer(`/products/${chilli.id}`)).body.product;
  assert.equal(after1.quantityKg, chilli.quantityKg - 2);

  const over = await buyer('/orders', { method: 'POST', body: { delivery_address: 'Mirpur 10, Dhaka', items: [{ product_id: chilli.id, qty_kg: 1.5 }] } });
  assert.equal(over.status, 400);
  assert.equal(over.body.error, 'daily_limit');
  assert.equal(over.body.left, 1);

  const cancel = await buyer(`/orders/${o.id}/cancel`, { method: 'POST' });
  assert.equal(cancel.body.order.status, 'cancelled');
  assert.equal((await buyer(`/products/${chilli.id}`)).body.product.quantityKg, chilli.quantityKg);
  // Cancelled orders no longer count toward the limit.
  assert.equal((await buyer('/orders', { method: 'POST', body: { delivery_address: 'Mirpur 10, Dhaka', items: [{ product_id: chilli.id, qty_kg: 3 }] } })).status, 201);
});

test('order: cannot buy more than the stock', async () => {
  const buyer = await login('buyer');
  const p = (await buyer('/products?q=Red')).body.products[0];
  const r = await buyer('/orders', { method: 'POST', body: { delivery_address: 'Uttara, Dhaka', items: [{ product_id: p.id, qty_kg: p.quantityKg + 1 }] } });
  assert.equal(r.status, 400);
  assert.ok(['not_enough_stock', 'daily_limit'].includes(r.body.error));
});

test('admin: hub flow follows the allowed steps and pays the farmer on delivery', async () => {
  const buyer = await login('buyer');
  const p = (await buyer('/products?q=Potato')).body.products[0];
  const { order } = (await buyer('/orders', { method: 'POST', body: { delivery_address: 'Banani, Dhaka', items: [{ product_id: p.id, qty_kg: 5 }] } })).body;

  const admin = await login('admin');
  assert.equal((await admin(`/admin/orders/${order.id}/status`, { method: 'POST', body: { status: 'delivered' } })).body.error, 'bad_transition');
  for (const s of ['confirmed', 'picked_up', 'delivered']) {
    const r = await admin(`/admin/orders/${order.id}/status`, { method: 'POST', body: { status: s } });
    assert.equal(r.status, 200, s);
    assert.equal(r.body.order.status, s);
  }
  assert.equal((await buyer(`/orders/${order.id}/cancel`, { method: 'POST' })).body.error, 'cannot_cancel');

  const stats = (await admin('/admin/stats')).body;
  assert.ok(stats.farmerSharePct > 70);
  const audit = (await admin('/admin/audit')).body.entries;
  assert.ok(audit.some(a => a.action === 'order_status' && a.details.orderId === order.id));
});

test('admin: narrowing a band pauses listings that fall outside it', async () => {
  const admin = await login('admin');
  const crops = (await admin('/admin/crops')).body.crops;
  const onion = crops.find(c => c.nameEn === 'Onion');
  const r = await admin(`/admin/crops/${onion.id}`, { method: 'PATCH', body: { band_max: 60 } });
  assert.equal(r.status, 200);
  assert.ok(r.body.pausedListings >= 1);
  const listed = (await client()('/products?q=Onion')).body.products;
  assert.ok(listed.every(p => p.price.farmerPrice <= 60));
  const bad = await admin(`/admin/crops/${onion.id}`, { method: 'PATCH', body: { band_min: 90, band_max: 60 } });
  assert.equal(bad.body.error, 'band_min_above_max');
});
