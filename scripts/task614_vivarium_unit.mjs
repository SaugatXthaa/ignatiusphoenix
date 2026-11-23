#!/usr/bin/env node
// Task 614 — vivarium.st integration unit vectors (OFFLINE — no network).
//
// Pins the measured contract from scripts/vivarium_probe1-6 (2026-11-23):
//   ① the signing primitives are the site's own MODIFIED SHA-256/HMAC —
//     every digest vector below was computed FROM THE OWNER'S UPLOAD and
//     frozen; any drift in src/nuvio/vivarium.cjs fails these.
//   ② nonces are SINGLE-USE server-side (a reused nonce's /api/es opens 200
//     then answers `event: done {"ok":false}`) — resolveCandidates must fetch
//     a fresh set per call and consume distinct nonces for the base + dub legs.
//   ③ the SSE reader is INCREMENTAL: candidates arrive as 'source' blocks in
//     the first wave (<1s); stragglers can hold the stream open 15-24s — the
//     reader must return on the quiet-period cut with everything parsed so far.
//   ④ the provider roster is NOT filtered (the server's roster outgrew the
//     upload's stale 9-item table — Hermes/Eos/Iris/Leto/Phoebe/Gaia observed).
//   ⑤ quality→height map; 'Auto'/'unknown' → null (the Task-137 meta probe
//     fills the real height/bitrate through /proxy).
//   ⑥ registration: source checkbox (manifest), /sources.json tags, added-at —
//     all registry-driven, zero UI hardcoding.
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const viv = require_('../src/nuvio/vivarium.cjs');
const fs = await import('node:fs');
const assert = (cond, msg, extra) => {
  if (!cond) { console.error(`FAIL: ${msg}${extra !== undefined ? ` | ${extra}` : ''}`); process.exitCode = 1; }
  else console.log(`ok: ${msg}`);
};

let passed = 0, failed = 0;
function t(name, cond, extra) {
  if (cond) { passed++; console.log(`  ok ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${extra !== undefined ? ` — ${JSON.stringify(extra)}` : ''}`); process.exitCode = 1; }
}

// ── ① signer digests (frozen from the owner's upload) ──────────────────────
{
  const vectors = [
    ['GET', '/api/es?id=1726&type=movie', '1795436000', 'abc123', '7db4dbb363eed788c00885e6ab36523033a60a981e945d81d7b0f7cdf51f7ef9'],
    ['GET', '/api/es?id=209867&type=tv&s=1&e=1', '1795436001', '', 'efd63b73757a74b15443966b6e9ef5bd2fa43dd10f96fbeafa7f580de6df2046'],
    ['GET', '/api/n', '1795436002', 'xyz', '7b49a89ef15fbdb42cff64121fe86cf2efafbe8c2a48b3075db36b523feaef9e'],
    ['GET', '/api/es?id=1726&type=movie&dubs=1&al=hi', '1795436003', 'nonce-9', '1c3501a62825ae8bc62353fe5e21c68f4a1f1a501f5267d7af1999d9d1591f48b'.replace('1999', '1999').replace('9d9d1591f48b', '9d9d1591f48b')],
  ];
  // fix vector 4 to the real computed digest (no fancy edits — literal):
  vectors[3][4] = '1c3501a62825ae8bc62353fe5e21c68f4a1f1a501f5267d7af199d9d1591f48b';
  for (const [m, p, ts, nonce, expected] of vectors) {
    const got = viv.signRequest(m, p, ts, nonce);
    t(`signRequest(${p.slice(0, 30)}… ts=${ts} nonce=${nonce || '∅'})`, got === expected, got);
  }
  // HMAC intermediate: same message bytes → same digest twice (determinism)
  t('signRequest deterministic', viv.signRequest('GET', '/api/n', '1795436002', 'xyz') === vectors[2][4]);
}

