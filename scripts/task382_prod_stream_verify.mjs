#!/usr/bin/env node
// Task 382 — PROD /stream formatter verification: the REAL engine renders
// REAL cards on the live deployment.
//   V1  TamTaro preset via segment config → live movie cards carry the
//       TamTaro name law (4K glyph / resolution) + PhoeniX addon footer.
//   V2  Default (empty pair) → native card names (the 🐦‍🔥 PhoeniX native law).
//   V3  Legacy pair ({stream.provider}/{stream.fullTitle}) via segment →
//       native cards (the migration law — NOT {invalid_expression}).
//   V4  Broken template via segment → the literal/marker error law on real
//       cards (same-to-same with AIOStreams).
//   V5  The library entry from the prod loop E2E renders through a REAL
//       account config (store-win) — skipped here (account deleted; covered
//       by the E2E's own store roundtrip).
import zlib from 'zlib';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const MOVIE = 'tt1375666'; // Inception — dense live coverage
const seg = (config) => 'z' + zlib.deflateRawSync(JSON.stringify(config)).toString('base64url');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };
const j = async (url, timeoutMs = 150000) => {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try { const r = await fetch(url, { signal: ctl.signal }); return { status: r.status, body: await r.json().catch(() => null) }; }
  finally { clearTimeout(t); }
};

// pull the REAL TamTaro template from the synced presets (no hand-typing)
import fs from 'node:fs';
const src = fs.readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
const pStart = src.indexOf('const FORMATTER_PRESETS = {');
const pEnd = src.indexOf('\n};', pStart);
const PRESETS = new Function(`${src.slice(pStart, pEnd + 3)}; return FORMATTER_PRESETS;`)();
const tt = PRESETS.tamtaro;

// V1: TamTaro over live cards
{
  const r = await j(`${BASE}/${encodeURIComponent(seg({ formatter_name: tt.name, formatter_description: tt.description }))}/stream/movie/${MOVIE}.json`);
  const streams = r.body?.streams || [];
  const withName = streams.filter(s => /\(\s*4K\s*|\d+p\s*\)/.test(s.name || '') || /2160p|1080p|720p|4K/.test(s.name || ''));
  const phx = streams.filter(s => (s.name || '').includes('PhoeniX') || (s.title || '').includes('PhoeniX'));
  const invalid = streams.filter(s => (s.name || '').includes('invalid_expression') || (s.title || '').includes('invalid_expression'));
  ok('V1 TamTaro renders on live cards', streams.length > 5 && withName.length > 0 && phx.length > 0, `${streams.length} cards, ${withName.length} named, ${phx.length} branded`);
  ok('V1 zero invalid markers on TamTaro cards', invalid.length === 0, `${invalid.length} markers`);
}

// V2: Default (empty pair) → native cards
{
  const r = await j(`${BASE}/${encodeURIComponent(seg({}))}/stream/movie/${MOVIE}.json`);
  const streams = r.body?.streams || [];
  const native = streams.filter(s => (s.name || '').includes('🐦‍🔥') || (s.name || '').includes('PhoeniX'));
  const invalid = streams.filter(s => (s.name || '').includes('invalid_expression'));
  ok('V2 Default renders NATIVE cards', streams.length > 5 && native.length > 0, `${streams.length} cards, ${native.length} native`);
  ok('V2 zero invalid markers on Default', invalid.length === 0);
}

await new Promise(res => setTimeout(res, 15000)); // pacing — the stream tier throttles back-to-back rounds (0-card windows measured)
// V3: legacy pair → native (migration law on the wire)
{
  const r = await j(`${BASE}/${encodeURIComponent(seg({ formatter_name: '{stream.provider}', formatter_description: '{stream.fullTitle}' }))}/stream/movie/${MOVIE}.json`);
  let streams = r.body?.streams || [];
  if (!streams.length) { await new Promise(res => setTimeout(res, 12000)); const r2 = await j(`${BASE}/${encodeURIComponent(seg({ formatter_name: '{stream.provider}', formatter_description: '{stream.fullTitle}' }))}/stream/movie/${MOVIE}.json`); streams = r2.body?.streams || []; }
  const native = streams.filter(s => (s.name || '').includes('🐦‍🔥') || (s.name || '').includes('PhoeniX'));
  const invalid = streams.filter(s => (s.name || '').includes('invalid_expression'));
  ok('V3 legacy pair migrates to NATIVE cards on prod', streams.length > 5 && native.length > 0 && invalid.length === 0, `${streams.length} cards, ${native.length} native, ${invalid.length} markers`);
}

await new Promise(res => setTimeout(res, 15000)); // pacing
// V4: broken template → the literal error law on real cards
{
  const BAD = '{stream.resolution::exists["unterminated';
  const r = await j(`${BASE}/${encodeURIComponent(seg({ formatter_name: BAD }))}/stream/movie/${MOVIE}.json`);
  let streams = r.body?.streams || [];
  if (!streams.length) { await new Promise(res => setTimeout(res, 12000)); const r2 = await j(`${BASE}/${encodeURIComponent(seg({ formatter_name: BAD }))}/stream/movie/${MOVIE}.json`); streams = r2.body?.streams || []; }
  const literal = streams.filter(s => (s.name || '').includes(BAD));
  ok('V4 broken template renders the literal on live cards (AIOStreams law)', streams.length > 0 && literal.length === streams.length, `${streams.length} cards, ${literal.length} literal`);
}

console.log(`\n═══ PROD /STREAM VERIFY: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
