// Buyer's orders: status timeline, where each taka went, cancel while pending.
import { api, h, $, taka, num, date, guard, errMsg, toast, STATUS, timeline, query, page, go, PAYMENT, METHOD, stars } from './common.js';

export default page(init);

async function init() {
  const user = await guard('buyer', 'orders');
  if (!user) return;
  const q = query();
  const id = Number(q.get('new') || q.get('paid') || q.get('unpaid'));
  if (q.get('new')) {
    $('#msg').replaceChildren(h('div', { class: 'alert ok' },
      `অর্ডার #${num(id)} নেওয়া হয়েছে। জেলা হাব কৃষকের কাছ থেকে সংগ্রহ করে পৌঁছে দেবে। টাকা দেবেন ডেলিভারির সময়। মাল হাতে পেলে রাইডারকে ডেলিভারি কোড দেবেন।`));
  } else if (q.get('paid')) {
    $('#msg').replaceChildren(h('div', { class: 'alert ok' }, `অর্ডার #${num(id)}: পেমেন্ট এসক্রোতে জমা হয়েছে। ডেলিভারির পর কৃষকের কাছে যাবে।`));
  } else if (q.get('unpaid')) {
    $('#msg').replaceChildren(h('div', { class: 'alert warn' }, `অর্ডার #${num(id)}: পেমেন্ট হয়নি। নিচে থেকে আবার চেষ্টা করুন বা অর্ডার বাতিল করুন।`));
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

const sum = xs => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

function orderCard(o) {
  const share = o.total ? Math.round((o.farmerTotal / o.total) * 1000) / 10 : 0;
  return h('article', { class: 'card order-card' },
    h('div', { class: 'head' },
      h('div', {}, h('strong', {}, `অর্ডার #${num(o.id)}`), h('span', { class: 'muted small' }, ` · ${date(o.createdAt)}`)),
      h('span', { class: `status ${o.status}` }, STATUS[o.status])),
    timeline(o.status),
    h('div', { class: 'meta' },
      h('span', {}, `পেমেন্ট: ${METHOD[o.paymentMethod] || o.paymentMethod} · ${PAYMENT[o.paymentStatus] || o.paymentStatus}`),
      o.deliveryCode ? h('span', { class: 'code-box' }, 'ডেলিভারি কোড ', h('strong', {}, o.deliveryCode)) : null),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, h('th', {}, 'ফসল'), h('th', {}, 'কৃষক'), h('th', { class: 'num' }, 'কেজি'),
          h('th', { class: 'num' }, 'কৃষকের দাম'), h('th', { class: 'num' }, 'আপনার দাম/কেজি'), h('th', { class: 'num' }, 'মোট'))),
        h('tbody', {}, o.items.map(i => h('tr', {},
          h('td', {}, i.cropBn, i.qualityNote ? h('div', { class: 'small muted' }, `হাব: ${i.qualityNote}`) : null),
          h('td', {}, i.farmerName),
          h('td', { class: 'num' }, i.acceptedKg !== null && i.acceptedKg !== i.qtyKg ? `${num(i.acceptedKg)} / ${num(i.qtyKg)}` : num(i.qtyKg)),
          h('td', { class: 'num' }, taka(i.farmerPrice)), h('td', { class: 'num' }, taka(i.unitPrice)),
          h('td', { class: 'num' }, i.finalLineTotal !== i.lineTotal
            ? [h('s', { class: 'muted small' }, taka(i.lineTotal)), ' ', taka(i.finalLineTotal)]
            : taka(i.lineTotal))))))),
    o.finalTotal !== null && o.finalTotal !== o.total
      ? h('p', { class: 'small' }, `চূড়ান্ত মোট ${taka(o.finalTotal)}: কৃষকরা পাবেন ${taka(sum(o.items.map(i => i.farmerEarning)))}।`)
      : h('p', { class: 'small' },
        `মোট ${taka(o.total)}: কৃষকরা পাবেন ${taka(o.farmerTotal)} (${num(share)}%), পরিবহন ${taka(o.logisticsTotal)}, প্ল্যাটফর্ম ফি ${taka(o.feeTotal)}।`),
    o.finalTotal !== null && o.finalTotal !== o.total
      ? h('p', { class: 'small' }, `হাবে কম মাল নেওয়া হয়েছে, আপনি শুধু নেওয়া কেজির দাম দেবেন (অর্ডারের সময় ছিল ${taka(o.total)})।${o.refundTotal ? ` ${taka(o.refundTotal)} ফেরত দেওয়া হয়েছে।` : ''}`)
      : o.refundTotal ? h('p', { class: 'small' }, `${taka(o.refundTotal)} ফেরত দেওয়া হয়েছে।`) : null,
    o.status === 'delivered' ? reviewBox(o) : null,
    h('p', { class: 'small muted' }, `ঠিকানা: ${o.deliveryAddress}`),
    o.paymentStatus === 'unpaid' && o.status === 'pending' ? h('button', {
      class: 'btn small',
      onclick: async () => {
        try { const { payment } = await api(`/orders/${o.id}/pay`, { method: 'POST' }); go(payment.redirect); }
        catch (err) { toast(errMsg(err), 'error'); }
      },
    }, 'এখন পেমেন্ট করুন') : null, ' ',
    o.status === 'pending' ? h('button', {
      class: 'btn danger small',
      onclick: async () => {
        try { await api(`/orders/${o.id}/cancel`, { method: 'POST' }); toast('অর্ডার বাতিল হয়েছে।'); await load(); }
        catch (err) { toast(errMsg(err), 'error'); }
      },
    }, 'অর্ডার বাতিল করুন') : null);
}

// After delivery the buyer can rate each line once. Only delivered buyers can review, so reviews are real.
function reviewBox(o) {
  const items = o.items.filter(i => i.acceptedKg !== 0);
  if (!items.length) return null;
  return h('div', { class: 'review-box' },
    h('strong', { class: 'small' }, 'কৃষকের মাল কেমন ছিল?'),
    items.map(i => i.review
      ? h('div', { class: 'small' }, `${i.cropBn} (${i.farmerName}): `, h('span', { class: 'stars' }, stars(i.review.rating)),
        i.review.comment ? ` "${i.review.comment}"` : '')
      : reviewForm(o, i)));
}

function reviewForm(o, i) {
  let rating = 0;
  const btns = [1, 2, 3, 4, 5].map(n => h('button', {
    type: 'button', class: 'star-btn', 'aria-label': `${num(n)} তারা`,
    onclick: () => { rating = n; btns.forEach((b, k) => b.classList.toggle('on', k < n)); },
  }, '★'));
  const comment = h('input', { type: 'text', maxlength: '300', placeholder: 'মন্তব্য (ইচ্ছা হলে)', 'aria-label': 'মন্তব্য' });
  return h('div', { class: 'review-form' },
    h('span', { class: 'small' }, `${i.cropBn} (${i.farmerName})`),
    h('span', { class: 'star-pick', role: 'group', 'aria-label': 'রেটিং' }, btns),
    comment,
    h('button', {
      class: 'btn small',
      onclick: async () => {
        if (!rating) return toast('তারা বেছে নিন', 'error');
        try {
          await api(`/orders/${o.id}/reviews`, { method: 'POST', body: { item_id: i.id, rating, comment: comment.value } });
          toast('ধন্যবাদ! আপনার রিভিউ কৃষকের প্রোফাইলে দেখা যাবে।');
          await load();
        } catch (err) { toast(errMsg(err), 'error'); }
      },
    }, 'রিভিউ দিন'));
}
