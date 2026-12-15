// Builds dist/: index.html (all pages as <template>s + inlined CSS), app.js (server + pages bundled), sql-asm.js.
//   cd demo && npm install && npm run build
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const pub = path.join(root, 'public');
const dist = path.join(here, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

const shim = f => path.join(here, 'shims', f);
await esbuild.build({
  entryPoints: [path.join(here, 'main.js')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  outfile: path.join(dist, 'app.js'),
  alias: {
    express: shim('express.js'),
    'node:sqlite': shim('sqlite.js'),
    'node:crypto': shim('crypto.js'),
    'node:fs': shim('node-stubs.js'),
    'node:path': shim('node-stubs.js'),
    'node:url': shim('node-stubs.js'),
  },
  define: { 'import.meta.url': '"file:///demo/src/x.js"' },
  logLevel: 'warning',
});

// sql.js comes from jsDelivr, pinned to the version in package-lock.json.
const sqlVersion = JSON.parse(fs.readFileSync(path.join(here, 'node_modules/sql.js/package.json'), 'utf8')).version;

// Each original page's body (minus header and scripts) becomes a template the router can show.
const pages = ['index', 'login', 'register', 'farmer', 'orders', 'admin', 'about', 'verify', 'pay', 'hub', 'profile'];
const templates = pages.map(name => {
  const html = fs.readFileSync(path.join(pub, `${name}.html`), 'utf8');
  const body = html.split('<header class="site-header"></header>')[1].split('</body>')[0]
    .replace(/<script[\s\S]*?<\/script>/g, '').trim();
  return `<template id="v-${name}">\n${body}\n</template>`;
}).join('\n');

const css = fs.readFileSync(path.join(pub, 'css/style.css'), 'utf8');
const demoCss = `
.demo-bar { background: #f6c445; color: #12391f; font-size: .9rem; padding: 6px 20px; display: flex; gap: 12px; align-items: center; justify-content: center; flex-wrap: wrap; }
.demo-bar button { font: inherit; font-weight: 600; background: #12391f; color: #fff; border: 0; border-radius: 8px; padding: 4px 12px; cursor: pointer; }
#app { flex: 1; display: flex; flex-direction: column; }
`;

const index = `<!DOCTYPE html>
<html lang="bn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Krishok Bazar demo</title>
<meta name="claude:search" content="A working demo of Krishok Bazar, a Bangla farmer-to-city fair price marketplace. Browse produce with a transparent price breakdown, order as a buyer, list crops as a farmer, and verify farmers or set fair price bands as an admin. Green and white market website, like an online grocery or agri e-commerce site.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&display=swap">
<style>
${css}
${demoCss}
</style>
</head>
<body>
<div class="demo-bar"><span>ডেমো সংস্করণ: সব ডেটা শুধু আপনার ব্রাউজারে থাকে। লগইন পেজে ডেমো অ্যাকাউন্ট দেওয়া আছে।</span><button id="demo-reset" type="button">ডেমো রিসেট</button></div>
<header class="site-header"></header>
<div id="app"><main><div class="empty">লোড হচ্ছে...</div></main></div>
${templates}
<script src="https://cdn.jsdelivr.net/npm/sql.js@${sqlVersion}/dist/sql-asm-memory-growth.js"></script>
<script src="app.js"></script>
</body>
</html>
`;
fs.writeFileSync(path.join(dist, 'index.html'), index);
for (const f of fs.readdirSync(dist)) console.log(f, (fs.statSync(path.join(dist, f)).size / 1024).toFixed(0), 'KB');
