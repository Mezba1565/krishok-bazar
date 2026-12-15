// Shared helpers for every page: API calls, safe DOM building, Bangla formatting, header, cart.

// Navigation goes through `nav` so the same pages can also run as a one-page demo (see demo/).
export const nav = {
  go(url) { location.href = url; },
  query() { return new URLSearchParams(location.search); },
  path() { return location.pathname; },
};
export const go = url => nav.go(url);
export const query = () => nav.query();

// Each page module ends with page(init): it runs at once on a normal page; the demo router runs it instead.
export function page(init) {
  if (!globalThis.KB_DEMO) { installable(); init(); }
  return init;
}

// ---- Installable app (PWA): service worker + an "install" button when the browser offers it ----
let installEvent = null;
let installSetUp = false;
function installable() {
  if (installSetUp) return;
  installSetUp = true;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* site still works without it */ });
  globalThis.addEventListener?.('beforeinstallprompt', e => {
    e.preventDefault();
    installEvent = e;
    document.getElementById('install-app')?.classList.remove('hidden');
  });
  globalThis.addEventListener?.('appinstalled', () => {
    installEvent = null;
    document.getElementById('install-app')?.classList.add('hidden');
  });
}

function installButton() {
  return h('button', {
    class: `btn ghost small${installEvent ? '' : ' hidden'}`, id: 'install-app', title: 'ফোনে অ্যাপ হিসেবে রাখুন',
    onclick: async () => {
      if (!installEvent) return;
      installEvent.prompt();
      await installEvent.userChoice.catch(() => null);
      installEvent = null;
      document.getElementById('install-app')?.classList.add('hidden');
    },
  }, '📲 অ্যাপ');
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : method !== 'GET' ? '{}' : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'server_error');
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

// h('div', { class: 'x', onclick: fn }, 'text', child) — builds DOM without innerHTML, so user text is never parsed as HTML.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = sel => document.querySelector(sel);

