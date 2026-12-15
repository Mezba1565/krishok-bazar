// Demo data: crops with fair price bands, an admin, farmers, a buyer, listings and a few orders.
// Reference prices here are DEMO values for testing. Phase 2 replaces them with DAM's daily market prices.
//   node src/seed.js --reset   -> delete the database file and seed again
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openDb, getSettings, audit } from './db.js';
import { hashPassword } from './auth.js';
import { breakdown, toPaisa } from './pricing.js';
import { lineParts } from './serialize.js';
import { randomCode } from './otp.js';

// [name_bn, name_en, category, farm gate, Dhaka retail, band min, band max, max kg per buyer per day] (taka/kg)
const CROPS = [
  ['টমেটো', 'Tomato', 'vegetable', 35, 70, 30, 50, 10],
  ['আলু', 'Potato', 'vegetable', 22, 40, 18, 30, 20],
  ['পেঁয়াজ', 'Onion', 'spice', 60, 100, 50, 75, 10],
  ['কাঁচা মরিচ', 'Green chilli', 'spice', 50, 120, 45, 80, 3],
  ['লাউ', 'Bottle gourd', 'vegetable', 20, 45, 16, 30, 10],
  ['বেগুন', 'Brinjal', 'vegetable', 30, 70, 25, 45, 10],
  ['ফুলকপি', 'Cauliflower', 'vegetable', 25, 55, 20, 38, 10],
  ['মিষ্টি কুমড়া', 'Pumpkin', 'vegetable', 18, 40, 15, 28, 15],
  ['লাল শাক', 'Red amaranth', 'leafy', 20, 50, 16, 30, 5],
  ['পেয়ারা', 'Guava', 'fruit', 40, 80, 35, 55, 10],
  ['আম (হিমসাগর)', 'Mango (Himsagar)', 'fruit', 60, 120, 50, 85, 20],
  ['মিনিকেট চাল', 'Miniket rice', 'grain', 55, 78, 50, 65, 25],
];

export const DEMO_PASSWORD = 'demo1234';
export const DEMO_USERS = {
  admin: { phone: '01700000000', password: 'admin1234' },
  farmer: { phone: '01800000001', password: DEMO_PASSWORD },
  buyer: { phone: '01900000001', password: DEMO_PASSWORD },
  agent: { phone: '01600000000', password: DEMO_PASSWORD },
  bogura_agent: { phone: '01600000001', password: DEMO_PASSWORD },
};

const FARMERS = [
  // name, phone, district, verified
  ['আব্দুল করিম', '01800000001', 'Bogura', 1],
  ['রহিমা খাতুন', '01800000002', 'Jashore', 1],
  ['মোঃ সেলিম মিয়া', '01800000003', 'Rajshahi', 1],
  ['নুরজাহান বেগম', '01800000004', 'Mymensingh', 1],
  ['হাসেম মিয়া', '01800000005', 'Tangail', 1],
  ['জসিম উদ্দিন', '01800000006', 'Cumilla', 0],
];

// farmer index, crop name_en, farmer price (taka/kg), stock kg, days since harvest, note
const LISTINGS = [
  [0, 'Potato', 26, 800, 3, 'কোল্ড স্টোরেজ ছাড়া, সরাসরি ক্ষেত থেকে'],
  [0, 'Pumpkin', 22, 300, 1, null],
  [0, 'Red amaranth', 24, 40, 0, 'আজ সকালে তোলা'],
  [1, 'Tomato', 42, 250, 1, 'বিষমুক্ত, জৈব সার'],
  [1, 'Cauliflower', 32, 180, 2, null],
  [1, 'Green chilli', 65, 60, 0, null],
  [2, 'Mango (Himsagar)', 75, 500, 2, 'রাজশাহীর বাগান থেকে, কার্বাইড মুক্ত'],
  [2, 'Guava', 48, 120, 1, null],
  [2, 'Onion', 68, 400, 10, 'দেশি পেঁয়াজ'],
  [3, 'Miniket rice', 60, 1500, 20, null],
  [3, 'Brinjal', 36, 150, 1, null],
  [4, 'Bottle gourd', 22, 200, 1, 'টাঙ্গাইলের লাউ'],
  [4, 'Tomato', 40, 150, 2, null],
  [5, 'Potato', 25, 600, 4, null],
];

