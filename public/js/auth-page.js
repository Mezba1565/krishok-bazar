// Login and register pages.
import { api, h, $, header, errMsg, districts } from './common.js';

const home = { farmer: '/farmer', buyer: '/', admin: '/admin' };

// Only follow same-site paths after login (blocks open redirects like //evil.com).
function nextUrl(role) {
  const next = new URLSearchParams(location.search).get('next');
  return next && next.startsWith('/') && !next.startsWith('//') ? next : home[role];
}

const showError = err => $('#msg').replaceChildren(h('div', { class: 'alert error', role: 'alert' }, errMsg(err)));

init();

async function init() {
  const user = await header(null);
  if (user) { location.href = home[user.role]; return; }

  const login = $('#login-form');
  if (login) {
    login.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const { user: u } = await api('/auth/login', { method: 'POST', body: { phone: $('#phone').value.trim(), password: $('#password').value } });
        location.href = nextUrl(u.role);
      } catch (err) { showError(err); }
    });
  }

  const reg = $('#register-form');
  if (reg) {
    const map = await districts();
    for (const [k, v] of Object.entries(map)) $('#district').append(h('option', { value: k }, `${v} (${k})`));
    const f = reg.elements;
    const sync = () => {
      const farmer = f.namedItem('role').value === 'farmer';
      document.querySelectorAll('.farmer-only').forEach(el => el.classList.toggle('hidden', !farmer));
      document.querySelectorAll('.buyer-only').forEach(el => el.classList.toggle('hidden', farmer));
    };
    if (new URLSearchParams(location.search).get('role') === 'farmer') f.namedItem('role').value = 'farmer';
    reg.addEventListener('change', sync);
    sync();
    reg.addEventListener('submit', async e => {
      e.preventDefault();
      const body = {
        role: f.namedItem('role').value, name: $('#name').value, phone: $('#phone').value.trim(),
        district: $('#district').value, password: $('#password').value, nid_last4: $('#nid').value.trim(),
        address: $('#address').value,
      };
      try {
        const { user: u } = await api('/auth/register', { method: 'POST', body });
        location.href = nextUrl(u.role);
      } catch (err) { showError(err); }
    });
  }
}
