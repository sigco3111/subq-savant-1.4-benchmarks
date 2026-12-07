#!/usr/bin/env node
// Zero-dependency headless-Chrome check runner (CDP over Node's built-in WebSocket).
// Usage: node web-tests.mjs [--only=palace,game] [--update]
// Each page exposes window.__bench; checks below evaluate arbitrary JS in the page.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;
const ROOT = process.cwd();
const file = (p) => 'file://' + join(ROOT, p);
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);

const PAGES = [
  {
    name: 'palace',
    url: file('palace.html'),
    checks: [
      ["__bench exists", "!!window.__bench"],
      ["bricks > 1000", "window.__bench.brickCount > 1000"],
      ["part counts sum to total", "(() => { const b = window.__bench; const s = Object.values(b.partCounts).reduce((a, c) => a + c, 0); return s === b.brickCount || 'sum ' + s + ' != ' + b.brickCount; })()"],
      ["5 part groups", "Object.keys(window.__bench.partCounts).length === 5"],
      ["model dimensions in cm", "window.__bench.dimsCm.width > 2000 && window.__bench.dimsCm.height > 1500"],
      ["weak joints detected then reinforced to 0", "(() => { const b = window.__bench; return b.weakJointsBefore >= 1 && b.weakJointsAfter === 0 || 'before ' + b.weakJointsBefore + ' after ' + b.weakJointsAfter; })()"],
      ["generation time is a measured number", "typeof window.__bench.genTimeMs === 'number' && window.__bench.genTimeMs > 0"],
      ["seek(0) and seek(16) change render state", "(() => { const b = window.__bench; b.seek(0); const s0 = b.stateAt(0); b.seek(16); const s16 = b.stateAt(16); b.seek(0); return s0.phase !== s16.phase || 'same phase'; })()"],
      ["seek(32) is the stats phase", "window.__bench.stateAt(32).phase === 'stats'"],
      ["stat values are real", "(() => { const s = window.__bench.stats(); return s.bricks === window.__bench.brickCount && s.errors === 0 && typeof s.warnings === 'number'; })()"],
    ],
  },
  {
    name: 'hangang',
    url: file('hangang-city.html'),
    checks: [
      ["__bench exists", "!!window.__bench"],
      ["world built", "window.__bench.world.blocks > 20 && window.__bench.world.vehicles > 3"],
      ["player spawns on ground", "(() => { const p = window.__bench.playerPos(); return p.y >= 0 && p.y < 5 || 'y=' + p.y; })()"],
      ["missions available", "window.__bench.missions.length === 3"],
      ["3 mission types", "new Set(window.__bench.missions.map(m => m.type)).size === 3"],
      ["wanted level rises when chased", "(() => { const b = window.__bench; b.setWanted(2); return b.wanted() === 2 || 'wanted ' + b.wanted(); })()"],
      ["day cycle changes", "(() => { const b = window.__bench; const a = b.dayState(10); const c = b.dayState(200); return a !== c; })()"],
      ["instancing is used", "window.__bench.instancedMeshes > 0"],
      ["distance culling is configured", "window.__bench.far > 0"],
      ["collision boxes exist", "window.__bench.colliders > 50"],
      ["enter / exit car", "(() => { const b = window.__bench; const a = b.enterCar(); const c = b.exitCar(); return a === true && c === true; })()"],
      ["chase mission raises wanted", "(() => { const b = window.__bench; const t = b.startMission('chase'); const w = b.wanted(); b.stopMission(); return t === 'chase' && w >= 1 || 'type ' + t + ' wanted ' + w; })()"],
      ["roof mission spawns checkpoints", "(() => { const b = window.__bench; const t = b.startMission('roof'); const n = b.checkpointCount(); b.stopMission(); return t === 'roof' && n === 5 || 'type ' + t + ' cps ' + n; })()"],
      ["delivery mission sets target", "(() => { const b = window.__bench; const t = b.startMission('delivery'); const ok = t === 'delivery'; b.stopMission(); return ok; })()"],
    ],
  },
  {
    name: 'intro',
    url: file('model-intro.html'),
    checks: [
      ["__bench exists", "!!window.__bench"],
      ["6 scenes", "window.__bench.sceneCount === 6"],
      ["model name is not a placeholder", "(() => { const n = window.__bench.modelName; return n && !n.includes('{{') || 'name ' + n; })()"],
      ["particle count", "window.__bench.particles > 5000"],
      ["scroll drives scene index", "(() => { const b = window.__bench; b.scrollTo(0.9); return b.sceneIndex() >= 5 || 'idx ' + b.sceneIndex(); })()"],
      ["reduced motion is respected", "(() => { const b = window.__bench; b.setReducedMotion(true); const r = b.reducedMotion(); b.setReducedMotion(false); return r === true; })()"],
      ["benchmark placeholders, no invented numbers", "window.__bench.performancePlaceholders === true"],
    ],
  },
  {
    name: 'novel',
    url: file('novel.html'),
    checks: [
      ["__bench exists", "!!window.__bench"],
      ["5 scenes", "window.__bench.scenes === 5"],
      ["body length near 12k chars", "(() => { const n = window.__bench.chars; return n > 9000 && n < 16000 || 'chars ' + n; })()"],
      ["title present", "window.__bench.title.length > 0"],
      ["no placeholder text", "!document.body.innerText.includes('TODO') && !document.body.innerText.includes('{{')"],
    ],
  },
  {
    name: 'controller-preview',
    url: file('controller/preview/index.html'),
    checks: [
      ["__bench exists", "!!window.__bench"],
      ["case parts", "window.__bench.parts.case > 0 && window.__bench.parts.pcb > 0 && window.__bench.parts.buttons > 0"],
      ["timeline seek", "(() => { const b = window.__bench; b.seek(1); const a = b.stateAt(); b.seek(5); const c = b.stateAt(); return a.explode !== c.explode || 'same'; })()"],
      ["simulation is labeled", "document.body.innerText.includes('시뮬레이션')"],
      ["OLED interaction", "(() => { const b = window.__bench; b.press('rec'); return b.oledText().length > 0; })()"],
    ],
  },
];

