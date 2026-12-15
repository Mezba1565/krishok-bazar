// A farmer's public profile: who they are, what they sell now, and what buyers said after delivery.
import { api, h, $, taka, kg, num, date, stars, header, errMsg, query, page, districts, districtBn } from './common.js';

export default page(init);

async function init() {
  await header('market');
  const id = Number(query().get('id'));
  let d, products, districtMap;
  try {
    [d, { products }, districtMap] = await Promise.all([api(`/farmers/${id}`), api('/products'), districts()]);
  } catch (err) {
    $('#profile').replaceChildren(h('div', { class: 'alert error' }, errMsg(err)));
    return;
  }
  const mine = products.filter(p => p.farmer.id === id);
  const total = Math.max(1, d.reviewCount);
  document.title = `${d.farmer.name} | কৃষক বাজার`;
  $('#profile').replaceChildren(
    h('h1', {}, d.farmer.name),
    h('p', { class: 'muted' }, `👨‍🌾 ${districtBn(districtMap, d.farmer.district)} · যাচাই করা কৃষক · ${num(d.deliveredOrders)}টি অর্ডার ডেলিভারি হয়েছে`),
    h('div', { class: 'grid-2' },
      h('section', { class: 'card' },
        h('h2', {}, 'ক্রেতাদের রেটিং'),
        d.reviewCount
          ? [h('div', { class: 'rating-big' }, h('span', { class: 'stars' }, stars(d.rating)), ` ${num(d.rating)} / ৫`),
            h('p', { class: 'small muted' }, `${num(d.reviewCount)}টি রিভিউ, সবই ডেলিভারি পাওয়া ক্রেতার কাছ থেকে।`),
            ...[5, 4, 3, 2, 1].map(n => {
              const fill = h('span', { class: 'fill' });
              fill.style.width = `${(d.stars[n] / total) * 100}%`;
              return h('div', { class: 'star-row' }, h('span', {}, `${num(n)}★`), h('span', { class: 'track' }, fill), h('span', { class: 'small muted' }, num(d.stars[n])));
            })]
          : h('p', { class: 'muted' }, 'এখনো কোনো রিভিউ নেই।')),
      h('section', { class: 'card' },
        h('h2', {}, 'এখন যা বিক্রি করছেন'),
        mine.length
          ? h('table', { class: 'data' }, h('tbody', {}, mine.map(p => h('tr', {},
            h('td', {}, p.crop.nameBn), h('td', { class: 'num' }, `${taka(p.price.unitPrice)}/কেজি`), h('td', { class: 'num muted' }, kg(p.quantityKg))))))
          : h('p', { class: 'muted' }, 'এই মুহূর্তে কোনো পণ্য নেই।'),
        h('p', {}, h('a', { class: 'btn small', href: '/' }, 'বাজারে কিনুন')))),
    h('section', { class: 'card' },
      h('h2', {}, 'সাম্প্রতিক রিভিউ'),
      d.reviews.length
        ? d.reviews.map(r => h('div', { class: 'review' },
          h('div', {}, h('span', { class: 'stars' }, stars(r.rating)), h('strong', {}, ` ${r.buyer}`), h('span', { class: 'small muted' }, ` · ${r.cropBn} · ${date(r.createdAt)}`)),
          r.comment ? h('p', {}, r.comment) : null))
        : h('p', { class: 'muted' }, 'এখনো কোনো রিভিউ নেই।')));
}