const bnNum = new Intl.NumberFormat('bn-BD', { maximumFractionDigits: 2 });
export const num = n => bnNum.format(n);
// "★★★★☆" for a 1-5 rating (rounded to the nearest star).
export const stars = r => '★'.repeat(Math.round(r)) + '☆'.repeat(5 - Math.round(r));
export const taka = n => `৳${bnNum.format(n)}`;
export const kg = n => `${bnNum.format(n)} কেজি`;
export function date(s) {
  if (!s) return '';
  const d = new Date(s.includes('T') || s.length === 10 ? s : `${s.replace(' ', 'T')}Z`);
  return d.toLocaleDateString('bn-BD', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const CATEGORY = { vegetable: 'সবজি', fruit: 'ফল', grain: 'চাল-ডাল', spice: 'মসলা', leafy: 'শাক' };
export const STATUS = {
  pending: 'অপেক্ষমাণ', confirmed: 'নিশ্চিত', picked_up: 'হাবে পৌঁছেছে', delivered: 'ডেলিভারি হয়েছে', cancelled: 'বাতিল',
};
export const STATUS_STEPS = ['pending', 'confirmed', 'picked_up', 'delivered'];
export const PAYMENT = {
  cod_due: 'ক্যাশ অন ডেলিভারি', unpaid: 'পেমেন্ট বাকি', held: 'এসক্রোতে জমা', paid: 'পরিশোধিত',
  refunded: 'ফেরত দেওয়া হয়েছে', cancelled: 'বাতিল',
};
export const METHOD = { cod: 'ক্যাশ অন ডেলিভারি', bkash: 'বিকাশ', nagad: 'নগদ', bank: 'ব্যাংক', cash: 'নগদ টাকা' };

// Four-step progress bar for an order.
export function timeline(status) {
  const reached = STATUS_STEPS.indexOf(status);
  return h('div', { class: 'timeline', 'aria-label': STATUS[status] },
    STATUS_STEPS.map((s, i) => h('span', { class: status !== 'cancelled' && i <= reached ? 'on' : null, title: STATUS[s] })));
}

let districtCache = null;
export async function districts() {
  if (!districtCache) districtCache = (await api('/auth/districts')).districts;
  return districtCache;
}
export const districtBn = (map, key) => (map && map[key]) || key || '';

// Error code from the API -> a Bangla sentence.
export function errMsg(err) {
  const d = err.data || {};
  const m = {
    login_required: 'আগে লগইন করুন।',
    forbidden: 'এই কাজের অনুমতি আপনার নেই।',
    wrong_credentials: 'ফোন নম্বর বা পাসওয়ার্ড ভুল।',
    too_many_attempts: 'অনেকবার চেষ্টা হয়েছে, ১৫ মিনিট পরে আবার চেষ্টা করুন।',
    phone_taken: 'এই ফোন নম্বরে আগেই অ্যাকাউন্ট আছে।',
    invalid_phone: 'সঠিক মোবাইল নম্বর দিন (যেমন 017XXXXXXXX)।',
    weak_password: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।',
    invalid_name: 'নাম লিখুন।',
    invalid_district: 'জেলা বেছে নিন।',
    invalid_nid: 'NID-এর শেষ ৪টি সংখ্যা দিন।',
    invalid_role: 'কৃষক না ক্রেতা, বেছে নিন।',
    below_band: `দাম ন্যায্য সীমার নিচে। এই ফসলের দাম ${taka(d.min)} থেকে ${taka(d.max)} প্রতি কেজির মধ্যে রাখুন।`,
    above_band: `দাম ন্যায্য সীমার উপরে। এই ফসলের দাম ${taka(d.min)} থেকে ${taka(d.max)} প্রতি কেজির মধ্যে রাখুন।`,
    invalid_price: 'সঠিক দাম দিন।',
    invalid_quantity: 'সঠিক পরিমাণ (কেজি) দিন।',
    invalid_crop: 'ফসল বেছে নিন।',
    invalid_date: 'সঠিক তারিখ দিন।',
    invalid_address: 'ডেলিভারির পুরো ঠিকানা লিখুন।',
    invalid_items: 'কার্টে কিছু নেই।',
    product_unavailable: 'একটি পণ্য এখন আর পাওয়া যাচ্ছে না। কার্ট থেকে সরিয়ে আবার চেষ্টা করুন।',
    not_enough_stock: `পর্যাপ্ত মজুদ নেই${d.available !== undefined ? ` (আছে ${kg(d.available)})` : ''}।`,
    daily_limit: `মজুদদারি ঠেকাতে একজন ক্রেতা ২৪ ঘণ্টায় এই ফসল সর্বোচ্চ ${kg(d.limit)} কিনতে পারেন। আপনি আর ${kg(d.left)} নিতে পারবেন।`,
    cannot_cancel: 'শুধু অপেক্ষমাণ অর্ডার বাতিল করা যায়।',
    phone_not_verified: 'অর্ডার দেওয়ার আগে মোবাইল নম্বর যাচাই করুন।',
    otp_wait: 'একটু পরে আবার কোড চান (৬০ সেকেন্ড)।',
    otp_wrong: `কোড মেলেনি। আর ${num(d.left ?? 0)} বার চেষ্টা করতে পারবেন।`,
    otp_expired: 'কোডের মেয়াদ শেষ, নতুন কোড চান।',
    otp_locked: 'অনেকবার ভুল হয়েছে, নতুন কোড চান।',
    not_paid: 'আগাম পেমেন্ট হয়নি, তাই অর্ডার নিশ্চিত করা যাবে না।',
    not_payable: 'এই অর্ডারে এখন পেমেন্ট করা যাবে না।',
    payment_done: 'এই পেমেন্ট আগেই শেষ হয়েছে।',
    invalid_payment_method: 'পেমেন্টের মাধ্যম বেছে নিন।',
    other_district: 'এটা অন্য জেলার হাবের কাজ।',
    order_not_confirmed: 'অর্ডার এখনো নিশ্চিত হয়নি।',
    already_checked: 'এই লাইন আগেই যাচাই হয়েছে।',
    invalid_accepted: `গ্রহণ করা কেজি ০ থেকে ${num(d.max ?? 0)}-এর মধ্যে দিন।`,
    note_required: 'কম নিলে কারণ লিখুন (যেমন: ২ কেজি পচা)।',
    not_ready_for_delivery: 'অর্ডার এখনো হাব থেকে বের হয়নি।',
    wrong_delivery_code: 'ডেলিভারি কোড মেলেনি। ক্রেতার কাছ থেকে সঠিক কোড নিন।',
    invalid_csv: 'CSV ফাইল ঠিক নেই।',
    bad_transition: 'এই অবস্থা থেকে ওই ধাপে যাওয়া যায় না।',
    band_min_above_max: 'সর্বনিম্ন দাম সর্বোচ্চ দামের চেয়ে বেশি হতে পারে না।',
    farm_gate_above_retail: 'মাঠের দাম খুচরা দামের চেয়ে বেশি হতে পারে না।',
    crop_exists: 'এই ফসল আগেই আছে।',
    invalid_limit: 'দৈনিক সীমা ১ থেকে ১০০০ কেজির মধ্যে দিন।',
    invalid_category: 'ধরন বেছে নিন।',
    not_delivered: 'ডেলিভারি হওয়ার পর রিভিউ দেওয়া যায়।',
    invalid_rating: '১ থেকে ৫ তারা বেছে নিন।',
    already_reviewed: 'এই পণ্যের রিভিউ আগেই দিয়েছেন।',
    nothing_delivered: 'এই পণ্য হাবে নেওয়া হয়নি, তাই রিভিউ দেওয়া যাবে না।',
  };
  return m[err.message] || 'কিছু একটা সমস্যা হয়েছে, আবার চেষ্টা করুন।';
}

export function toast(text, kind = 'ok') {
  const t = h('div', { class: `toast ${kind}`, role: 'status' }, text);
  document.querySelectorAll('.toast').forEach(old => old.remove()); // one at a time, newest wins
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
}

// ---- Cart (kept in localStorage; prices are always re-checked by the server) ----
const CART_KEY = 'kb_cart';
export const cart = {
  read() {
    try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; } catch { return []; }
  },
  write(items) {
    localStorage.setItem(CART_KEY, JSON.stringify(items));
    document.dispatchEvent(new CustomEvent('cart-change'));
  },
  add(product, qty) {
    const items = cart.read();
    const found = items.find(i => i.productId === product.id);
    if (found) found.qty = Math.round((found.qty + qty) * 10) / 10;
    else {
      items.push({
        productId: product.id, qty, nameBn: product.crop.nameBn, farmer: product.farmer.name,
        unitPrice: product.price.unitPrice, farmerPrice: product.price.farmerPrice,
        logistics: product.price.logistics, fee: product.price.fee,
      });
    }
    cart.write(items);
  },
  clear() { cart.write([]); },
  count() { return cart.read().length; },
};

// ---- Header ----
let current;
export async function me() {
  if (current === undefined) current = (await api('/auth/me')).user;
  return current;
}

let cartListening = false;
export async function header(active) {
  current = undefined; // always ask the server who is logged in
  const user = await me().catch(() => null);
  const links = [['/', 'বাজার', 'market']];
  if (user?.role === 'buyer') links.push(['/orders', 'আমার অর্ডার', 'orders']);
  if (user?.role === 'farmer') links.push(['/farmer', 'কৃষক ড্যাশবোর্ড', 'farmer']);
  if (user?.role === 'agent' || user?.role === 'admin') links.push(['/hub', 'হাব ও ডেলিভারি', 'hub']);
  if (user?.role === 'admin') links.push(['/admin', 'অ্যাডমিন', 'admin']);
  links.push(['/about', 'কীভাবে কাজ করে', 'about']);

  const roleBn = { farmer: 'কৃষক', buyer: 'ক্রেতা', admin: 'অ্যাডমিন', agent: 'হাব এজেন্ট' };
  const right = user
    ? [
      h('span', { class: 'who' }, `${user.name} (${roleBn[user.role]})`),
      h('button', {
        class: 'btn ghost small',
        onclick: async () => { await api('/auth/logout', { method: 'POST' }); go('/'); },
      }, 'লগআউট'),
    ]
    : [h('a', { class: 'btn ghost small', href: '/login' }, 'লগইন'), h('a', { class: 'btn small', href: '/register' }, 'রেজিস্টার')];

  if (!user || user.role === 'buyer') {
    const count = h('span', { class: 'cart-count', id: 'cart-count' }, num(cart.count()));
    right.unshift(h('button', { class: 'btn ghost small cart-btn', id: 'open-cart', 'aria-label': 'কার্ট' }, '🛒 কার্ট', count));
    if (!cartListening) {
      cartListening = true;
      document.addEventListener('cart-change', () => {
        const el = document.getElementById('cart-count');
        if (el) el.textContent = num(cart.count());
      });
    }
  }

  const bar = h('div', { class: 'bar' },
    h('a', { class: 'brand', href: '/' }, h('span', { class: 'brand-mark' }, 'কৃ'), 'কৃষক বাজার'),
    h('nav', { class: 'nav' }, links.map(([href, text, key]) => h('a', { href, class: key === active ? 'active' : null }, text))),
    h('div', { class: 'userbox' }, installButton(), right));
  document.querySelector('.site-header').replaceChildren(bar);

  const cartBtn = document.getElementById('open-cart');
  if (cartBtn) {
    cartBtn.addEventListener('click', () => {
      if (['/', '/index.html'].includes(nav.path())) document.dispatchEvent(new Event('open-cart'));
      else go('/?cart=1');
    });
  }
  return user;
}

// Send people who are not allowed on a page back to login.
export async function guard(role, active) {
  const user = await header(active);
  if (!user) { go(`/login?next=${encodeURIComponent(nav.path())}`); return null; }
  if (role && user.role !== role) { go('/'); return null; }
  return user;
}
