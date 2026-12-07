#!/usr/bin/env node
// Capture screenshots of a page at given timestamps via CDP.
// Usage: node shots.mjs palace.html 0 3 5 9.5 15 20 26 31
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9334;
const [pagePath, ...times] = process.argv.slice(2);
if (!pagePath) { console.error('usage: node shots.mjs <page.html> [t...]'); process.exit(1); }
const ROOT = process.cwd();
const OUT = process.env.SHOT_DIR || join(tmpdir(), 'opencode-shots');
mkdirSync(OUT, { recursive: true });

const userDataDir = mkdtempSync(join(tmpdir(), 'shot-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDataDir,
  `--window-size=${process.env.SHOT_W || 1920},${process.env.SHOT_H || 1080}`, '--hide-scrollbars', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  throw new Error('timeout');
}
const target = await waitFor(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  return list.find((t) => t.type === 'page');
});
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let msgId = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id) { const p = pending.get(msg.id); if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); } }
};
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
};
await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: 'file://' + join(ROOT, pagePath) });
await sleep(3500);
const name = basename(pagePath).replace(/\.html?$/, '');
for (const t of times) {
  const ev = await send('Runtime.evaluate', { expression: `window.__bench && window.__bench.seek ? window.__bench.seek(${Number(t)}) : window.__bench && window.__bench.setTime ? window.__bench.setTime(${Number(t)}) : (location.hash = '#t=${t}')`, returnByValue: true });
  if (ev.result && ev.result.value !== undefined) console.log('  state:', ev.result.value);
  await sleep(700);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const file = join(OUT, `${name}-${t}.png`);
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log(file);
}
ws.close();
chrome.kill();
process.exit(0);
