// Phase 2 pilot features: phone OTP, escrow payments, hub check, delivery code, payouts, market prices, alerts.
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seed, DEMO_USERS } from '../src/seed.js';
import { outbox } from '../src/sms.js';
import { suggestBand, parseCsv } from '../src/marketPrices.js';
import { breakdown } from '../src/pricing.js';

let server, base, db;
before(async () => {
  db = openDb(':memory:');
  seed(db);
  server = createApp(db).listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

function client() {
  let cookie = '';
  return async (path, { method = 'GET', body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(cookie && { cookie }), 'content-type': 'application/json' },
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
const product = async (c, q) => (await c(`/products?q=${encodeURIComponent(q)}`)).body.products[0];

test('a new buyer must verify the phone by SMS code before ordering', async () => {
  const c = client();
  const reg = await c('/auth/register', { method: 'POST', body: { role: 'buyer', name: 'Nadia', phone: '01955555555', password: 'secret1', district: 'Dhaka' } });
  assert.equal(reg.body.user.phoneVerified, false);
  const p = await product(c, 'Pumpkin');
  const blocked = await c('/orders', { method: 'POST', body: { delivery_address: 'Mohammadpur, Dhaka', items: [{ product_id: p.id, qty_kg: 1 }] } });
  assert.equal(blocked.body.error, 'phone_not_verified');

  const sent = await c('/auth/otp/send', { method: 'POST' });
  assert.match(sent.body.devCode, /^\d{6}$/);
  assert.ok(outbox.at(-1).text.includes(sent.body.devCode));
  assert.equal((await c('/auth/otp/send', { method: 'POST' })).body.error, 'otp_wait');
  const wrong = await c('/auth/otp/verify', { method: 'POST', body: { code: '000000' === sent.body.devCode ? '111111' : '000000' } });
  assert.equal(wrong.body.error, 'otp_wrong');
  assert.equal((await c('/auth/otp/verify', { method: 'POST', body: { code: sent.body.devCode } })).status, 200);
  assert.equal((await c('/auth/me')).body.user.phoneVerified, true);
  const ok = await c('/orders', { method: 'POST', body: { delivery_address: 'Mohammadpur, Dhaka', items: [{ product_id: p.id, qty_kg: 1 }] } });
  assert.equal(ok.status, 201);
  assert.match(ok.body.order.deliveryCode, /^\d{4}$/);
  assert.ok(outbox.at(-1).text.includes(ok.body.order.deliveryCode), 'delivery code sent by SMS');
});

test('escrow: prepaid order is held, cannot be confirmed unpaid, and is refunded when cancelled', async () => {
  const buyer = await login('buyer');
  const admin = await login('admin');
  const p = await product(buyer, 'Cauliflower');
  const r = await buyer('/orders', { method: 'POST', body: { delivery_address: 'Gulshan, Dhaka', payment_method: 'bkash', items: [{ product_id: p.id, qty_kg: 2 }] } });
  assert.equal(r.status, 201);
  assert.equal(r.body.order.paymentStatus, 'unpaid');
  assert.match(r.body.payment.redirect, /^\/pay\?payment=\d+$/);
  assert.equal((await admin(`/admin/orders/${r.body.order.id}/status`, { method: 'POST', body: { status: 'confirmed' } })).body.error, 'not_paid');

  const paid = await buyer(`/payments/${r.body.payment.paymentId}/sandbox`, { method: 'POST', body: { outcome: 'success' } });
  assert.equal(paid.body.status, 'held');
  assert.ok((await admin('/admin/stats')).body.heldInEscrow > 0);

  const cancel = await buyer(`/orders/${r.body.order.id}/cancel`, { method: 'POST' });
  assert.equal(cancel.body.order.paymentStatus, 'refunded');
  assert.equal(cancel.body.order.refundTotal, r.body.order.total);
  assert.equal((await buyer(`/payments/${r.body.payment.paymentId}`)).body.payment.status, 'refunded');
});

test('hub: district agent checks only own district; short weight is refunded; farmer paid on accepted kg', async () => {
  const buyer = await login('buyer');
  const admin = await login('admin');
  const bogura = await login('bogura_agent');
  const agent = await login('agent');
  // Potato from Bogura (Abdul Karim) and Tomato from Jashore, prepaid by Nagad.
  const potato = (await buyer('/products?q=Potato')).body.products.find(x => x.farmer.district === 'Bogura');
  const tomato = (await buyer('/products?q=Tomato')).body.products.find(x => x.farmer.district === 'Jashore');
  const r = await buyer('/orders', { method: 'POST', body: { delivery_address: 'Uttara, Dhaka', payment_method: 'nagad', items: [{ product_id: potato.id, qty_kg: 10 }, { product_id: tomato.id, qty_kg: 4 }] } });
  await buyer(`/payments/${r.body.payment.paymentId}/sandbox`, { method: 'POST', body: { outcome: 'success' } });
  const orderId = r.body.order.id;
  await admin(`/admin/orders/${orderId}/status`, { method: 'POST', body: { status: 'confirmed' } });

  const mine = (await bogura('/hub/pickups')).body;
  assert.equal(mine.hubDistrict, 'Bogura');
  assert.ok(mine.pickups.every(g => g.farmer.district === 'Bogura'));
  const potatoLine = r.body.order.items.find(i => i.productId === potato.id);
  const tomatoLine = r.body.order.items.find(i => i.productId === tomato.id);
  assert.equal((await bogura(`/hub/items/${tomatoLine.id}/check`, { method: 'POST', body: { accepted_kg: 4 } })).body.error, 'other_district');

  assert.equal((await bogura(`/hub/items/${potatoLine.id}/check`, { method: 'POST', body: { accepted_kg: 8 } })).body.error, 'note_required');
  const c1 = await bogura(`/hub/items/${potatoLine.id}/check`, { method: 'POST', body: { accepted_kg: 8, note: '2 kg pocha' } });
  assert.equal(c1.body.orderPickedUp, false);
  const c2 = await agent(`/hub/items/${tomatoLine.id}/check`, { method: 'POST', body: { accepted_kg: 4 } });
  assert.equal(c2.body.orderPickedUp, true);
  assert.equal(c2.body.order.status, 'picked_up');
  assert.ok(c2.body.order.finalTotal < c2.body.order.total);

  // Delivery: district agent cannot, wrong code fails, right code delivers.
  assert.equal((await bogura(`/hub/orders/${orderId}/deliver`, { method: 'POST', body: { code: '0000' } })).body.error, 'other_district');
  const code = (await buyer('/orders')).body.orders.find(o => o.id === orderId).deliveryCode;
  const wrongCode = code === '0000' ? '1111' : '0000';
  assert.equal((await agent(`/hub/orders/${orderId}/deliver`, { method: 'POST', body: { code: wrongCode } })).body.error, 'wrong_delivery_code');
  // Typed on a Bangla keyboard: ০-৯ count as 0-9.
  const bnCode = code.replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[d]);
  const done = await agent(`/hub/orders/${orderId}/deliver`, { method: 'POST', body: { code: bnCode } });
  assert.equal(done.body.order.status, 'delivered');
  assert.equal(done.body.order.paymentStatus, 'paid');
  const expectedRefund = Math.round((done.body.order.total - done.body.order.finalTotal) * 100) / 100;
  assert.equal(done.body.order.refundTotal, expectedRefund);
  assert.equal((await buyer('/orders')).body.orders.find(o => o.id === orderId).deliveryCode, undefined, 'code hidden after delivery');

  // Payout for the potato farmer is for 8 kg, not 10.
  const payouts = (await admin('/admin/payouts')).body.payouts.filter(p => p.orderId === orderId);
  assert.equal(payouts.length, 2);
  const potatoPayout = payouts.find(p => p.farmer.district === 'Bogura');
  assert.equal(potatoPayout.amount, potato.price.farmerPrice * 8);
  assert.equal((await admin(`/admin/payouts/${potatoPayout.id}/pay`, { method: 'POST', body: { method: 'bkash', reference: 'TX123' } })).status, 200);
  const farmer = await login('farmer');
  const sum = (await farmer('/farmer/summary')).body;
  assert.ok(sum.paidOut >= potatoPayout.amount);
  assert.ok((await farmer('/farmer/payouts')).body.payouts.some(p => p.id === potatoPayout.id && p.status === 'paid'));
});

test('market prices: CSV import updates reference prices and suggests a band that beats retail', async () => {
  const admin = await login('admin');
  const csv = 'date,crop,farm_gate,retail\n2026-12-14,Tomato,36,70\n2026-12-14,Unknown crop,10,20\nbad,Potato,1,2\n2026-12-14,Potato,25,20';
  const r = await admin('/admin/market-prices/import', { method: 'POST', body: { csv } });
  assert.equal(r.body.imported, 1);
  assert.deepEqual(r.body.errors.map(e => e.error).sort(), ['bad_date', 'farm_gate_above_retail', 'unknown_crop']);
  const s = r.body.suggestions[0];
  assert.equal(s.nameEn, 'Tomato');
  assert.equal(s.retail, 70);
  const crops = (await admin('/admin/crops')).body.crops;
  assert.equal(crops.find(c => c.nameEn === 'Tomato').farmGateRef, 36);
  assert.equal(parseCsv('crop,price\nx,1').errors[0].error, 'bad_header');

  const settings = { platformFeePct: 5, logisticsPerKg: 600 };
  const band = suggestBand(3600, 7000, settings);
  assert.ok(breakdown(band.band_max, settings).unitPrice <= 7000 * 0.9);
  assert.ok(band.band_min <= 3600 && band.band_min >= 3200);
});

test('alerts: three farmers in one district raising a crop 15%+ in a day raise a syndicate alert', async () => {
  const admin = await login('admin');
  const onion = (await admin('/admin/crops')).body.crops.find(c => c.nameEn === 'Onion');
  const before = (await admin('/admin/alerts')).body.alerts.length;
  const prices = [];
  for (const [i, phone] of ['01811110001', '01811110002', '01811110003'].entries()) {
    const f = client();
    const reg = await f('/auth/register', { method: 'POST', body: { role: 'farmer', name: `Farmer ${i}`, phone, password: 'secret1', district: 'Faridpur', nid_last4: '1234' } });
    await admin(`/admin/farmers/${reg.body.user.id}/verify`, { method: 'POST', body: { verified: true } });
    const made = await f('/farmer/products', { method: 'POST', body: { crop_id: onion.id, price: onion.bandMin, quantity_kg: 100 } });
    const raised = await f(`/farmer/products/${made.body.product.id}`, { method: 'PATCH', body: { price: Math.min(onion.bandMax, onion.bandMin * 1.2) } });
    assert.equal(raised.status, 200);
    prices.push(raised.body.product.price.farmerPrice);
  }
  const alerts = (await admin('/admin/alerts')).body.alerts;
  assert.equal(alerts.length, before + 1);
  const a = alerts.find(x => x.kind === 'coordinated_rise' && x.district === 'Faridpur');
  assert.equal(a.details.farmers, 3);
  assert.equal((await admin(`/admin/alerts/${a.id}/resolve`, { method: 'POST', body: { note: 'checked' } })).status, 200);
  assert.equal((await admin('/admin/alerts')).body.alerts.some(x => x.id === a.id), false);
});

test('admin creates a hub agent who can log in and only sees the hub page data', async () => {
  const admin = await login('admin');
  const r = await admin('/admin/agents', { method: 'POST', body: { name: 'Jessore hub', phone: '01622222222', password: 'secret1', hub_district: 'Jashore' } });
  assert.equal(r.status, 201);
  const a = client();
  assert.equal((await a('/auth/login', { method: 'POST', body: { phone: '01622222222', password: 'secret1' } })).status, 200);
  assert.equal((await a('/hub/pickups')).body.hubDistrict, 'Jashore');
  assert.equal((await a('/admin/stats')).status, 403);
  assert.equal((await a('/orders')).status, 403);
});
