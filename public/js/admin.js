// Admin panel: platform numbers, hub order flow, farmer verification, fair price bands, fees, audit log.
import { api, h, $, taka, num, date, guard, errMsg, toast, STATUS, CATEGORY, districts, districtBn, timeline, page, PAYMENT, METHOD, stars } from './common.js';
import { forecastTable } from './forecast-view.js';

let districtMap = {};

const ACTION = {
  register: 'রেজিস্টার', product_create: 'ফসল যোগ', price_change: 'দাম বদল', order_create: 'নতুন অর্ডার',
  order_cancel: 'অর্ডার বাতিল', order_status: 'অর্ডারের ধাপ বদল', farmer_verify: 'কৃষক যাচাই',
  farmer_unverify: 'যাচাই বাতিল', crop_create: 'নতুন ফসল', band_change: 'সীমা বদল', settings_change: 'ফি/পরিবহন বদল', seed: 'ডেমো ডেটা',
  phone_verified: 'মোবাইল যাচাই', payment_held: 'পেমেন্ট এসক্রোতে', hub_check: 'হাবে ওজন যাচাই', payout_paid: 'কৃষককে টাকা পাঠানো',
  market_import: 'বাজারদর আমদানি', alert_resolve: 'সতর্কতা সমাধান', agent_create: 'নতুন এজেন্ট',
};
const NEXT_LABEL = { confirmed: 'নিশ্চিত করুন', cancelled: 'বাতিল' };
const ALERT = {
  coordinated_rise: d => `${num(d.farmers)} জন কৃষক ২৪ ঘণ্টায় সর্বোচ্চ ${num(d.maxRisePct)}% দাম বাড়িয়েছেন (নতুন দাম: ${d.prices.map(taka).join(', ')})`,
  cap_cluster: d => `${num(d.listings)}টি লিস্টিংয়ের ${num(d.atCap)}টি সীমার একদম উপরে (${taka(d.bandMax)})`,
};
const ALERT_TITLE = { coordinated_rise: 'একসাথে দাম বাড়ানো', cap_cluster: 'সবাই সর্বোচ্চ দামে' };

export default page(init);

async function init() {
  const user = await guard('admin', 'admin');
  if (!user) return;
  districtMap = await districts();
  for (const [k, v] of Object.entries(STATUS)) $('#order-status').append(h('option', { value: k }, v));
  for (const [k, v] of Object.entries(CATEGORY)) $('#c-cat').append(h('option', { value: k }, v));
  for (const [k, v] of Object.entries(districtMap)) $('#a-hub').append(h('option', { value: k }, v));
  $('#payout-status').addEventListener('change', loadPayouts);
  $('#csv-file').addEventListener('change', async e => { const f = e.target.files[0]; if (f) $('#csv-text').value = await f.text(); });
  $('#csv-import').addEventListener('click', importCsv);
  $('#agent-form').addEventListener('submit', addAgent);
  $('#order-status').addEventListener('change', loadOrders);
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#crop-form').addEventListener('submit', addCrop);
  $('#settings-form').addEventListener('submit', saveSettings);
  $('#sms-form').addEventListener('submit', sendTestSms);
  await Promise.all([loadStats(), loadOrders(), loadFarmers(), loadBands(), loadSettings(), loadAudit(),
    loadMarket(), loadAlerts(), loadPayouts(), loadAgents(), loadForecast(), loadReviews(), loadSmsLog()]);
}

function showTab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== name));
  if (name === 'audit') loadAudit();
  if (name === 'forecast') loadForecast();
}

const refresh = () => Promise.all([loadStats(), loadAudit()]);