export function seed(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return false;
  const settings = getSettings(db);
  db.exec('BEGIN');
  try {
    const crop = db.prepare(`
      INSERT INTO crops (name_bn, name_en, category, farm_gate_ref, retail_ref, band_min, band_max, max_kg_per_day)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const cropIds = {};
    for (const [bn, en, cat, fg, rt, mn, mx, lim] of CROPS) {
      cropIds[en] = Number(crop.run(bn, en, cat, toPaisa(fg), toPaisa(rt), toPaisa(mn), toPaisa(mx), lim).lastInsertRowid);
    }

    const user = db.prepare(`
      INSERT INTO users (role, name, phone, password_hash, district, address, nid_last4, verified, phone_verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`);
    user.run('admin', 'Krishok Bazar Admin', DEMO_USERS.admin.phone, hashPassword(DEMO_USERS.admin.password), 'Dhaka', null, null, 1);
    const farmerHash = hashPassword(DEMO_PASSWORD);
    const farmerIds = FARMERS.map(([name, phone, district, verified], i) =>
      Number(user.run('farmer', name, phone, farmerHash, district, null, String(1000 + i * 1111).slice(-4), verified).lastInsertRowid));
    const buyerId = Number(user.run('buyer', 'তানভীর আহমেদ', DEMO_USERS.buyer.phone, farmerHash, 'Dhaka',
      'বাসা ১২, রোড ৫, ধানমন্ডি, ঢাকা', null, 1).lastInsertRowid);
    const agent = db.prepare(`
      INSERT INTO users (role, name, phone, password_hash, district, verified, phone_verified, hub_district)
      VALUES ('agent', ?, ?, ?, ?, 1, 1, ?)`);
    const agentId = Number(agent.run('রাসেল (হাব ও ডেলিভারি)', DEMO_USERS.agent.phone, farmerHash, 'Dhaka', null).lastInsertRowid);
    agent.run('মিজান (বগুড়া হাব)', DEMO_USERS.bogura_agent.phone, farmerHash, 'Bogura', 'Bogura');

    const product = db.prepare(`
      INSERT INTO products (farmer_id, crop_id, price, quantity_kg, harvest_date, district, description, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', ?))`);
    const productIds = LISTINGS.map(([f, en, price, qty, age, note], i) => {
      const harvest = new Date(Date.now() - age * 864e5).toISOString().slice(0, 10);
      const id = Number(product.run(farmerIds[f], cropIds[en], toPaisa(price), qty, harvest, FARMERS[f][2], note,
        `-${(LISTINGS.length - i) * 7} minutes`).lastInsertRowid);
      db.prepare('INSERT INTO price_history (product_id, farmer_id, crop_id, district, old_price, new_price, changed_at) VALUES (?, ?, ?, ?, NULL, ?, datetime(\'now\', \'-3 days\'))')
        .run(id, farmerIds[f], cropIds[en], FARMERS[f][2], toPaisa(price));
      return id;
    });

    // A few past orders so the dashboards show real numbers.
    const orders = [
      { status: 'delivered', age: '-6 days', lines: [[0, 5], [3, 3], [11, 2]] },
      { status: 'delivered', age: '-4 days', lines: [[6, 5], [9, 10]] },
      { status: 'delivered', age: '-2 days', lines: [[1, 4], [4, 2], [5, 1]] },
      { status: 'confirmed', age: '-1 day', lines: [[7, 2], [10, 3]] },
      { status: 'pending', age: '-2 hours', lines: [[12, 2], [2, 1]] },
    ];
    const getP = db.prepare('SELECT * FROM products WHERE id = ?');
    const insO = db.prepare(`
      INSERT INTO orders (buyer_id, status, delivery_address, farmer_total, logistics_total, fee_total, total, created_at, updated_at,
        payment_status, delivery_code, final_total, delivered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', ?), datetime('now', ?), ?, ?, ?, ?)`);
    const insI = db.prepare(`
      INSERT INTO order_items (order_id, product_id, farmer_id, crop_id, qty_kg, farmer_price, logistics, fee, unit_price,
        accepted_kg, checked_at, checked_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insPayout = db.prepare(`
      INSERT INTO payouts (farmer_id, order_id, amount, status, method, reference, created_at, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?), ?)`);
    // Older history first, so order numbers follow the dates.
    seedHistory(db, { settings, productIds, agentId, farmerHash, getP, insO, insI, insPayout });
    let deliveredCount = 0;
    const take = db.prepare('UPDATE products SET quantity_kg = quantity_kg - ? WHERE id = ?');
    for (const o of orders) {
      const lines = o.lines.map(([pi, kg]) => {
        const p = getP.get(productIds[pi]);
        const b = breakdown(p.price, settings);
        return { p, kg, farmer_price: b.farmerPrice, logistics: b.logistics, fee: b.fee, unit_price: b.unitPrice, qty_kg: kg };
      });
      const t = lines.map(lineParts).reduce((a, x) => ({
        farmer: a.farmer + x.farmer, logistics: a.logistics + x.logistics, fee: a.fee + x.fee, total: a.total + x.total,
      }), { farmer: 0, logistics: 0, fee: 0, total: 0 });
      const done = o.status === 'delivered';
      const id = insO.run(buyerId, o.status, 'বাসা ১২, রোড ৫, ধানমন্ডি, ঢাকা', t.farmer, t.logistics, t.fee, t.total, o.age, o.age,
        done ? 'paid' : 'cod_due', randomCode(4), done ? t.total : null, done ? new Date().toISOString() : null).lastInsertRowid;
      const owed = new Map();
      for (const l of lines) {
        insI.run(id, l.p.id, l.p.farmer_id, l.p.crop_id, l.kg, l.farmer_price, l.logistics, l.fee, l.unit_price,
          done ? l.kg : null, done ? new Date().toISOString() : null, done ? agentId : null);
        take.run(l.kg, l.p.id);
        owed.set(l.p.farmer_id, (owed.get(l.p.farmer_id) || 0) + lineParts(l).farmer);
      }
      if (done) {
        deliveredCount += 1;
        const paid = deliveredCount < 3; // the newest delivered order is still owed to its farmers
        for (const [farmerId, amount] of owed) {
          insPayout.run(farmerId, id, amount, paid ? 'paid' : 'pending', paid ? 'bkash' : null, paid ? `BK${id}${farmerId}` : null,
            o.age, paid ? new Date().toISOString() : null);
        }
      }
    }
    audit(db, null, 'seed', { crops: CROPS.length, farmers: FARMERS.length, listings: LISTINGS.length });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return true;
}

// Eight weeks of past delivered orders from other city buyers, so the demand forecast has data.
// [crop name_en, kg in the oldest week, weekly growth]. Numbers are made up for the demo.
const HISTORY = [
  ['Potato', 40, 0.06], ['Tomato', 22, 0.12], ['Onion', 34, -0.05], ['Green chilli', 5, 0.18],
  ['Brinjal', 12, 0], ['Cauliflower', 9, 0.1], ['Miniket rice', 60, 0.02], ['Guava', 8, -0.08],
];
const HISTORY_BUYERS = [['সাবরিনা ইসলাম', '01900000011', 'বাসা ৭, সেক্টর ৪, উত্তরা, ঢাকা'], ['রফিকুল হক', '01900000012', 'মিরপুর ১০, ঢাকা']];

const REVIEWS = [
  [5, 'একদম তাজা, বাজারের চেয়ে অনেক ভালো'], [4, 'ভালো ছিল, ওজন ঠিক ছিল'], [5, null], [4, 'দাম কম, মান ভালো'],
  [3, 'কয়েকটা একটু নরম ছিল'], [5, 'আবার নেব'], [4, null], [5, 'কৃষক ভাইকে ধন্যবাদ'],
];

function seedHistory(db, { settings, productIds, agentId, farmerHash, getP, insO, insI, insPayout }) {
  let reviewCount = 0;
  const buyers = HISTORY_BUYERS.map(([name, phone, address]) => ({
    address,
    id: Number(db.prepare(`
      INSERT INTO users (role, name, phone, password_hash, district, address, verified, phone_verified)
      VALUES ('buyer', ?, ?, ?, 'Dhaka', ?, 1, 1)`).run(name, phone, farmerHash, address).lastInsertRowid),
  }));
  const byCrop = new Map();
  for (const id of productIds) {
    const p = getP.get(id);
    const c = db.prepare('SELECT name_en FROM crops WHERE id = ?').get(p.crop_id).name_en;
    if (!byCrop.has(c)) byCrop.set(c, p);
  }
  for (let week = 8; week >= 1; week--) {
    const k = 8 - week; // 0 = oldest
    buyers.forEach((b, bi) => {
      const lines = [];
      HISTORY.forEach(([crop, base, growth], ci) => {
        const p = byCrop.get(crop);
        if (!p) return;
        const wobble = 1 + 0.12 * Math.sin(k * 1.7 + ci * 2.3 + bi); // steady pattern, not random
        const kg = Math.max(1, Math.round((base * (1 + growth) ** k * wobble) / buyers.length));
        const bd = breakdown(p.price, settings);
        lines.push({ p, kg, qty_kg: kg, farmer_price: bd.farmerPrice, logistics: bd.logistics, fee: bd.fee, unit_price: bd.unitPrice });
      });
      const t = lines.map(lineParts).reduce((a, x) => ({
        farmer: a.farmer + x.farmer, logistics: a.logistics + x.logistics, fee: a.fee + x.fee, total: a.total + x.total,
      }), { farmer: 0, logistics: 0, fee: 0, total: 0 });
      const age = `-${week * 7 - bi * 2 - 1} days`;
      const when = db.prepare('SELECT datetime(\'now\', ?) AS t').get(age).t;
      const id = insO.run(b.id, 'delivered', b.address, t.farmer, t.logistics, t.fee, t.total, age, age,
        'paid', randomCode(4), t.total, when).lastInsertRowid;
      const owed = new Map();
      lines.forEach((l, li) => {
        const itemId = insI.run(id, l.p.id, l.p.farmer_id, l.p.crop_id, l.kg, l.farmer_price, l.logistics, l.fee, l.unit_price, l.kg, when, agentId).lastInsertRowid;
        owed.set(l.p.farmer_id, (owed.get(l.p.farmer_id) || 0) + lineParts(l).farmer);
        // Some buyers leave a review after delivery.
        const n = reviewCount++;
        if ((week + li + bi) % 3 === 0) {
          const [rating, comment] = REVIEWS[(n * 5 + week + bi) % REVIEWS.length];
          db.prepare(`INSERT INTO reviews (order_item_id, order_id, buyer_id, farmer_id, rating, comment, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`).run(itemId, id, b.id, l.p.farmer_id, rating, comment, when);
        }
      });
      for (const [farmerId, amount] of owed) insPayout.run(farmerId, id, amount, 'paid', 'bkash', `BK${id}${farmerId}`, age, when);
    });
  }
}

// CLI: node src/seed.js [--reset]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.DB_FILE || 'data/krishok-bazar.db';
  if (process.argv.includes('--reset')) {
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  }
  const db = openDb(file);
  console.log(seed(db) ? `Demo data seeded into ${file}` : `${file} already has data (use --reset to start over)`);
  db.close();
}
