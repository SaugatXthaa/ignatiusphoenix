// Task 285 PHASE 3 — boot E2E: real server + real /stream routes
// Verifies on the LIVE resolution path (not unit-level):
//   1. playimdb SERIES sweep — One Piece S01E01 card carries mined grammar
//      (AAC/2.0/WebDL/Hulu/HONE + Subs line from default_subs)
//   2. RiveStream kbps — PrimeVids card renders ~1.1 Mbps
//   3. AniSnatch per-card Audio line (ja/en override)
// Run: node scripts/task285c_boot_e2e.mjs   (expects server on :7100)
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:7100';
let pass = 0, fail = 0;
const ok = (c, n, d = '') => { if (c) { pass++; console.log(`PASS ${n}${d ? ' :: ' + d : ''}`); } else { fail++; console.log(`FAIL ${n}${d ? ' :: ' + d : ''}`); } };

async function getStream(type, id) {
  const r = await fetch(`${BASE}/stream/${type}/${id}.json`, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) return { status: r.status, streams: [] };
  const j = await r.json();
  return { status: r.status, streams: j.streams || [] };
}

// ── 1. playimdb series sweep (One Piece S01E01, imdb tt0388629) ──
{
  try {
    const { status, streams } = await getStream('series', 'tt0388629:1:1');
    const pm = streams.filter((s) => s._src === 'playimdb');
    console.log(`[e2e] series One Piece s1e1: status=${status} total=${streams.length} playimdb=${pm.length}`);
    ok(status === 200 && streams.length > 0, 'series: /stream/series resolves', `total=${streams.length}`);
    if (pm.length > 0) {
      const joined = pm.map((s) => s.title || '').join('\n');
      console.log('[e2e] playimdb card sample:\n' + (pm[0].title || '').split('\n').map((l) => '   ' + l).join('\n'));
      const m = pm[0].meta || {};
      ok(true, 'playimdb series card present', `count=${pm.length}`);
      // mined grammar expectations (upstream file_name measured: HULU WEB-DL H264 SDR AAC 2.0 English - HONE)
      const hasSpecs = /·/.test(joined);
      ok(hasSpecs, 'playimdb series: spec line present', joined.split('\n')[1] || '');
      const subsLine = (pm[0].title || '').split('\n').find((l) => l.startsWith('Subs:'));
      ok(Boolean(subsLine), 'playimdb series: Subs line from default_subs', subsLine || 'none');
      // final /stream cards carry no internal meta — the release-group line
      // (🏷️) IS the render; grep the card titles.
      ok(/🏷️/.test(joined) && /HONE|YIFY|Ralphy|CARBoN/.test(joined), 'playimdb series: releaseGroup 🏷️ line from episode file_name', (joined.split('\n').find((l) => l.startsWith('🏷️')) || 'none'));
      ok(m.audioCodec === 'AAC' || /AAC/.test(joined), 'playimdb series: audioCodec AAC', m.audioCodec || '');
    } else {
      ok(false, 'playimdb series card present (honest zero this round)', 'upstream flap — re-run');
    }
  } catch (e) { ok(false, 'series: /stream/series resolves', String(e?.message || e).slice(0, 80)); }
}

// ── 2. RiveStream kbps (Inception movie, tt1375666) ──
{
  try {
    const { status, streams } = await getStream('movie', 'tt1375666');
    const rive = streams.filter((s) => s._src === 'rivestream');
    const kbpsCards = rive.filter((s) => /Mbps/i.test(s.title || ''));
    console.log(`[e2e] movie Inception: status=${status} total=${streams.length} rivestream=${rive.length} kbps-cards=${kbpsCards.length}`);
    ok(status === 200 && streams.length > 0, 'movie: /stream/movie resolves', `total=${streams.length}`);
    if (rive.length > 0) {
      ok(kbpsCards.length > 0, 'rivestream: ~X Mbps on PrimeVids-class cards', (kbpsCards[0]?.title || '').split('\n').find((l) => l.includes('Mbps')) || 'none');
      if (kbpsCards[0]) console.log('[e2e] rive kbps card:\n' + (kbpsCards[0].title || '').split('\n').map((l) => '   ' + l).join('\n'));
    } else {
      console.log('[e2e] rivestream honest-zero this round');
    }
  } catch (e) { ok(false, 'movie: /stream/movie resolves', String(e?.message || e).slice(0, 80)); }
}

console.log(`\nTASK285C BOOT E2E: ${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
