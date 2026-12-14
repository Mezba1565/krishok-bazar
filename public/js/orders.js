// Buyer's orders: status timeline, where each taka went, cancel while pending.
import { api, h, $, taka, num, date, guard, errMsg, toast, STATUS, timeline, query, page } from './common.js';

export default page(init);

async function init() {
  const user = await guard('buyer', 'orders');
  if (!user) return;
  const newId = query().get('new');
  if (newId) {
    $('#msg').replaceChildren(h('div', { class: 'alert ok' },
      `অর্ডার #${num(Number(newId))} নেওয়া হয়েছে। জেলা হাব কৃষকের কাছ থেকে সংগ্রহ করে পৌঁছে দেবে। টাকা দেবেন ডেলিভারির সময়।`));
  }
  await load();
}

async function load() {
  const { orders } = await api('/orders');
  if (!orders.length) {
    $('#list').replaceChildren(h('div', { class: 'empty' }, 'এখনো কোনো অর্ডার নেই। ', h('a', { href: '/' }, 'বাজারে যান')));
    return;
  }
  $('#list').replaceChildren(...orders.map(orderCard));
}

function orderCard(o) {
  const share = o.total ? Math.round((o.farmerTotal / o.total) * 1000) / 10 : 0;
  return h('article', { class: 'card order-card' },
    h('div', { class: 'head' },
      h('div', {}, h('strong', {}, `অর্ডার #${num(o.id)}`), h('span', { class: 'muted small' }, ` · ${date(o.createdAt)}`)),
      h('span', { class: `status ${o.status}` }, STATUS[o.status])),
    timeline(o.status),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, h('th', {}, 'ফসল'), h('th', {}, 'কৃষক'), h('th', { class: 'num' }, 'কেজি'),
          h('th', { class: 'num' }, 'কৃষকের দাম'), h('th', { class: 'num' }, 'আপনার দাম/কেজি'), h('th', { class: 'num' }, 'মোট'))),
        h('tbody', {}, o.items.map(i => h('tr', {},
          h('td', {}, i.cropBn), h('td', {}, i.farmerName), h('td', { class: 'num' }, num(i.qtyKg)),
          h('td', { class: 'num' }, taka(i.farmerPrice)), h('td', { class: 'num' }, taka(i.unitPrice)),
          h('td', { class: 'num' }, taka(i.lineTotal))))))),
    h('p', { class: 'small' },
      `মোট ${taka(o.total)}: কৃষকরা পাবেন ${taka(o.farmerTotal)} (${num(share)}%), পরিবহন ${taka(o.logisticsTotal)}, প্ল্যাটফর্ম ফি ${taka(o.feeTotal)}।`),
    h('p', { class: 'small muted' }, `ঠিকানা: ${o.deliveryAddress} · পেমেন্ট: ক্যাশ অন ডেলিভারি`),
    o.status === 'pending' ? h('button', {
      class: 'btn danger small',
      onclick: async () => {
        try { await api(`/orders/${o.id}/cancel`, { method: 'POST' }); toast('অর্ডার বাতিল হয়েছে।'); await load(); }
        catch (err) { toast(errMsg(err), 'error'); }
      },
    }, 'অর্ডার বাতিল করুন') : null);
}
