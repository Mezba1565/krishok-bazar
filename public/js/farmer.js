// Farmer dashboard: earnings, add a listing with a live fair price preview, edit listings, see orders.
import { api, h, $, taka, kg, num, date, guard, errMsg, toast, STATUS, page, METHOD, stars } from './common.js';
import { forecastTable } from './forecast-view.js';

let crops = [];
let settings;

export default page(init);

async function init() {
  const user = await guard('farmer', 'farmer');
  if (!user) return;
  [{ crops }, settings] = await Promise.all([api('/crops'), api('/settings')]);
  for (const c of crops) $('#crop').append(h('option', { value: c.id }, `${c.nameBn} (${c.nameEn})`));
  $('#crop').addEventListener('change', updatePreview);
  $('#price').addEventListener('input', updatePreview);
  $('#harvest').value = new Date().toISOString().slice(0, 10);
  $('#add-form').addEventListener('submit', addListing);
  updatePreview();
  await Promise.all([loadSummary(), loadListings(), loadOrders(), loadPayouts(), loadForecast()]);
}

// Same formula as the server (src/pricing.js), in paisa so rounding matches.
function buyerPrice(farmerPrice) {
  const p = Math.round(farmerPrice * 100);
  const fee = Math.round((p * settings.platformFeePct) / 100);
  return (p + Math.round(settings.logisticsPerKg * 100) + fee) / 100;
}

function updatePreview() {
  const crop = crops.find(c => c.id === Number($('#crop').value));
  if (!crop) return;
  $('#band-hint').textContent =
    `ন্যায্য দামের সীমা: ${taka(crop.bandMin)} থেকে ${taka(crop.bandMax)} প্রতি কেজি · মাঠে ফড়িয়া দেয় প্রায় ${taka(crop.farmGateRef)}`;
  const price = Number($('#price').value);
  const box = $('#preview');
  box.classList.remove('hidden');
  if (!price) {
    box.replaceChildren(`এই সীমার মধ্যে দাম দিন। দাম দিলে দেখবেন ক্রেতা কত দেবেন আর আপনি কত বেশি পাচ্ছেন।`);
    return;
  }
  if (price < crop.bandMin || price > crop.bandMax) {
    box.replaceChildren(h('strong', {}, '⚠ সীমার বাইরে। '),
      price > crop.bandMax ? 'এত বেশি দামে ক্রেতা বাজারের চেয়ে সস্তা পাবেন না।' : 'এত কম দামে আপনি ঠকবেন।');
    return;
  }
  const bp = buyerPrice(price);
  box.replaceChildren(
    h('div', {}, 'ক্রেতা দেবেন ', h('strong', {}, `${taka(bp)}/কেজি`), ` (ঢাকার বাজারে ${taka(crop.retailRef)})`),
    h('div', {}, 'আপনি পাবেন ', h('strong', {}, `${taka(price)}/কেজি`),
      price > crop.farmGateRef ? `, ফড়িয়ার চেয়ে ${taka(Math.round((price - crop.farmGateRef) * 100) / 100)} বেশি` : ''));
}

async function addListing(e) {
  e.preventDefault();
  try {
    await api('/farmer/products', {
      method: 'POST',
      body: {
        crop_id: Number($('#crop').value), price: Number($('#price').value), quantity_kg: Number($('#qty').value),
        harvest_date: $('#harvest').value || undefined, description: $('#desc').value,
      },
    });
    $('#add-msg').replaceChildren();
    $('#price').value = ''; $('#qty').value = ''; $('#desc').value = '';
    updatePreview();
    toast('ফসল বাজারে যোগ হয়েছে।');
    await Promise.all([loadListings(), loadSummary()]);
  } catch (err) {
    $('#add-msg').replaceChildren(h('div', { class: 'alert error', role: 'alert' }, errMsg(err)));
  }
}