async function loadStats() {
  const s = await api('/admin/stats');
  const tiles = [
    [taka(s.deliveredGmv), 'মোট বিক্রি (ডেলিভারি)'],
    [s.farmerSharePct === null ? '—' : `${num(s.farmerSharePct)}%`, 'কৃষকের ভাগ'],
    [taka(s.paidToFarmers), 'কৃষকরা পেয়েছেন'],
    [taka(s.platformFees), 'প্ল্যাটফর্ম ফি'],
    [num(s.ordersByStatus.pending || 0), 'অপেক্ষমাণ অর্ডার'],
    [taka(s.heldInEscrow), 'এসক্রোতে জমা'],
    [taka(s.payoutsDue), 'কৃষককে পাঠানো বাকি'],
    [num(s.openAlerts), 'খোলা সতর্কতা'],
  ];
  $('#stats').replaceChildren(...tiles.map(([v, l]) => h('div', { class: 'stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l))));
  $('#pending-count').replaceChildren(s.farmersPending ? h('span', { class: 'tag-count' }, num(s.farmersPending)) : '');
  $('#alert-count').replaceChildren(s.openAlerts ? h('span', { class: 'tag-count' }, num(s.openAlerts)) : '');
}

async function loadOrders() {
  const status = $('#order-status').value;
  const { orders } = await api(`/admin/orders${status ? `?status=${status}` : ''}`);
  if (!orders.length) return $('#orders').replaceChildren(h('div', { class: 'empty' }, 'কোনো অর্ডার নেই।'));
  $('#orders').replaceChildren(...orders.map(o => h('article', { class: 'card order-card' },
    h('div', { class: 'head' },
      h('div', {}, h('strong', {}, `অর্ডার #${num(o.id)}`),
        h('span', { class: 'muted small' }, ` · ${date(o.createdAt)} · ${o.buyer.name} (${o.buyer.phone})`)),
      h('span', { class: `status ${o.status}` }, STATUS[o.status])),
    timeline(o.status),
    h('div', { class: 'meta' }, h('span', {}, `পেমেন্ট: ${METHOD[o.paymentMethod] || o.paymentMethod} · ${PAYMENT[o.paymentStatus] || o.paymentStatus}`),
      o.status === 'confirmed' ? h('span', {}, 'হাবে সংগ্রহের অপেক্ষায়') : null,
      o.status === 'picked_up' ? h('span', {}, 'ডেলিভারির অপেক্ষায় (ক্রেতার কোড লাগবে)') : null),
    h('div', { class: 'small' }, o.items.map(i =>
      h('div', {}, `${i.cropBn} ${num(i.qtyKg)} কেজি · কৃষক ${i.farmerName} (${districtBn(districtMap, i.farmerDistrict)}) · কৃষক পাবেন ${taka(i.farmerPrice * i.qtyKg)}`))),
    h('p', { class: 'small muted' }, `ঠিকানা: ${o.deliveryAddress} · মোট ${taka(o.total)} (কৃষক ${taka(o.farmerTotal)}, পরিবহন ${taka(o.logisticsTotal)}, ফি ${taka(o.feeTotal)})`),
    o.nextStatuses.length ? h('div', {}, o.nextStatuses.map(next => [h('button', {
      class: next === 'cancelled' ? 'btn danger small' : 'btn small',
      onclick: async () => {
        try {
          await api(`/admin/orders/${o.id}/status`, { method: 'POST', body: { status: next } });
          toast(`অর্ডার #${num(o.id)}: ${STATUS[next]}`);
          await Promise.all([loadOrders(), refresh()]);
        } catch (err) { toast(errMsg(err), 'error'); }
      },
    }, NEXT_LABEL[next]), ' '])) : null)));
}

async function loadFarmers() {
  const { farmers } = await api('/admin/farmers');
  $('#farmers tbody').replaceChildren(...farmers.map(f => h('tr', {},
    h('td', {}, h('strong', {}, f.name), h('div', { class: 'small muted' }, `যোগ দিয়েছেন ${date(f.createdAt)}`)),
    h('td', {}, f.phone),
    h('td', {}, districtBn(districtMap, f.district)),
    h('td', {}, f.nidLast4 || '—'),
    h('td', { class: 'num' }, num(f.listings)),
    h('td', {}, h('span', { class: `badge ${f.verified ? 'ok' : 'wait'}` }, f.verified ? '✓ যাচাই করা' : 'অপেক্ষমাণ'), ' ',
      f.phoneVerified ? null : h('span', { class: 'badge off' }, 'মোবাইল যাচাই হয়নি')),
    h('td', {}, h('button', {
      class: f.verified ? 'btn danger small' : 'btn small',
      onclick: async () => {
        await api(`/admin/farmers/${f.id}/verify`, { method: 'POST', body: { verified: !f.verified } });
        toast(f.verified ? 'যাচাই বাতিল হয়েছে।' : `${f.name} যাচাই হয়েছেন, তাঁর ফসল এখন বাজারে দেখাবে।`);
        await Promise.all([loadFarmers(), refresh()]);
      },
    }, f.verified ? 'যাচাই বাতিল' : 'যাচাই করুন')))));
}

async function loadBands() {
  const { crops } = await api('/admin/crops');
  $('#bands tbody').replaceChildren(...crops.map(c => {
    const inp = (v, step = '0.5') => h('input', { type: 'number', step, value: String(v) });
    const fg = inp(c.farmGateRef), rt = inp(c.retailRef), mn = inp(c.bandMin), mx = inp(c.bandMax), lim = inp(c.maxKgPerDay, '1');
    return h('tr', {},
      h('td', {}, h('strong', {}, c.nameBn), h('div', { class: 'small muted' }, `${c.nameEn} · ${CATEGORY[c.category]}`)),
      h('td', { class: 'num' }, fg), h('td', { class: 'num' }, rt), h('td', { class: 'num' }, mn), h('td', { class: 'num' }, mx),
      h('td', { class: 'num' }, lim),
      h('td', { class: 'num' }, taka(c.buyerPriceAtBandMax), c.warnings.length ? h('span', { title: 'ক্রেতার দাম বাজারের চেয়ে কম নাও হতে পারে / সীমা মাঠের দামের নিচে' }, ' ⚠') : null),
      h('td', {}, h('button', {
        class: 'btn small',
        onclick: async () => {
          try {
            const r = await api(`/admin/crops/${c.id}`, {
              method: 'PATCH',
              body: { farm_gate_ref: +fg.value, retail_ref: +rt.value, band_min: +mn.value, band_max: +mx.value, max_kg_per_day: +lim.value },
            });
            toast(r.pausedListings ? `সেভ হয়েছে। সীমার বাইরে ${num(r.pausedListings)}টি লিস্টিং বন্ধ করা হয়েছে।` : 'সেভ হয়েছে।');
            await Promise.all([loadBands(), refresh()]);
          } catch (err) { toast(errMsg(err), 'error'); }
        },
      }, 'সেভ')));
  }));
}

async function addCrop(e) {
  e.preventDefault();
  try {
    await api('/admin/crops', {
      method: 'POST',
      body: {
        name_bn: $('#c-bn').value, name_en: $('#c-en').value, category: $('#c-cat').value,
        farm_gate_ref: +$('#c-fg').value, retail_ref: +$('#c-rt').value, band_min: +$('#c-min').value,
        band_max: +$('#c-max').value, max_kg_per_day: +$('#c-lim').value,
      },
    });
    $('#crop-form').reset();
    $('#crop-msg').replaceChildren();
    toast('নতুন ফসল যোগ হয়েছে।');
    await Promise.all([loadBands(), refresh()]);
  } catch (err) {
    $('#crop-msg').replaceChildren(h('div', { class: 'alert error' }, errMsg(err)));
  }
}

async function loadSettings() {
  const s = await api('/admin/settings');
  $('#fee').value = s.platformFeePct;
  $('#logistics').value = s.logisticsPerKg;
}

async function saveSettings(e) {
  e.preventDefault();
  try {
    await api('/admin/settings', { method: 'PATCH', body: { platform_fee_pct: +$('#fee').value, logistics_per_kg: +$('#logistics').value } });
    toast('সেভ হয়েছে। নতুন অর্ডারে এই হিসাব চলবে।');
    await Promise.all([loadBands(), refresh()]);
  } catch (err) { toast(errMsg(err), 'error'); }
}

async function loadAudit() {
  const { entries } = await api('/admin/audit');
  $('#audit tbody').replaceChildren(...entries.map(a => h('tr', {},
    h('td', { class: 'small' }, date(a.createdAt)),
    h('td', {}, a.user || 'সিস্টেম'),
    h('td', {}, ACTION[a.action] || a.action),
    h('td', { class: 'small muted' }, a.details ? JSON.stringify(a.details) : ''))));
}

// ---- Market prices ----
async function importCsv() {
  try {
    const r = await api('/admin/market-prices/import', { method: 'POST', body: { csv: $('#csv-text').value } });
    const errs = { bad_date: 'তারিখ ভুল', bad_price: 'দাম ভুল', unknown_crop: 'অজানা ফসল', no_crop: 'ফসল নেই', farm_gate_above_retail: 'মাঠের দাম খুচরার বেশি', bad_header: 'হেডার ভুল', empty: 'ফাঁকা' };
    $('#import-result').replaceChildren(h('div', { class: 'panel' },
      h('div', { class: 'alert ok' }, `${num(r.imported)}টি দর আমদানি হয়েছে।`),
      r.errors.length ? h('div', { class: 'alert warn small' }, 'বাদ পড়েছে: ',
        r.errors.map(e => `লাইন ${num(e.line)} (${errs[e.error] || e.error}${e.crop ? `: ${e.crop}` : ''})`).join(', ')) : null,
      r.suggestions.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, h('th', {}, 'ফসল'), h('th', { class: 'num' }, 'মাঠ / খুচরা'), h('th', { class: 'num' }, 'এখনকার সীমা'),
          h('th', { class: 'num' }, 'প্রস্তাবিত সীমা'), h('th', {}))),
        h('tbody', {}, r.suggestions.map(s => h('tr', {},
          h('td', {}, s.nameBn),
          h('td', { class: 'num' }, `${taka(s.farmGate)} / ${taka(s.retail)}`),
          h('td', { class: 'num' }, `${taka(s.currentMin)} - ${taka(s.currentMax)}`),
          h('td', { class: 'num' }, h('strong', {}, `${taka(s.suggestedMin)} - ${taka(s.suggestedMax)}`)),
          h('td', {}, s.changed ? h('button', {
            class: 'btn small',
            onclick: async e => {
              try {
                const res = await api(`/admin/crops/${s.cropId}`, { method: 'PATCH', body: { band_min: s.suggestedMin, band_max: s.suggestedMax } });
                e.target.replaceWith(h('span', { class: 'badge ok' }, 'প্রয়োগ হয়েছে'));
                toast(res.pausedListings ? `সীমা বদলেছে, ${num(res.pausedListings)}টি লিস্টিং বন্ধ হয়েছে।` : 'সীমা বদলেছে।');
                await Promise.all([loadBands(), refresh()]);
              } catch (err) { toast(errMsg(err), 'error'); }
            },
          }, 'প্রয়োগ করুন') : h('span', { class: 'muted small' }, 'একই আছে'))))))) : null));
    await Promise.all([loadMarket(), loadBands(), refresh()]);
  } catch (err) { toast(errMsg(err), 'error'); }
}

