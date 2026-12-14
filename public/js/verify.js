// Phone check by SMS code. In the demo and in development the code is shown on screen (no real SMS).
import { api, h, $, guard, errMsg, go, page } from './common.js';

const home = { farmer: '/farmer', buyer: '/', admin: '/admin', agent: '/hub' };

export default page(init);

async function init() {
  const user = await guard(null, null);
  if (!user) return;
  if (user.phoneVerified) { go(home[user.role]); return; }
  $('#skip').setAttribute('href', home[user.role]);
  const show = (kind, text) => $('#msg').replaceChildren(h('div', { class: `alert ${kind}`, role: 'alert' }, text));

  const send = async () => {
    try {
      const r = await api('/auth/otp/send', { method: 'POST' });
      show('ok', `${user.phone} নম্বরে কোড পাঠানো হয়েছে।`);
      $('#dev').replaceChildren(r.devCode
        ? h('div', { class: 'alert warn small' }, 'ডেমো: আসল SMS যায় না, তাই কোড এখানে দেখানো হলো: ', h('strong', {}, r.devCode))
        : '');
    } catch (err) { show('error', errMsg(err)); }
  };
  $('#send').addEventListener('click', send);
  $('#verify-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/auth/otp/verify', { method: 'POST', body: { code: $('#code').value.trim() } });
      go(home[user.role]);
    } catch (err) { show('error', errMsg(err)); }
  });
  send();
}
