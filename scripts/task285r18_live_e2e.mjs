// Task 285 r18 LIVE e2e (node) — the full keyless subtitle layer through the
// REAL HTTP routes on a locally booted server (zero keys, en primary + ko
// secondary + dual on). Proves: /subtitles answers with tracks from the
// keyless providers, a secondary single materializes, the dual track
// materializes with the repo format, and /stream cards carry the tracks.
// Run: node scripts/task285r18_live_e2e.mjs   (boots + kills its own server)

import { spawn } from 'node:child_process';

const PORT = process.env.PORT || 7335;
const BASE = `http://127.0.0.1:${PORT}`;
const Q = 'sub_langs_primary=en&sub_langs_secondary=ko&sub_dual=on';

let pass = 0, fail = 0;
const ck = (name, ok) => { if (ok) { pass++; console.log(`  PASS: ${name}`); } else { fail++; console.log(`  FAIL: ${name}`); } };

const srv = spawn(process.execPath, ['src/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
const srvLog = [];
srv.stdout.on('data', (d) => srvLog.push(String(d)));
srv.stderr.on('data', (d) => srvLog.push(String(d)));

async function waitForBoot() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

try {
  const up = await waitForBoot();
  ck('server boots (zero-DB fail-soft mode)', up);
  if (!up) throw new Error('no server');

  // Local server has no TLS termination — the tracks' hostUrl is built for
  // the real https deployment; rewrite to the local http origin for probing.
  const toLocal = (u) => String(u).replace(/^https:\/\/[^/]+/, BASE);

  // 1) /subtitles zero-key with en+ko+dual
  const sub = await (await fetch(`${BASE}/subtitles/movie/tt1375666.json?${Q}`, { signal: AbortSignal.timeout(90000) })).json();
  const tracks = sub.subtitles || [];
  const dual = tracks.find((t) => /Dual \(/.test(t.label || t.SubtitlesName || ''));
  const koSingle = tracks.find((t) => !/Dual \(/.test(t.label || '') && ((t.lang === 'ko') || /Korean/i.test(t.label || t.SubtitlesName || '')));
  ck(`/subtitles answers ${tracks.length} tracks (>=3, ZERO keys)`, tracks.length >= 3);
  ck('a Dual (ENG+KOR) track is listed', Boolean(dual));

  // 2) dual materializes with the repo format
  if (dual) {
    const vtt = await (await fetch(toLocal(dual.url), { signal: AbortSignal.timeout(30000) })).text();
    const hasBold = vtt.includes('<b>');
    const hasKorean = /[\uac00-\ud7af]/.test(vtt);
    const hasMarker = vtt.includes('\u203a');
    ck(`dual materializes ${vtt.length}B with <b> lines`, vtt.length > 2000 && hasBold);
    ck('dual carries Korean secondary text', hasKorean);
    ck('dual carries the › secondary marker (repo format)', hasMarker);
  } else { ck('dual track URL present', false); ck('dual bold', false); ck('dual korean', false); ck('dual marker', false); }

  // 3) a single secondary (ko) track materializes
  if (koSingle) {
    const kvtt = await (await fetch(toLocal(koSingle.url), { signal: AbortSignal.timeout(30000) })).text();
    const kkor = /[\uac00-\ud7af]/.test(kvtt);
    ck(`ko single materializes ${kvtt.length}B with Korean text`, kvtt.length > 2000 && kkor);
  } else ck('ko single track URL present', false);

  // 4) /stream cards carry the keyless tracks (ctx.subSyncId shared fingerprint)
  const stream = await (await fetch(`${BASE}/stream/movie/tt1375666.json?${Q}`, { signal: AbortSignal.timeout(90000) })).json();
  const cards = stream.streams || [];
  let cardsWithKo = 0;
  for (const s of cards) {
    if ((s.subtitles || []).some((t) => /Korean|Dual/i.test(t.lang || ''))) { cardsWithKo++; break; }
  }
  ck(`/stream (${cards.length} cards) carry ko/dual subtitle tracks`, cardsWithKo > 0);
} catch (e) {
  fail++;
  console.log('  FAIL: e2e aborted:', e?.message || e);
  console.log(srvLog.slice(-30).join(''));
} finally {
  srv.kill('SIGKILL');
}

console.log(`\nR18 LIVE E2E: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
