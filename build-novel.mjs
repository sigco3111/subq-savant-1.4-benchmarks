#!/usr/bin/env node
// Builds novel.html (reading page) from novel.md. Run: node build-novel.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const md = readFileSync('novel.md', 'utf8');
const lines = md.split('\n');
let title = '낱자';
const chapters = [];
let cur = null;
let intro = [];
let structure = [];
let mode = 'intro';
for (const raw of lines) {
  const line = raw.trimEnd();
  if (line.startsWith('# ')) { title = line.slice(2).trim(); continue; }
  if (line.startsWith('## 다섯 장면')) { mode = 'structure'; continue; }
  if (line.startsWith('## ')) {
    cur = { title: line.slice(3).trim(), paras: [] };
    chapters.push(cur);
    mode = 'chapter';
    continue;
  }
  if (line === '---') continue;
  if (mode === 'structure') { if (line.startsWith('1.')) structure.push(line); continue; }
  if (mode === 'intro') { if (line.trim()) intro.push(line); continue; }
  if (!cur) continue;
  if (!line.trim()) { cur.paras.push(''); continue; }
  cur.paras.push(line);
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const bodyText = chapters.flatMap((c) => c.paras).join('\n');
const chars = bodyText.replace(/\n+/g, '\n').trim().length; // manuscript count, spaces included
const charsNoSpace = chars - (bodyText.match(/\s/g) || []).length;

const renderPara = (p) => {
  if (p.startsWith('> ')) return `<blockquote>${esc(p.slice(2))}</blockquote>`;
  if (p.startsWith('>')) return `<blockquote>${esc(p.slice(1).trim())}</blockquote>`;
  return `<p>${esc(p)}</p>`;
};
const chapterHtml = chapters.map((c, i) => `
  <section class="chapter" id="ch${i + 1}">
    <h2><span class="num">${String(i + 1).padStart(2, '0')}</span>${esc(c.title.replace(/^\d+\.\s*/, ''))}</h2>
    ${c.paras.map(renderPara).join('\n')}
  </section>`).join('\n');

const toc = chapters.map((c, i) => `<a href="#ch${i + 1}">${String(i + 1).padStart(2, '0')} ${esc(c.title.replace(/^\d+\.\s*/, ''))}</a>`).join('');

const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · 단편</title>
<style>
  :root {
    --paper: #F4EFE4; --ink: #22201C; --ink-soft: rgba(34,32,28,.62); --accent: #8C4A2F;
    --rule: rgba(34,32,28,.16); --serif: "Iowan Old Style", "Palatino", Georgia, "Apple SD Gothic Neo", serif;
    --mono: ui-monospace, "SF Mono", Menlo, monospace;
  }
  html.dark { --paper: #17150F; --ink: #E8E1D2; --ink-soft: rgba(232,225,210,.6); --accent: #D08A5E; --rule: rgba(232,225,210,.16); }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--paper); color: var(--ink); }
  body { font-family: var(--serif); transition: background .4s, color .4s; }
  #progress { position: fixed; top: 0; left: 0; height: 2px; background: var(--accent); width: 0; z-index: 10; }
  #topbar { position: fixed; top: 0; right: 0; padding: 14px 18px; z-index: 9; }
  #theme { border: 1px solid var(--rule); background: transparent; color: var(--ink); width: 38px; height: 38px; border-radius: 50%; cursor: pointer; font-size: 15px; }
  main { max-width: 660px; margin: 0 auto; padding: 12vh 28px 20vh; }
  header .kicker { font-family: var(--mono); font-size: 11px; letter-spacing: .3em; color: var(--accent); margin-bottom: 18px; }
  h1 { font-size: clamp(46px, 9vw, 84px); margin: 0 0 26px; font-weight: 500; letter-spacing: .02em; }
  .lede { color: var(--ink-soft); line-height: 1.9; font-size: 15px; max-width: 56ch; }
  .meta { display: flex; gap: 22px; flex-wrap: wrap; margin-top: 26px; font-family: var(--mono); font-size: 11px; color: var(--ink-soft); }
  .meta b { color: var(--ink); font-weight: 500; }
  nav { margin: 52px 0 0; padding: 20px 0; border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule); display: flex; flex-wrap: wrap; gap: 8px 22px; }
  nav a { color: var(--ink); text-decoration: none; font-family: var(--mono); font-size: 12px; letter-spacing: .04em; }
  nav a:hover { color: var(--accent); }
  .chapter { margin-top: 16vh; }
  .chapter h2 { font-size: 26px; font-weight: 500; margin: 0 0 34px; display: flex; align-items: baseline; gap: 16px; }
  .chapter .num { font-family: var(--mono); font-size: 11px; color: var(--accent); letter-spacing: .2em; }
  .chapter p { font-size: 17.5px; line-height: 2.0; margin: 0 0 1.25em; word-break: keep-all; }
  blockquote { margin: 1.6em 0 1.6em 1.2em; padding: 6px 0 6px 20px; border-left: 2px solid var(--accent);
    color: var(--ink-soft); font-size: 16px; line-height: 1.9; }
  footer { margin-top: 18vh; padding-top: 26px; border-top: 1px solid var(--rule); font-family: var(--mono); font-size: 11px; color: var(--ink-soft); line-height: 1.9; }
  @media (max-width: 560px) { main { padding: 10vh 20px 16vh; } .chapter p { font-size: 16.5px; line-height: 1.95; } }
</style>
</head>
<body>
<div id="progress"></div>
<div id="topbar"><button id="theme" aria-label="밤낮 전환">◐</button></div>
<main>
  <header>
    <div class="kicker">SHORT FICTION · 한국어 단편</div>
    <h1>${esc(title)}</h1>
    <div class="lede">${intro.map(esc).join('<br>')}</div>
    <div class="meta"><span>본문 <b>${chars.toLocaleString('ko-KR')}</b>자 (공백 포함)</span><span>장면 <b>${chapters.length}</b></span><span>주제 <b>기억 · 활자 · 을지로</b></span></div>
    <nav>${toc}</nav>
  </header>
${chapterHtml}
  <footer>
    ${esc(title)} · 다섯 장면의 단편<br>
    본 페이지는 novel.md 원고에서 생성되었습니다 (build-novel.mjs).
  </footer>
</main>
<script>
  const root = document.documentElement;
  document.getElementById('theme').addEventListener('click', () => root.classList.toggle('dark'));
  const bar = document.getElementById('progress');
  addEventListener('scroll', () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.width = (max > 0 ? scrollY / max * 100 : 0) + '%';
  }, { passive: true });
</script>
<script>
window.__bench = {
  title: ${JSON.stringify(title)},
  scenes: ${chapters.length},
  chars: ${chars},
  charsNoSpace: ${charsNoSpace},
};
</script>
</body>
</html>
`;
writeFileSync('novel.html', html);
console.log('novel.html written · chars(with spaces):', chars, '· no spaces:', charsNoSpace, '· chapters:', chapters.length);
