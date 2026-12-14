// Hub agent page: farmer-wise pickup sheet with weight/quality check, and deliveries confirmed by the buyer's code.
import { api, h, $, guard, taka, kg, num, errMsg, toast, PAYMENT, page, districts, districtBn } from './common.js';

let districtMap = {};

export default page(init);

async function init() {
  const user = await guard(null, 'hub');
  if (!user) return;
  if (!['agent', 'admin'].includes(user.role)) return;
  districtMap = await districts();
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== b.dataset.tab));
  }));
  await Promise.all([loadPickups(), loadDeliveries()]);
}

const count = (el, n) => $(el).replaceChildren(n ? h('span', { class: 'tag-count' }, num(n)) : '');

async function loadPickups() {
  const { pickups, hubDistrict } = await api('/hub/pickups');
  $('#scope').textContent = hubDistrict
    ? `আপনি ${districtBn(districtMap, hubDistrict)} হাবের এজেন্ট: শুধু এই জেলার কৃষকদের মাল সংগ্রহ করবেন।`
    : 'আপনি সব জেলার সংগ্রহ আর শহরের ডেলিভারি দেখতে পাচ্ছেন।';
  count('#pickup-count', pickups.reduce((n, g) => n + g.items.length, 0));
  if (!pickups.length) return $('#pickups').replaceChildren(h('div', { class: 'empty' }, 'এখন সংগ্রহের কিছু নেই। অ্যাডমিন অর্ডার নিশ্চিত করলে এখানে আসবে।'));
  $('#pickups').replaceChildren(...pickups.map(g => h('article', { class: 'card order-card' },
    h('div', { class: 'head' },
      h('div', {}, h('strong', {}, g.farmer.name), h('span', { class: 'muted small' }, ` · ${g.farmer.phone} · ${districtBn(districtMap, g.farmer.district)}`)),
      h('span', { class: 'badge ok' }, `মোট ${kg(g.totalKg)}`)),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data stack' },
      h('thead', {}, h('tr', {}, h('th', {}, 'অর্ডার'), h('th', {}, 'ফসল'), h('th', { class: 'num' }, 'অর্ডার কেজি'),
        h('th', { class: 'num' }, 'নেওয়া কেজি'), h('th', {}, 'মান / কারণ'), h('th', {}))),
      h('tbody', {}, g.items.map(i => {
        const got = h('input', { type: 'number', step: '0.5', min: '0', value: String(i.qtyKg), 'aria-label': 'নেওয়া কেজি' });
        const note = h('input', { type: 'text', maxlength: '200', placeholder: 'ঠিক আছে', 'aria-label': 'কারণ' });
        return h('tr', {},
          h('td', { 'data-label': 'অর্ডার' }, `#${num(i.orderId)}`), h('td', { 'data-label': 'ফসল' }, i.cropBn),
          h('td', { class: 'num', 'data-label': 'অর্ডার কেজি' }, num(i.qtyKg)),
          h('td', { class: 'num', 'data-label': 'নেওয়া কেজি' }, got), h('td', { 'data-label': 'মান / কারণ' }, note),
          h('td', { class: 'act' }, h('button', {
            class: 'btn small',
            onclick: async () => {
              try {
                const r = await api(`/hub/items/${i.itemId}/check`, { method: 'POST', body: { accepted_kg: Number(got.value), note: note.value } });
                toast(r.orderPickedUp ? `অর্ডার #${num(i.orderId)} এর সব মাল হাবে, এখন ডেলিভারির তালিকায়।` : 'যাচাই হয়েছে।');
                await Promise.all([loadPickups(), loadDeliveries()]);
              } catch (err) { toast(errMsg(err), 'error'); }
            },
          }, 'যাচাই')));
      })))))));
}

async function loadDeliveries() {
  const { deliveries } = await api('/hub/deliveries');
  count('#delivery-count', deliveries.length);
  if (!deliveries.length) return $('#deliveries').replaceChildren(h('div', { class: 'empty' }, 'ডেলিভারির জন্য কোনো অর্ডার নেই।'));
  $('#deliveries').replaceChildren(...deliveries.map(o => {
    const code = h('input', { inputmode: 'numeric', maxlength: '4', placeholder: 'কোড', 'aria-label': 'ডেলিভারি কোড' });
    code.classList.add('code-input');
    const due = o.paymentStatus === 'cod_due' ? `ক্যাশ নিন: ${taka(o.finalTotal ?? o.total)}` : `${PAYMENT[o.paymentStatus]}, টাকা নিতে হবে না`;
    return h('article', { class: 'card order-card' },
      h('div', { class: 'head' },
        h('div', {}, h('strong', {}, `অর্ডার #${num(o.id)}`), h('span', { class: 'muted small' }, ` · ${o.buyer.name} · ${o.buyer.phone}`)),
        h('span', { class: `badge ${o.paymentStatus === 'cod_due' ? 'wait' : 'ok'}` }, due)),
      h('p', { class: 'small' }, `ঠিকানা: ${o.deliveryAddress}`),
      h('div', { class: 'small' }, o.items.map(i => h('div', {},
        `${i.cropBn} ${num(i.acceptedKg ?? i.qtyKg)} কেজি`, i.qualityNote ? ` (${i.qualityNote})` : ''))),
      h('div', { class: 'buy-row' }, code, h('button', {
        class: 'btn',
        onclick: async () => {
          try {
            const r = await api(`/hub/orders/${o.id}/deliver`, { method: 'POST', body: { code: code.value.trim() } });
            toast(`অর্ডার #${num(o.id)} ডেলিভারি হয়েছে।${r.order.refundTotal ? ` ক্রেতা ${taka(r.order.refundTotal)} ফেরত পাবেন।` : ''}`);
            await loadDeliveries();
          } catch (err) { toast(errMsg(err), 'error'); }
        },
      }, 'ডেলিভারি নিশ্চিত করুন')));
  }));
}