async function loadMarket() {
  const { prices } = await api('/admin/market-prices');
  $('#market-prices tbody').replaceChildren(...(prices.length ? prices.map(m => h('tr', {},
    h('td', {}, date(m.date)), h('td', {}, m.nameBn), h('td', { class: 'num' }, taka(m.farmGate)),
    h('td', { class: 'num' }, taka(m.retail)), h('td', {}, m.source)))
    : [h('tr', {}, h('td', { colspan: '5', class: 'empty' }, 'এখনো কোনো বাজারদর আমদানি হয়নি।'))]));
}

// ---- Alerts ----
async function loadAlerts() {
  const { alerts } = await api('/admin/alerts');
  if (!alerts.length) return $('#alerts').replaceChildren(h('div', { class: 'empty' }, 'কোনো খোলা সতর্কতা নেই।'));
  $('#alerts').replaceChildren(...alerts.map(a => h('article', { class: 'card order-card' },
    h('div', { class: 'head' },
      h('div', {}, h('strong', {}, `⚠ ${ALERT_TITLE[a.kind] || a.kind}: ${a.cropBn || ''}`),
        h('span', { class: 'muted small' }, ` · ${a.district ? districtBn(districtMap, a.district) : 'সব জেলা'} · ${date(a.createdAt)}`)),
      h('button', {
        class: 'btn secondary small',
        onclick: async () => {
          await api(`/admin/alerts/${a.id}/resolve`, { method: 'POST', body: {} });
          toast('সমাধান চিহ্নিত হয়েছে।');
          await Promise.all([loadAlerts(), refresh()]);
        },
      }, 'সমাধান হয়েছে')),
    h('p', { class: 'small' }, ALERT[a.kind] ? ALERT[a.kind](a.details) : JSON.stringify(a.details)))));
}

