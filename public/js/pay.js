// Sandbox payment page: stands in for the bKash / Nagad checkout until merchant accounts are set up.
// The money is held in escrow until delivery; no real money moves here.
import { api, h, $, guard, taka, num, errMsg, go, query, page, METHOD } from './common.js';

export default page(init);

async function init() {
  const user = await guard('buyer', 'orders');
  if (!user) return;
  const id = Number(query().get('payment'));
  let p;
  try { ({ payment: p } = await api(`/payments/${id}`)); } catch (err) {
    $('#pay-box').replaceChildren(h('div', { class: 'alert error' }, errMsg(err)));
    return;
  }
  const msg = h('div');
  const done = async outcome => {
    try {
      const r = await api(`/payments/${id}/sandbox`, { method: 'POST', body: { outcome } });
      go(`/orders?${outcome === 'success' ? 'paid' : 'unpaid'}=${r.orderId}`);
    } catch (err) { msg.replaceChildren(h('div', { class: 'alert error' }, errMsg(err))); }
  };
  $('#pay-box').replaceChildren(
    h('h1', {}, `${METHOD[p.provider]} দিয়ে পেমেন্ট`),
    h('div', { class: 'alert warn small' }, 'টেস্ট পেমেন্ট (স্যান্ডবক্স): কোনো আসল টাকা কাটা হবে না। পাইলটে এখানে আসল বিকাশ/নগদ পেমেন্ট পেজ আসবে।'),
    h('table', { class: 'sum-table' },
      h('tr', {}, h('td', {}, 'অর্ডার'), h('td', {}, `#${num(p.orderId)}`)),
      h('tr', { class: 'total' }, h('td', {}, 'পরিমাণ'), h('td', {}, taka(p.amount)))),
    h('p', { class: 'small muted' }, 'টাকা এসক্রোতে জমা থাকবে। ডেলিভারি হলে কৃষকের কাছে যাবে, কম মাল এলে বাকিটা আপনাকে ফেরত, অর্ডার বাতিল হলে পুরোটা ফেরত।'),
    msg,
    p.status === 'initiated'
      ? h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => done('success') }, 'পেমেন্ট সফল (টেস্ট)'),
        h('button', { class: 'btn danger', onclick: () => done('cancel') }, 'বাতিল'))
      : h('div', { class: 'alert ok' }, 'এই পেমেন্ট আগেই শেষ হয়েছে।', ' ', h('a', { href: '/orders' }, 'অর্ডার দেখুন')));
}
