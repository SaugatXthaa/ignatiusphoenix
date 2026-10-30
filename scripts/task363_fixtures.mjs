// Task 363 — vidly/cineby fixtures: flight-reference extraction + sealed-row
// shipping + gogoanime wave-50 promotion. Offline units + one live round.
'use strict';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const vidly = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vidly.cjs');
const fs = await import('node:fs');
const path = await import('node:path');

let pass = 0, fail = 0;
const t = (name, fn) => Promise.resolve().then(fn)
  .then(() => { pass++; console.log('  ✓', name); })
  .catch((e) => { fail++; console.log('  ✗', name, '—', e?.message || e); });

console.log('\n── A: flight-reference extraction (2026-10-27 page shape) ──');
const pagePath = '/tmp/vidly_sandbox.html';
const havePage = fs.existsSync(pagePath);

await t('captured reference-shaped embed page extracts props (sealed $N → v1. row)', () => {
  if (!havePage) throw new Error('fixture page missing');
  const props = vidly.extractPlayerProps(fs.readFileSync(pagePath, 'utf8'));
  if (!props) throw new Error('extractPlayerProps returned null');
  if (!/^v1\./.test(props.sealed)) throw new Error('sealed not v1.: ' + String(props.sealed).slice(0, 20));
  if (!/^[a-z0-9]+\./.test(props.token)) throw new Error('token shape bad');
});

await t('sealed decodes: 7 servers + default-provider streams present', () => {
  const props = vidly.extractPlayerProps(fs.readFileSync(pagePath, 'utf8'));
  const d = vidly.decodeSealed(props.sealed);
  if ((d.servers || []).length !== 7) throw new Error('servers ' + (d.servers || []).length);
  if (!Array.isArray(d.streams) || d.streams.length < 4) throw new Error('sealed streams ' + (d.streams || []).length);
  if (!d.provider?.id) throw new Error('provider.id missing (freeServer skip depends on it)');
});

await t('inline-shape regression: old "sealed":"v1." pages still extract', () => {
  const inline = '<div>self.__next_f.push([1,"{\\"sealed\\":\\"v1.ABCdef-_123\\",\\"token\\":\\"abc.def\\"}"])</div>';
  const p = vidly.extractPlayerProps(inline);
  if (!p || p.sealed !== 'v1.ABCdef-_123' || p.token !== 'abc.def') throw new Error('inline extraction broken');
});

await t('challenge/empty page → null props (honest zero)', () => {
  if (vidly.extractPlayerProps('<html><body>Just a moment...</body></html>') !== null) throw new Error('should be null');
  if (vidly.extractPlayerProps('') !== null) throw new Error('should be null');
});

console.log('\n── B: gogoanime wave-50 promotion (Task 363) ──');
await t('orderSourcesForRequest: gogoanime starts at wave 50 on series', async () => {
  const mod = await import('/home/z/my-project/phoenix-analysis/src/utils/StreamResolver.js');
  const fake = [{ id: 'gogoanime', contentTypes: ['series'] }, { id: 'animo', contentTypes: ['series'] }, { id: 'hianime', contentTypes: ['series'] }];
  const order = mod.orderSourcesForRequest(fake, 'series');
  const idx = (id) => order.findIndex(s => s.id === id);
  if (idx('gogoanime') === -1) throw new Error('gogoanime not scheduled');
  // gogoanime (50) must start BEFORE the plain anime-only tier (100)
  if (idx('gogoanime') > idx('hianime')) throw new Error(`gogoanime at ${idx('gogoanime')} after hianime at ${idx('hianime')}`);
  // and ride the promoted tier (adjacent to animo, both 50)
  if (Math.abs(idx('gogoanime') - idx('animo')) > 1) throw new Error('gogoanime not adjacent to the wave-50 tier');
});

await t('movie requests: gogoanime stays behind the anime-verdict gate', async () => {
  const mod = await import('/home/z/my-project/phoenix-analysis/src/utils/StreamResolver.js');
  const fake = [{ id: 'gogoanime', contentTypes: ['series'] }];
  const order = mod.orderSourcesForRequest(fake, 'movie', false);
  if (order.length !== 0) throw new Error('gogoanime scheduled on a non-anime movie');
});

console.log(`\n═══ task363 fixtures: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