async function loadSummary() {
  const s = await api('/farmer/summary');
  $('#verify-note').replaceChildren(
    s.phoneVerified ? '' : h('div', { class: 'alert warn' }, h('strong', {}, 'মোবাইল নম্বর যাচাই হয়নি। '),
      h('a', { href: '/verify' }, 'এখন যাচাই করুন')),
    s.verified ? '' : h('div', { class: 'alert warn' },
      h('strong', {}, 'যাচাই চলছে। '),
      'অ্যাডমিন আপনার NID ও কৃষি অফিসের তথ্য যাচাই করলে আপনার ফসল বাজারে দেখাবে। এখন ফসল যোগ করে রাখতে পারেন।'));
  const tiles = [
    [taka(s.earned), 'মোট আয় (ডেলিভারি হওয়া)'],
    [taka(s.paidOut), 'আপনাকে পাঠানো হয়েছে'],
    [taka(s.dueToYou), 'পাঠানো বাকি'],
    [taka(s.pending), 'আসছে (অর্ডার চলমান)'],
    [kg(s.kgDelivered), 'বিক্রি হয়েছে'],
    [num(s.activeListings), 'এখন বাজারে'],
    [s.reviewCount ? h('span', {}, h('span', { class: 'stars' }, '★'), ` ${num(s.rating)}`) : '—',
      h('a', { href: `/profile?id=${s.farmerId}` }, s.reviewCount ? `রেটিং (${num(s.reviewCount)}টি রিভিউ)` : 'রেটিং (এখনো নেই)')],
  ];
  $('#summary').replaceChildren(...tiles.map(([v, l]) => h('div', { class: 'stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l))));
}

async function loadListings() {
  const { products } = await api('/farmer/products');
  const body = $('#listings tbody');
  if (!products.length) {
    body.replaceChildren(h('tr', {}, h('td', { colspan: '6', class: 'empty' }, 'এখনো কোনো ফসল দেননি।')));
    return;
  }
  body.replaceChildren(...products.map(p => {
    const price = h('input', { type: 'number', step: '0.5', value: String(p.price.farmerPrice), 'aria-label': 'দাম' });
    const qty = h('input', { type: 'number', step: '1', min: '0', value: String(p.quantityKg), 'aria-label': 'মজুদ' });
    const active = p.status === 'active';
    const save = async body => {
      try {
        await api(`/farmer/products/${p.id}`, { method: 'PATCH', body });
        toast('হালনাগাদ হয়েছে।');
        await Promise.all([loadListings(), loadSummary()]);
      } catch (err) { toast(errMsg(err), 'error'); }
    };
    return h('tr', {},
      h('td', {}, h('strong', {}, p.crop.nameBn), h('div', { class: 'small muted' }, `সীমা ৳${cropBand(p.crop.id)}`)),
      h('td', { class: 'num' }, price),
      h('td', { class: 'num' }, qty),
      h('td', { class: 'num' }, taka(p.price.unitPrice)),
      h('td', {}, h('span', { class: `badge ${active ? (p.quantityKg > 0 ? 'ok' : 'wait') : 'off'}` },
        active ? (p.quantityKg > 0 ? 'বাজারে আছে' : 'শেষ') : 'বন্ধ')),
      h('td', {},
        h('button', { class: 'btn small', onclick: () => save({ price: Number(price.value), quantity_kg: Number(qty.value) }) }, 'সেভ'), ' ',
        h('button', { class: 'btn secondary small', onclick: () => save({ status: active ? 'paused' : 'active' }) }, active ? 'বন্ধ করুন' : 'চালু করুন')));
  }));
}

function cropBand(id) {
  const c = crops.find(x => x.id === id);
  return c ? `${num(c.bandMin)}-${num(c.bandMax)}` : '';
}

async function loadOrders() {
  const { lines } = await api('/farmer/orders');
  const body = $('#orders tbody');
  if (!lines.length) {
    body.replaceChildren(h('tr', {}, h('td', { colspan: '7', class: 'empty' }, 'এখনো কোনো অর্ডার আসেনি।')));
    return;
  }
  body.replaceChildren(...capped(lines, 7, l => h('tr', {},
    h('td', {}, `#${num(l.orderId)}`),
    h('td', {}, date(l.createdAt)),
    h('td', {}, l.cropBn),
    h('td', { class: 'num' }, l.acceptedKg !== null && l.acceptedKg !== l.qtyKg
      ? h('span', { title: l.qualityNote || '' }, `${num(l.acceptedKg)} / ${num(l.qtyKg)}`) : num(l.qtyKg),
    l.qualityNote ? h('div', { class: 'small muted' }, l.qualityNote) : null),
    h('td', { class: 'num' }, taka(l.farmerPrice)),
    h('td', { class: 'num' }, h('strong', {}, taka(l.earning))),
    h('td', {}, h('span', { class: `status ${l.status}` }, STATUS[l.status])))));
}

async function loadPayouts() {
  const { payouts } = await api('/farmer/payouts');
  const body = $('#payouts tbody');
  if (!payouts.length) {
    body.replaceChildren(h('tr', {}, h('td', { colspan: '6', class: 'empty' }, 'এখনো কোনো পেআউট নেই।')));
    return;
  }
  body.replaceChildren(...capped(payouts, 6, p => h('tr', {},
    h('td', {}, `#${num(p.orderId)}`),
    h('td', { class: 'num' }, h('strong', {}, taka(p.amount))),
    h('td', {}, h('span', { class: `badge ${p.status === 'paid' ? 'ok' : 'wait'}` }, p.status === 'paid' ? 'পাঠানো হয়েছে' : 'পাঠানো বাকি')),
    h('td', {}, p.method ? METHOD[p.method] || p.method : '—'),
    h('td', { class: 'small' }, p.reference || '—'),
    h('td', { class: 'small' }, date(p.paidAt || p.createdAt)))));
}

async function loadForecast() {
  try {
    const { crops } = await api('/forecast');
    $('#forecast').replaceChildren(forecastTable(crops));
  } catch (err) { $('#forecast').replaceChildren(h('div', { class: 'alert error' }, errMsg(err))); }
}

// Long tables show the newest rows first, with a button for the rest.
const SHOW = 10;
function capped(rows, cols, row) {
  const out = rows.slice(0, SHOW).map(row);
  if (rows.length > SHOW) {
    const more = h('tr', {}, h('td', { colspan: String(cols) }, h('button', {
      class: 'btn secondary small', type: 'button',
      onclick: () => more.replaceWith(...rows.slice(SHOW).map(row)),
    }, `আরও ${num(rows.length - SHOW)}টি দেখুন`)));
    out.push(more);
  }
  return out;
}