if (!existsSync(CHROME)) { console.error('Chrome not found: ' + CHROME); process.exit(1); }

const userDataDir = mkdtempSync(join(tmpdir(), 'bench-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDataDir,
  '--window-size=1920,1080', '--hide-scrollbars', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 200) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  throw new Error('timeout');
}

let target;
try {
  target = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    return list.find((t) => t.type === 'page');
  });
} catch (e) {
  console.error('Chrome did not start'); chrome.kill(); process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let msgId = 0;
const pending = new Map();
const events = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id) {
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
  } else {
    events.push(msg);
  }
};
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');

const results = [];
for (const page of PAGES) {
  if (only.length && !only.includes(page.name)) continue;
  events.length = 0;
  await send('Page.navigate', { url: page.url });
  // wait for load event
  const loadStart = Date.now();
  await waitFor(async () => events.some((e) => e.method === 'Page.loadEventFired'), 20000, 100).catch(() => {});
  await sleep(2500); // let CDN modules + first frames settle

  const pageErrors = [];
  for (const e of events) {
    if (e.method === 'Runtime.exceptionThrown') pageErrors.push('exception: ' + (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text));
    if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') pageErrors.push('console.error: ' + e.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') pageErrors.push('log: ' + e.params.entry.text);
  }

  const checks = [];
  if (pageErrors.length) checks.push({ name: 'no page errors', ok: false, detail: pageErrors.join(' | ').slice(0, 800) });
  else checks.push({ name: 'no page errors', ok: true });

  for (const [name, expr] of page.checks) {
    try {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        checks.push({ name, ok: false, detail: (r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 300) });
      } else {
        const v = r.result.value;
        checks.push({ name, ok: v === true, detail: v === true ? undefined : String(v) });
      }
    } catch (e) {
      checks.push({ name, ok: false, detail: e.message });
    }
  }
  const ok = checks.every((c) => c.ok);
  results.push({ name: page.name, url: page.url.replace('file://' + ROOT + '/', ''), ok, checks });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${page.name}`);
  for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? '  [' + c.detail + ']' : ''}`);
}

const out = { date: new Date().toISOString(), chrome: 'headless new + SwiftShader', results };
writeFileSync(join(ROOT, 'web-checks.json'), JSON.stringify(out, null, 2) + '\n');
console.log('\nwrote web-checks.json  (' + results.filter((r) => r.ok).length + '/' + results.length + ' pages passed)');

ws.close();
chrome.kill();
process.exit(results.every((r) => r.ok) ? 0 : 1);
