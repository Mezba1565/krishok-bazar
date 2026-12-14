// Admin panel: platform numbers, hub order flow, farmer verification, fair price bands, fees, audit log.
import { api, h, $, taka, num, date, guard, errMsg, toast, STATUS, CATEGORY, districts, districtBn, timeline, page } from './common.js';

let districtMap = {};

const ACTION = {
  register: 'রেজিস্টার', product_create: 'ফসল যোগ', price_change: 'দাম বদল', order_create: 'নতুন অর্ডার',
  order_cancel: 'অর্ডার বাতিল', order_status: 'অর্ডারের ধাপ বদল', farmer_verify: 'কৃষক যাচাই',
  farmer_unverify: 'যাচাই বাতিল', crop_create: 'নতুন ফসল', band_change: 'সীমা বদল', settings_change: 'ফি/পরিবহন বদল', seed: 'ডেমো ডেটা',
};
const NEXT_LABEL = { confirmed: 'নিশ্চিত করুন', picked_up: 'হাবে পৌঁছেছে', delivered: 'ডেলিভারি হয়েছে', cancelled: 'বাতিল' };

export default page(init);

async function init() {
  const user = await guard('admin', 'admin');
  if (!user) return;
  districtMap = await districts();
  for (const [k, v] of Object.entries(STATUS)) $('#order-status').append(h('option', { value: k }, v));
  for (const [k, v] of Object.entries(CATEGORY)) $('#c-cat').append(h('option', { value: k }, v));
  $('#order-status').addEventListener('change', loadOrders);
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#crop-form').addEventListener('submit', addCrop);
  $('#settings-form').addEventListener('submit', saveSettings);
  await Promise.all([loadStats(), loadOrders(), loadFarmers(), loadBands(), loadSettings(), loadAudit()]);
}

function showTab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== name));
  if (name === 'audit') loadAudit();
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
    [`${num(s.farmers)} / ${num(s.buyers)}`, 'কৃষক / ক্রেতা'],
  ];
  $('#stats').replaceChildren(...tiles.map(([v, l]) => h('div', { class: 'stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l))));
  $('#pending-count').replaceChildren(s.farmersPending ? h('span', { class: 'tag-count' }, num(s.farmersPending)) : '');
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
    h('td', {}, h('span', { class: `badge ${f.verified ? 'ok' : 'wait'}` }, f.verified ? '✓ যাচাই করা' : 'অপেক্ষমাণ')),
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
