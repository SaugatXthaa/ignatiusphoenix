// Task 181: local boot e2e — wave-3 extractors must surface (or honestly zero)
// on the real /stream path without breaking existing sources.
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 7166;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const t = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} ${extra}`); }
};

const server = spawn('node', ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });
server.on('exit', (code) => { if (code) console.log('server exited', code, bootLog.slice(-800)); });

try {
  // wait for boot
  let up = false;
  for (let i = 0; i < 30 && !up; i++) {
    await sleep(1000);
    try { const r = await fetch(`${BASE}/manifest.json`); up = r.ok; } catch { /* not yet */ }
  }
  t('server boots', up);
  if (!up) { console.log(bootLog.slice(-1500)); process.exit(1); }

  const manifest = await (await fetch(`${BASE}/manifest.json`)).json();
  t('manifest 1.4.19', manifest.version === '1.4.19', `got ${manifest.version}`);

  // Inception merged round — wave-3 hosts should either deliver or drop honestly
  const round = await (await fetch(`${BASE}/stream/movie/tt1375666.json`)).json();
  const streams = round.streams || [];
  t('inception round has streams', streams.length > 0, `got ${streams.length}`);

  // No error/external cards from the new extractors
  const errCards = streams.filter(s => /external url|error/i.test(s.name || s.title || '') && /veev|wishonly|streamhg|coflix/i.test(s.name || s.title || ''));
  t('no veev/wishonly/coflix error cards', errCards.length === 0, JSON.stringify(errCards.map(s => s.name || s.title).slice(0, 3)));

  // veev delivery canary: the Inception veev id is LIVE — expect a real MP4 card
  const veevCards = streams.filter(s => /veev/i.test(s.name || s.title || ''));
  console.log(`  [info] veev cards: ${veevCards.length}, first url host: ${(() => { try { return new URL(veevCards[0].url).hostname; } catch { return '?'; } })()}`);
  t('veev delivers a card on Inception', veevCards.length > 0);
  if (veevCards.length) {
    try {
      // local dev boots http-only — the card's https:// hostUrl scheme must be
      // downgraded for the probe (prod hostUrl is real https, no rewrite there)
      const localUrl = veevCards[0].url.replace('https://127.0.0.1', 'http://127.0.0.1');
      const pr = await fetch(localUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131', Range: 'bytes=0-16' }, signal: AbortSignal.timeout(30000) });
      const magic = Buffer.from(await pr.arrayBuffer());
      const isMp4 = pr.status === 206 || pr.status === 200;
      t('veev card URL answers 206/200', isMp4, `got ${pr.status} ${pr.headers.get('content-type')}`);
      console.log(`  [info] veev probe: ${pr.status} ${pr.headers.get('content-type')} magic=${magic.slice(4, 8).toString('ascii')}`);
    } catch (e) { t('veev card URL answers 206/200', false, e.message.slice(0, 60)); }
  }

  // uqload still resolves (regression canary)
  const uq = streams.filter(s => /uqload/i.test(s.title || '') || /uqload/i.test(s.url || ''));
  console.log(`  [info] uqload cards: ${uq.length}`);

  // direct probe the wishonly + veev paths via the debug route (exact extractor behavior)
  for (const [name, url] of [
    ['wishonly (Dark Knight /e/)', 'https://wishonly.site/e/164ahdvjmu5t'],
    ['veev (Dark Knight /e/)', 'https://veev.to/e/9nxhwc73becr'],
  ]) {
    try {
      const dbg = await fetch(`${BASE}/debug/extractor/test?u=${encodeURIComponent(url)}`);
      if (dbg.status === 404) { console.log(`  [info] no debug/extractor route (${name}) — skipping direct hook check`); continue; }
      const j = await dbg.json();
      console.log(`  [info] ${name}:`, JSON.stringify(j).slice(0, 220));
    } catch { /* debug route optional */ }
  }

  // series round regression canary
  const series = await (await fetch(`${BASE}/stream/series/tt0903747:1:1.json`)).json();
  t('breaking bad round has streams', (series.streams || []).length > 0, `got ${(series.streams || []).length}`);
} finally {
  server.kill('SIGTERM');
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
