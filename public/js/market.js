// Home page: impact numbers, product browsing with the price breakdown, cart and checkout.
import { api, h, $, taka, kg, num, date, CATEGORY, header, me, cart, errMsg, toast, districts, districtBn, go, query, page } from './common.js';

let districtMap = {};
let productsById = new Map();
let cartListening = false;

export default page(init);

async function init() {
  await header('market');
  districtMap = await districts();
  fillFilters();
  loadStats();
  await loadProducts();
  for (const id of ['q', 'category', 'district', 'sort']) {
    $(`#${id}`).addEventListener(id === 'q' ? 'input' : 'change', debounce(loadProducts, 250));
  }
  if (!cartListening) { cartListening = true; document.addEventListener('open-cart', openCart); }
  $('#close-cart').addEventListener('click', closeCart);
  $('#drawer-back').addEventListener('click', closeCart);
  if (query().get('cart')) openCart();
}

function fillFilters() {
  for (const [k, v] of Object.entries(CATEGORY)) $('#category').append(h('option', { value: k }, v));
  for (const [k, v] of Object.entries(districtMap)) $('#district').append(h('option', { value: k }, v));
}

async function loadStats() {
  const s = await api('/stats');
  const tiles = [
    [num(s.verifiedFarmers), 'যাচাই করা কৃষক'],
    [num(s.activeListings), 'এখন বিক্রি হচ্ছে'],
    [s.farmerSharePct === null ? '—' : `${num(s.farmerSharePct)}%`, 'ক্রেতার টাকার যত অংশ কৃষক পেয়েছেন'],
    [taka(Math.round(s.buyerSaved)), 'বাজারের চেয়ে ক্রেতারা কম দিয়েছেন'],
  ];
  $('#stats').replaceChildren(...tiles.map(([v, l]) => h('div', { class: 'stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l))));
}

async function loadProducts() {
  const params = new URLSearchParams();
  for (const id of ['q', 'category', 'district', 'sort']) if ($(`#${id}`).value) params.set(id, $(`#${id}`).value);
  const { products } = await api(`/products?${params}`);
  productsById = new Map(products.map(p => [p.id, p]));
  const grid = $('#grid');
  if (!products.length) return grid.replaceChildren(h('div', { class: 'empty' }, 'এই খোঁজে কোনো পণ্য পাওয়া যায়নি।'));
  grid.replaceChildren(...products.map(productCard));
}

function productCard(p) {
  const pr = p.price;
  const qty = h('input', { type: 'number', min: '0.5', step: '0.5', value: '1', 'aria-label': 'পরিমাণ (কেজি)' });
  const maxBuy = Math.min(p.quantityKg, p.crop.maxKgPerDay);
  qty.max = String(maxBuy);

  return h('article', { class: 'card product' },
    h('div', { class: 'top' },
      h('div', {}, h('div', { class: 'name' }, p.crop.nameBn), h('div', { class: 'en' }, p.crop.nameEn)),
      h('span', { class: 'cat' }, CATEGORY[p.crop.category] || p.crop.category)),
    h('div', { class: 'farmer-line' },
      '👨‍🌾 ', h('a', { href: `/profile?id=${p.farmer.id}`, title: 'কৃষকের প্রোফাইল ও রিভিউ' }, p.farmer.name),
      ' · ', districtBn(districtMap, p.farmer.district), ' ',
      p.farmer.verified ? h('span', { class: 'badge ok', title: 'NID ও কৃষি অফিসের তথ্য দিয়ে যাচাই করা' }, '✓ যাচাই করা কৃষক') : null,
      p.farmer.reviews ? h('a', { class: 'stars-mini', href: `/profile?id=${p.farmer.id}`, title: `${num(p.farmer.reviews)}টি রিভিউ` },
        `★ ${num(p.farmer.rating)} (${num(p.farmer.reviews)})`) : null),
    h('div', { class: 'price-main' },
      h('span', { class: 'big' }, taka(pr.unitPrice)), h('span', { class: 'muted' }, '/ কেজি'),
      h('span', { class: 'strike', title: 'ঢাকার খুচরা বাজারের রেফারেন্স দাম' }, taka(pr.retailRef))),
    pr.buyerSaves > 0 ? h('div', { class: 'save' }, `বাজারের চেয়ে কেজিতে ${taka(pr.buyerSaves)} কম`) : null,
    breakdownBox(pr),
    h('div', { class: 'meta' },
      h('span', {}, `মজুদ: ${kg(p.quantityKg)}`),
      p.harvestDate ? h('span', {}, `তোলা: ${date(p.harvestDate)}`) : null,
      h('span', { title: 'মজুদদারি ঠেকাতে প্রতি ক্রেতার দৈনিক সীমা' }, `সীমা: দিনে ${kg(p.crop.maxKgPerDay)}`)),
    p.description ? h('div', { class: 'small muted' }, p.description) : null,
    h('div', { class: 'buy-row' }, qty, h('span', { class: 'muted small' }, 'কেজি'),
      h('button', { class: 'btn', onclick: () => addToCart(p, qty.value) }, 'কার্টে যোগ করুন')));
}

export function breakdownBox(pr) {
  const bar = h('div', { class: 'share-bar', 'aria-hidden': 'true' },
    h('span', { class: 'f' }), h('span', { class: 'l' }), h('span', { class: 'p' }));
  const [f, l, p] = bar.children;
  f.style.width = `${(pr.farmerPrice / pr.unitPrice) * 100}%`;
  l.style.width = `${(pr.logistics / pr.unitPrice) * 100}%`;
  p.style.width = `${(pr.fee / pr.unitPrice) * 100}%`;
  return h('details', { class: 'breakdown' },
    h('summary', {}, `কৃষক পাচ্ছেন ${num(pr.farmerSharePct)}% · দামের হিসাব দেখুন`),
    bar,
    h('table', {},
      h('tr', {}, h('td', {}, '🟩 কৃষকের দাম'), h('td', {}, taka(pr.farmerPrice))),
      h('tr', {}, h('td', {}, '🟦 পরিবহন ও প্যাকিং'), h('td', {}, taka(pr.logistics))),
      h('tr', {}, h('td', {}, '🟨 প্ল্যাটফর্ম ফি'), h('td', {}, taka(pr.fee))),
      h('tr', {}, h('td', {}, h('strong', {}, 'আপনি দেবেন')), h('td', {}, h('strong', {}, taka(pr.unitPrice)))),
      h('tr', {}, h('td', { class: 'muted' }, 'মাঠে ফড়িয়া দেয় (রেফারেন্স)'), h('td', { class: 'muted' }, taka(pr.farmGateRef)))));
}

async function addToCart(p, value) {
  const user = await me();
  if (user && user.role !== 'buyer') return toast('শুধু ক্রেতা অ্যাকাউন্ট থেকে কেনা যায়।', 'error');
  const q = Math.round(Number(value) * 10) / 10;
  if (!(q > 0)) return toast('সঠিক পরিমাণ দিন।', 'error');
  const inCart = cart.read().find(i => i.productId === p.id)?.qty || 0;
  if (q + inCart > p.quantityKg) return toast(`মজুদ আছে ${kg(p.quantityKg)}।`, 'error');
  if (q + inCart > p.crop.maxKgPerDay) return toast(`এই ফসল দিনে সর্বোচ্চ ${kg(p.crop.maxKgPerDay)} কেনা যায়।`, 'error');
  cart.add(p, q);
  toast(`${p.crop.nameBn} ${kg(q)} কার্টে যোগ হয়েছে।`);
}

// ---- Cart drawer ----
function openCart() {
  renderCart();
  $('#drawer').classList.remove('hidden');
  $('#drawer-back').classList.remove('hidden');
}
function closeCart() {
  $('#drawer').classList.add('hidden');
  $('#drawer-back').classList.add('hidden');
}

function totals(items) {
  const t = { farmer: 0, logistics: 0, fee: 0 };
  for (const i of items) {
    t.farmer += Math.round(i.farmerPrice * i.qty * 100);
    t.logistics += Math.round(i.logistics * i.qty * 100);
    t.fee += Math.round(i.fee * i.qty * 100);
  }
  return { farmer: t.farmer / 100, logistics: t.logistics / 100, fee: t.fee / 100, total: (t.farmer + t.logistics + t.fee) / 100 };
}

async function renderCart() {
  const items = cart.read();
  const body = $('#cart-body');
  const foot = $('#cart-foot');
  if (!items.length) {
    body.replaceChildren(h('div', { class: 'empty' }, 'কার্ট খালি। বাজার থেকে কিছু যোগ করুন।'));
    foot.replaceChildren();
    return;
  }
  body.replaceChildren(...items.map(i => {
    const q = h('input', { type: 'number', min: '0.5', step: '0.5', value: String(i.qty), 'aria-label': 'পরিমাণ' });
    q.addEventListener('change', () => {
      const all = cart.read();
      const it = all.find(x => x.productId === i.productId);
      it.qty = Math.max(0.5, Math.round(Number(q.value) * 10) / 10 || 0.5);
      cart.write(all);
      renderCart();
    });
    return h('div', { class: 'cart-line' },
      h('div', {}, h('strong', {}, i.nameBn), h('div', { class: 'small muted' }, `${i.farmer} · ${taka(i.unitPrice)}/কেজি`)),
      h('div', { class: 'qty' }, q, h('span', { class: 'small' }, 'কেজি'),
        h('button', {
          class: 'btn danger small', 'aria-label': 'সরান',
          onclick: () => { cart.write(cart.read().filter(x => x.productId !== i.productId)); renderCart(); },
        }, '✕')));
  }));

  const t = totals(items);
  const user = await me();
  const address = h('textarea', { rows: '2', placeholder: 'বাসা, রোড, এলাকা, শহর' }, user?.address || '');
  const msg = h('div');
  const methods = [['cod', 'ক্যাশ অন ডেলিভারি'], ['bkash', 'বিকাশ'], ['nagad', 'নগদ']];
  const payPick = h('div', { class: 'pay-pick', role: 'radiogroup', 'aria-label': 'পেমেন্ট' },
    methods.map(([v, label], i) => h('label', {}, h('input', { type: 'radio', name: 'pay', value: v, checked: i === 0 }), label)));
  const placeBtn = h('button', { class: 'btn block' }, 'অর্ডার দিন');
  placeBtn.addEventListener('click', async () => {
    if (!user) { go('/login?next=/%3Fcart%3D1'); return; }
    placeBtn.disabled = true;
    try {
      const method = payPick.querySelector('input:checked').value;
      const { order, payment } = await api('/orders', {
        method: 'POST',
        body: { delivery_address: address.value, payment_method: method, items: cart.read().map(i => ({ product_id: i.productId, qty_kg: i.qty })) },
      });
      cart.clear();
      go(payment ? payment.redirect : `/orders?new=${order.id}`);
    } catch (err) {
      msg.replaceChildren(h('div', { class: 'alert error' }, errMsg(err)));
      placeBtn.disabled = false;
    }
  });

  foot.replaceChildren(
    h('table', { class: 'sum-table' },
      h('tr', {}, h('td', {}, 'কৃষকরা পাবেন'), h('td', {}, taka(t.farmer))),
      h('tr', {}, h('td', {}, 'পরিবহন ও প্যাকিং'), h('td', {}, taka(t.logistics))),
      h('tr', {}, h('td', {}, 'প্ল্যাটফর্ম ফি'), h('td', {}, taka(t.fee))),
      h('tr', { class: 'total' }, h('td', {}, 'মোট'), h('td', {}, taka(t.total)))),
    user ? h('div', { class: 'field' }, h('label', {}, 'ডেলিভারির ঠিকানা'), address)
      : h('div', { class: 'alert warn' }, 'অর্ডার দিতে আগে ক্রেতা হিসেবে লগইন করুন।'),
    user && !user.phoneVerified ? h('div', { class: 'alert warn small' }, 'অর্ডারের আগে মোবাইল নম্বর যাচাই করুন। ', h('a', { href: '/verify' }, 'এখন যাচাই করুন')) : null,
    user ? h('div', {}, h('label', {}, 'পেমেন্ট'), payPick,
      h('p', { class: 'small muted' }, 'বিকাশ/নগদে দিলে টাকা ডেলিভারি পর্যন্ত এসক্রোতে জমা থাকে।')) : null,
    msg,
    user ? placeBtn : h('a', { class: 'btn block', href: '/login?next=/%3Fcart%3D1' }, 'লগইন করে অর্ডার দিন'));
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