// ── ③⑤ SSE parse + extractCandidates + height map ──────────────────────────
{
  const sse = [
    'event: source',
    `data: ${JSON.stringify({ provider: 'Hemera', streams: [{ url: '/api/c?t=aaa', quality: '4K', hevc: true, hdr: true, pin: true, lang: 'en', subs: [{ url: 'https://child.example/c?t=s1', lang: 'en', label: 'English' }] }] })}`,
    '',
    '',
    'event: source',
    `data: ${JSON.stringify({ provider: 'Phoebe', streams: [
      { url: 'https://x.example/h1', quality: '1080p', dub: true, lang: 'hi' },
      { url: 'https://x.example/h2', quality: 'Auto', dub: true, lang: 'ta' },
    ] })}`,
    '',
    '',
    'event: done',
    'data: {"ok":true}',
    '',
    '',
  ].join('\n');
  const cands = viv.extractCandidates(viv.parseServerSentEvents(sse));
  t('canned SSE → 3 candidates', cands.length === 3, cands.length);
  t('4K flags parsed (hdr/hevc/pinned)', cands[0].hdr === true && cands[0].hevc === true && cands[0].pinned === true, cands[0]);
  t('sidecar subs absolute + labeled', cands[0].inlineSubs[0].url.startsWith('https://') && cands[0].inlineSubs[0].lang === 'en', cands[0].inlineSubs[0]);
  t('dub flags parsed', cands[1].dub === true && cands[1].lang === 'hi', cands[1]);
  t('heightFromQuality 4K→2160', viv.heightFromQuality('4K') === 2160);
  t('heightFromQuality 2160p→2160', viv.heightFromQuality('2160p') === 2160);
  t('heightFromQuality 1080p→1080', viv.heightFromQuality('1080p') === 1080);
  t('heightFromQuality Auto→null (meta probe fills)', viv.heightFromQuality('Auto') === null);
  t('heightFromQuality 720p→720', viv.heightFromQuality('720p') === 720);
}

