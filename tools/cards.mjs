#!/usr/bin/env node
// node tools/cards.mjs [id ...]  ->  content/cards/<id>.jpg, the picture people see when a paper's link is shared.
// Photographs the real front page in an installed Chrome or Edge (set CHROME to point at another). No packages.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { ROOT } from './lib.mjs';

const DIST = path.join(ROOT, 'dist'), OUT = path.join(ROOT, 'content', 'cards');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = [process.env.CHROME,
  ...['PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'].map((k) => process.env[k]).filter(Boolean).flatMap((d) => [path.join(d, 'Google/Chrome/Application/chrome.exe'), path.join(d, 'Microsoft/Edge/Application/msedge.exe')]),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));
if (!exe) { console.error('Chrome or Edge was not found. Set CHROME to its full path.'); process.exit(1); }
if (typeof WebSocket === 'undefined') { console.error('This needs Node 22 or newer.'); process.exit(1); }

const env = { ...process.env }; delete env.CI;      // the card pages are only built locally
execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build.mjs')], { stdio: 'inherit', env });
const all = fs.readdirSync(path.join(DIST, 'cards')).map((f) => path.basename(f, '.html'));
const ids = process.argv.slice(2).length ? process.argv.slice(2) : all;
for (const id of ids) if (!all.includes(id)) { console.error(`There is no paper called ${id}. Choose from: ${all.join(', ')}`); process.exit(1); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const server = http.createServer((q, r) => {
  const f = path.normalize(path.join(DIST, decodeURIComponent(new URL(q.url, 'http://x').pathname)));
  if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'corgi-cards-'));
const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let failed = false;
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0; const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (!d.id) return; const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.no(new Error(d.error.message)) : w.ok(d.result); };
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++n, { ok, no }); ws.send(JSON.stringify({ id: n, method, params })); });
  // drawn at double size and scaled down, so small print stays crisp
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 2, mobile: false });
  fs.mkdirSync(OUT, { recursive: true });
  for (const id of ids) {
    await send('Page.navigate', { url: `${base}/cards/${id}.html` });
    let state = '';
    for (let i = 0; i < 150 && !state; i++) { await sleep(100); state = (await send('Runtime.evaluate', { expression: `location.pathname.endsWith('/${id}.html') && document.documentElement.dataset.card || ''` })).result.value; }
    if (state !== 'ready') throw new Error(`${id}: ${state || 'the page did not finish loading'}`);
    const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 84, clip: { x: 0, y: 0, width: 1200, height: 630, scale: .5 } });
    const buf = Buffer.from(data, 'base64');
    fs.writeFileSync(path.join(OUT, id + '.jpg'), buf);
    console.log(`content/cards/${id}.jpg  ${Math.round(buf.length / 1024)} KB`);
  }
  await send('Browser.close').catch(() => {});
} catch (e) { failed = true; console.error(e.message || e); }
chrome.kill(); server.close();
await sleep(500);
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
process.exit(failed ? 1 : 0);