// ---- Payouts ----
async function loadPayouts() {
  const status = $('#payout-status').value;
  const { payouts } = await api(`/admin/payouts?status=${status}`);
  if (!payouts.length) {
    $('#payouts tbody').replaceChildren(h('tr', {}, h('td', { colspan: '6', class: 'empty' }, status === 'pending' ? 'কোনো পেআউট বাকি নেই।' : 'এখনো কিছু পাঠানো হয়নি।')));
    return;
  }
  $('#payouts tbody').replaceChildren(...payouts.map(p => {
    const method = h('select', { 'aria-label': 'মাধ্যম' }, ['bkash', 'nagad', 'bank', 'cash'].map(m => h('option', { value: m }, METHOD[m])));
    const ref = h('input', { type: 'text', maxlength: '60', placeholder: 'TrxID', 'aria-label': 'রেফারেন্স' });
    return h('tr', {},
      h('td', {}, h('strong', {}, p.farmer.name), h('div', { class: 'small muted' }, `${p.farmer.phone} · ${districtBn(districtMap, p.farmer.district)}`)),
      h('td', {}, `#${num(p.orderId)}`),
      h('td', { class: 'num' }, h('strong', {}, taka(p.amount))),
      h('td', {}, p.status === 'paid' ? METHOD[p.method] || p.method : method),
      h('td', {}, p.status === 'paid' ? p.reference || '—' : ref),
      h('td', {}, p.status === 'paid' ? date(p.paidAt) : h('button', {
        class: 'btn small',
        onclick: async () => {
          try {
            await api(`/admin/payouts/${p.id}/pay`, { method: 'POST', body: { method: method.value, reference: ref.value } });
            toast(`${p.farmer.name}-কে ${taka(p.amount)} পাঠানো হয়েছে।`);
            await Promise.all([loadPayouts(), refresh()]);
          } catch (err) { toast(errMsg(err), 'error'); }
        },
      }, 'পাঠানো হয়েছে')));
  }));
}