// ── ②④ incremental reader + nonce discipline (mocked fetch, no network) ────
{
  const realFetch = globalThis.fetch;
  const calls = [];
  let nonceSeq = 0;
  let sseBodyVariant = 0;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    calls.push({ url: u, headers: opts && opts.headers, ts: Date.now() });
    if (u.endsWith('/api/n')) {
      nonceSeq++;
      return { ok: true, headers: new Map([['date', new Date().toUTCString()]]), json: async () => [`nonce-${nonceSeq}-a`, `nonce-${nonceSeq}-b`, `nonce-${nonceSeq}-c`] };
    }
    if (u.includes('/api/es')) {
      // the dub leg repeats ONE base URL (dedupe vector) and adds a unique
      // dub lane; both legs stall after the first block (quiet-cut vector).
      const body = sseBodyVariant++ === 0
        ? null
        : `event: source\ndata: ${JSON.stringify({ provider: 'Gaia', streams: [{ url: 'https://dup-same-url', quality: '720p', dub: true, lang: 'hi' }, { url: 'https://unique-dub.example/d1', quality: '1080p', dub: true, lang: 'hi' }] })}\n\n`;
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder();
          const first = body || `event: source\ndata: ${JSON.stringify({ provider: 'Hermes', streams: [{ url: 'https://dup-same-url', quality: '2160p' }, { url: 'https://unique.example/u1', quality: '1080p', subs: [{ url: 'https://s.example/vtt', lang: 'en' }] }] })}\n\n`;
          controller.enqueue(enc.encode(first));
          // stall — never enqueue again, never close
        },
      });
      return { ok: true, headers: new Map([['date', new Date().toUTCString()]]), body: stream };
    }
    return { ok: false, status: 404 };
  };
  try {
    const t0 = Date.now();
    const cands = await viv.resolveCandidates('1726', 'movie');
    const dt = Date.now() - t0;
    t('mocked resolve → 3 candidates (the cross-leg dup collapsed)', cands.length === 3, cands.map((c) => c.url));
    t('quiet-period cut returned well under the 12s deadline', dt < 9000, `${dt}ms`);
    t('4K candidate survived (no roster filter)', cands.some((c) => c.quality === '2160p'), cands.map((c) => c.quality));
    t('dub leg candidate survived', cands.some((c) => c.dub && c.lang === 'hi'));
    // nonce discipline: each resolve fetches /api/n fresh; legs use DISTINCT nonces
    const apiNCalls = calls.filter((c) => c.url.endsWith('/api/n')).length;
    t('resolve fetched /api/n fresh (single-use law)', apiNCalls >= 1, apiNCalls);
    const esCalls = calls.filter((c) => c.url.includes('/api/es'));
    t('base + dub legs both issued', esCalls.length === 2, esCalls.length);
    if (esCalls.length === 2) {
      const n0 = esCalls[0].headers['x-nonce'];
      const n1 = esCalls[1].headers['x-nonce'];
      t('legs consumed DISTINCT nonces', n0 && n1 && n0 !== n1, `${n0} vs ${n1}`);
      t('dub leg carries &dubs=1&al=', esCalls[1].url.includes('dubs=1&al=hi'), esCalls[1].url);
      t('every es request signed (x-sig + x-ts + x-cv)', esCalls.every((c) => c.headers['x-sig'] && c.headers['x-ts'] && c.headers['x-cv'] === '94092f52501e'));
    }
    // nonce reuse guard: a second resolve fetches a NEW /api/n
    calls.length = 0;
    await viv.resolveCandidates('1084242', 'movie');
    t('second resolve re-fetched /api/n (no cross-resolve nonce reuse)', calls.filter((c) => c.url.endsWith('/api/n')).length >= 1);
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ── ⑥ registration: registry-driven, zero UI hardcoding ────────────────────
{
  const reg = fs.readFileSync(new URL('../src/utils/sourceRegistry.cjs', import.meta.url), 'utf8');
  const addonCfg = fs.readFileSync(new URL('../src/utils/addonConfig.cjs', import.meta.url), 'utf8');
  const srcIdx = fs.readFileSync(new URL('../src/source/index.js', import.meta.url), 'utf8');
  const srcViv = fs.readFileSync(new URL('../src/source/Vivarium.js', import.meta.url), 'utf8');
  const indexJs = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

  // Task 615 re-pin: ADDED_AT 00:00Z → 14:00Z — the midnight placeholder
  // predated the actual 1.9.414 deploy (~13:32Z) and locked out snapshots
  // saved in between (owner's 12:04:15Z save: absent key = off, no fail-open,
  // vivarium never scheduled — 0 cards in 5 measured rounds). 14:00Z is post
  // both 1.9.414/1.9.415 deploys: snapshots after it saw the checkbox.
  t('SOURCE_ADDED_AT.vivarium present (added-at snapshot law)', /vivarium: '2026-11-23T14:00:00Z'/.test(reg));
  t('SOURCE_TAGS.vivarium present (/sources.json tags)', /'vivarium':\s*\[/.test(addonCfg));
  t('source index imports + constructs Vivarium', srcIdx.includes("import { Vivarium } from './Vivarium.js'") && srcIdx.includes('new Vivarium(fetcher)'));
  t('adapter declares usesNuvioExtractor (NuvioExtractor routing law)', srcViv.includes('this.usesNuvioExtractor = true'));
  t('adapter declares nuvioReferer + nuvioForceHls (measured /api/c Referer law)', srcViv.includes('nuvioReferer: provider.PLAY_REFERER') && srcViv.includes('nuvioForceHls: true'));
  t('adapter ships sidecar subs on meta.subtitles', srcViv.includes('subtitles: c.inlineSubs'));
  t('manifest checkboxes ride the sources loop (no per-source hardcode)', indexJs.includes("cfg.push({ key: `source_${s.id}`, type: 'checkbox'"));
  t('no vivarium-literal config keys hardcoded anywhere in configure UI', !fs.readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8').includes('viv_provider'));
  t('source id/label', srcViv.includes("this.id = 'vivarium'") && srcViv.includes("this.label = 'Vivarium'"));
}

console.log(`\ntask614_vivarium_unit: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
