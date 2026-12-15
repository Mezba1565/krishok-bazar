// Demand forecast table, shared by the farmer dashboard and the admin panel.
import { h, kg, num } from './common.js';

const SIGNAL = {
  short: ['warn', 'মাল কম: বেশি বিক্রির সুযোগ'],
  balanced: ['ok', 'চাহিদা ও মজুদ ঠিক আছে'],
  surplus: ['', 'মজুদ বেশি'],
  unknown: ['', 'তথ্য কম'],
};

function spark(history) {
  const max = Math.max(1, ...history);
  return h('span', { class: 'spark', title: 'গত ৮ সপ্তাহের অর্ডার (কেজি)' }, history.map(v => {
    const bar = h('span');
    bar.style.height = `${Math.max(4, (v / max) * 100)}%`;
    return bar;
  }));
}

function change(c) {
  if (c.changePct === null || c.confidence === 'none') return '—';
  if (c.changePct > 3) return `↑ ${num(c.changePct)}%`;
  if (c.changePct < -3) return `↓ ${num(Math.abs(c.changePct))}%`;
  return '→ একই';
}

// crops: from GET /api/forecast. Crops with no orders at all are left out.
export function forecastTable(crops) {
  const rows = crops.filter(c => c.history.some(v => v > 0))
    .sort((a, b) => b.forecastKg - a.forecastKg);
  if (!rows.length) return h('div', { class: 'empty' }, 'পূর্বাভাসের জন্য এখনো যথেষ্ট অর্ডার নেই।');
  return h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
    h('thead', {}, h('tr', {}, h('th', {}, 'ফসল'), h('th', {}, '৮ সপ্তাহ'), h('th', { class: 'num' }, 'গত ৭ দিন'),
      h('th', { class: 'num' }, 'আগামী ৭ দিন (অনুমান)'), h('th', {}, 'পরিবর্তন'), h('th', { class: 'num' }, 'বাজারে মজুদ'), h('th', {}, ''))),
    h('tbody', {}, rows.map(c => {
      const [cls, label] = SIGNAL[c.signal];
      return h('tr', {},
        h('td', {}, c.nameBn),
        h('td', {}, spark(c.history)),
        h('td', { class: 'num' }, kg(c.lastWeekKg)),
        h('td', { class: 'num' }, h('strong', {}, c.confidence === 'none' ? '—' : kg(c.forecastKg))),
        h('td', {}, change(c)),
        h('td', { class: 'num' }, kg(c.stockKg), c.weeksOfStock !== null && c.confidence !== 'none'
          ? h('div', { class: 'small muted' }, `প্রায় ${num(c.weeksOfStock)} সপ্তাহের`) : null),
        h('td', {}, h('span', { class: `badge ${cls}` }, label)));
    }))));
}
