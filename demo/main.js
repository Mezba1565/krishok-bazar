// Browser demo: the real server (src/) answers /api requests inside the page, on sql.js,
// and the real pages (public/js) run as views of one page, switched by the URL hash.
import './flag.js';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seed } from '../src/seed.js';
import { nav, cart } from '../public/js/common.js';
import market from '../public/js/market.js';
import auth from '../public/js/auth-page.js';
import farmer from '../public/js/farmer.js';
import orders from '../public/js/orders.js';
import admin from '../public/js/admin.js';
import about from '../public/js/about.js';
import verify from '../public/js/verify.js';
import pay from '../public/js/pay.js';
import hub from '../public/js/hub.js';
import profile from '../public/js/profile.js';

// v3: Phase 3 demo data (order history, reviews). Older saved demos start fresh.
const DB_KEY = 'kb_demo_db_v3';
const COOKIE_KEY = 'kb_demo_cookie_v3';
const OLD_KEYS = ['kb_demo_db_v1', 'kb_demo_cookie_v1', 'kb_demo_db_v2', 'kb_demo_cookie_v2'];

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: data lives until reload */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

const toB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

// ---- the in-page server ----
let app, db;
let session = store.get(COOKIE_KEY);

function handle(method, url, headers, bodyText) {
  const u = new URL(url, 'https://demo.local');
  let body = {};
  try { body = bodyText ? JSON.parse(bodyText) : {}; } catch { body = {}; }
  const req = {
    method, path: u.pathname, query: Object.fromEntries(u.searchParams), params: {}, body, ip: '127.0.0.1',
    headers: { cookie: session ? `kb_session=${encodeURIComponent(session)}` : '', 'content-type': headers['Content-Type'] || '' },
    is(type) { return this.headers['content-type'].includes(type.split('/').pop()); },
  };
  return new Promise(resolve => {
    const res = {
      statusCode: 200, finished: false,
      status(c) { this.statusCode = c; return this; },
      set() { return this; },
      json(b) { this.finished = true; resolve({ status: this.statusCode, body: b }); },
      cookie(_n, v) { session = v; store.set(COOKIE_KEY, v); },
      clearCookie() { session = null; store.del(COOKIE_KEY); },
    };
    app.handle(req, res, err => {
      if (res.finished) return;
      if (err) console.error(err);
      res.status(err ? 500 : 404).json({ error: err ? 'server_error' : 'not_found' });
    });
  });
}

function installFetch() {
  const realFetch = globalThis.fetch?.bind(globalThis);
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api')) return realFetch(input, init);
    const method = (init.method || 'GET').toUpperCase();
    const out = await handle(method, url, init.headers || {}, init.body);
    if (method !== 'GET') store.set(DB_KEY, toB64(db.export()));
    return new Response(JSON.stringify(out.body), { status: out.status, headers: { 'Content-Type': 'application/json' } });
  };
}

// ---- the router: one view per original page ----
const VIEWS = {
  '/': { hash: 'market', tpl: 'v-index', init: market },
  '/login': { hash: 'login', tpl: 'v-login', init: auth },
  '/register': { hash: 'register', tpl: 'v-register', init: auth },
  '/farmer': { hash: 'farmer', tpl: 'v-farmer', init: farmer },
  '/orders': { hash: 'orders', tpl: 'v-orders', init: orders },
  '/admin': { hash: 'admin', tpl: 'v-admin', init: admin },
  '/about': { hash: 'about', tpl: 'v-about', init: about },
  '/verify': { hash: 'verify', tpl: 'v-verify', init: verify },
  '/pay': { hash: 'pay', tpl: 'v-pay', init: pay },
  '/hub': { hash: 'hub', tpl: 'v-hub', init: hub },
  '/profile': { hash: 'profile', tpl: 'v-profile', init: profile },
};
const byHash = Object.fromEntries(Object.entries(VIEWS).map(([p, v]) => [v.hash, p]));
let state = { path: '/', query: new URLSearchParams() };

function render() {
  const view = VIEWS[state.path] || VIEWS['/'];
  const tpl = document.getElementById(view.tpl);
  document.getElementById('app').replaceChildren(tpl.content.cloneNode(true));
  document.querySelectorAll('.toast').forEach(t => t.remove()); // a message belongs to the page it came from
  window.scrollTo(0, 0);
  view.init();
}

function go(url) {
  const u = new URL(url, 'https://demo.local');
  const path = u.pathname === '/index.html' ? '/' : u.pathname;
  state = { path: VIEWS[path] ? path : '/', query: u.searchParams };
  const q = state.query.toString();
  const hash = VIEWS[state.path].hash + (q ? `?${q}` : ''); // the query rides in the hash, so a reload keeps it
  if (location.hash.slice(1) === hash) render();
  else location.hash = hash; // hashchange renders
}

// "#profile?id=3" -> { path: '/profile', query: id=3 }
function fromHash() {
  const [name, q = ''] = location.hash.slice(1).split('?');
  const path = byHash[name];
  return path ? { path, query: new URLSearchParams(q) } : null;
}

nav.go = go;
nav.query = () => state.query;
nav.path = () => state.path;

window.addEventListener('hashchange', () => {
  const next = fromHash();
  if (!next) return;
  state = next;
  render();
});

document.addEventListener('click', e => {
  const a = e.target.closest('a[href]');
  if (!a) return;
  const href = a.getAttribute('href');
  if (href.startsWith('/')) { e.preventDefault(); go(href); }
  else if (href.startsWith('#') && document.getElementById(href.slice(1)) && !byHash[href.slice(1).split('?')[0]]) {
    e.preventDefault();
    document.getElementById(href.slice(1)).scrollIntoView({ behavior: 'smooth' });
  }
});

// Fresh database: from the browser's saved copy if there is one, else the demo data.
function boot(saved) {
  try { globalThis.KB_DB_BYTES = saved ? fromB64(saved) : null; } catch { globalThis.KB_DB_BYTES = null; }
  db = openDb(':memory:');
  if (seed(db)) store.set(DB_KEY, toB64(db.export()));
  app = createApp(db);
}

async function start() {
  globalThis.SQL = await globalThis.initSqlJs();
  OLD_KEYS.forEach(k => store.del(k));
  boot(store.get(DB_KEY));
  installFetch();

  // Reset without reloading the page (the viewer's frame may not allow a reload).
  document.getElementById('demo-reset').addEventListener('click', () => {
    store.del(DB_KEY); store.del(COOKIE_KEY); session = null; cart.clear();
    boot(null);
    go('/');
  });

  state = fromHash() || { path: '/', query: new URLSearchParams() };
  render();
}

start().catch(err => {
  console.error(err);
  document.getElementById('app').textContent = 'ডেমো চালু করা যায়নি। পেজটি আবার লোড করুন।';
});