// ---- Agents ----
async function loadAgents() {
  const { agents } = await api('/admin/agents');
  $('#agents tbody').replaceChildren(...agents.map(a => h('tr', {},
    h('td', {}, a.name), h('td', {}, a.phone),
    h('td', {}, a.hubDistrict ? districtBn(districtMap, a.hubDistrict) : 'সব জেলা + ডেলিভারি'),
    h('td', { class: 'small' }, date(a.createdAt)))));
}

async function addAgent(e) {
  e.preventDefault();
  try {
    await api('/admin/agents', {
      method: 'POST',
      body: { name: $('#a-name').value, phone: $('#a-phone').value.trim(), password: $('#a-pass').value, hub_district: $('#a-hub').value || null },
    });
    $('#agent-form').reset();
    $('#agent-msg').replaceChildren();
    toast('এজেন্ট যোগ হয়েছে।');
    await loadAgents();
  } catch (err) { $('#agent-msg').replaceChildren(h('div', { class: 'alert error' }, errMsg(err))); }
}

// ---- Phase 3: demand forecast, reviews, SMS ----
async function loadForecast() {
  const { crops } = await api('/forecast');
  $('#admin-forecast').replaceChildren(forecastTable(crops));
}

async function loadReviews() {
  const { reviews } = await api('/admin/reviews');
  $('#reviews tbody').replaceChildren(...(reviews.length ? reviews.map(r => h('tr', { class: r.hidden ? 'muted' : '' },
    h('td', { class: 'small' }, date(r.createdAt)), h('td', {}, r.farmer), h('td', {}, r.cropBn),
    h('td', {}, h('span', { class: 'stars' }, stars(r.rating))), h('td', {}, r.comment || '—'), h('td', { class: 'small' }, r.buyer),
    h('td', {}, h('button', {
      class: `btn small ${r.hidden ? 'secondary' : 'danger'}`,
      onclick: async () => {
        try {
          await api(`/admin/reviews/${r.id}/hide`, { method: 'POST', body: { hidden: !r.hidden } });
          toast(r.hidden ? 'রিভিউ আবার দেখানো হচ্ছে।' : 'রিভিউ লুকানো হয়েছে।');
          await loadReviews();
        } catch (err) { toast(errMsg(err), 'error'); }
      },
    }, r.hidden ? 'দেখান' : 'লুকান'))))
    : [h('tr', {}, h('td', { colspan: '7', class: 'muted' }, 'এখনো কোনো রিভিউ নেই।'))]));
}

async function sendTestSms(e) {
  e.preventDefault();
  const text = $('#sms-text').value.trim();
  if (!text) return;
  const thread = $('#sms-thread');
  thread.append(h('div', { class: 'in' }, text));
  $('#sms-text').value = '';
  try {
    const r = await api('/admin/sms-sim', { method: 'POST', body: { phone: $('#sms-phone').value.trim(), text } });
    thread.append(h('div', { class: 'out' }, r.reply));
    await Promise.all([loadSmsLog(), loadStats()]);
  } catch (err) { thread.append(h('div', { class: 'out' }, errMsg(err))); }
  thread.scrollTop = thread.scrollHeight;
}

async function loadSmsLog() {
  const { log } = await api('/admin/sms-log');
  $('#sms-log tbody').replaceChildren(...(log.length ? log.map(l => h('tr', {},
    h('td', { class: 'small' }, date(l.createdAt)), h('td', {}, l.phone), h('td', {}, h('code', {}, l.text)),
    h('td', { class: 'small' }, l.reply), h('td', {}, h('span', { class: `badge ${l.ok ? 'ok' : 'warn'}` }, l.ok ? 'সফল' : 'হয়নি'))))
    : [h('tr', {}, h('td', { colspan: '5', class: 'muted' }, 'এখনো কোনো SMS আসেনি।'))]));
}
