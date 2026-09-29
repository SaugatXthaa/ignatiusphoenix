// Task 140 — live-test the UPLOADED Animo.js / Anikage.js scrapers as-is
// (globals injected exactly like their host environment does) and then
// verify the returned stream URLs actually serve playable bytes.
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const TMDB_KEY = '439c478a771f35c05022f9feabcca01c';

globalThis.TMDB_API_KEY = TMDB_KEY;
globalThis.SCRAPER_SETTINGS = { audio: 'both' };

const WHICH = process.argv[2] || 'both';
const TMDB_ID = process.argv[3] || '209867'; // Sousou no Frieren (TV)
const TYPE = process.argv[4] || 'tv';
const SEASON = process.argv[5] || '1';
const EP = process.argv[6] || '1';

async function testModule(name, path) {
  console.log(`\n========== ${name} ==========`);
  const t0 = Date.now();
  let mod;
  try {
    mod = require_(path);
  } catch (e) {
    console.log(`LOAD FAIL: ${e.message}`);
    return;
  }
  try {
    const streams = await mod.getStreams(TMDB_ID, TYPE, Number(SEASON), Number(EP));
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`streams: ${streams.length} in ${dt}s`);
    for (const s of streams) {
      const subCount = s.subtitles ? s.subtitles.length : 0;
      console.log(`  • ${s.name} | q=${s.quality} | subs=${subCount}`);
      console.log(`    url: ${String(s.url).slice(0, 150)}`);
      if (s.subtitles && s.subtitles[0]) {
        console.log(`    sub[0]: lang=${s.subtitles[0].language || s.subtitles[0].lang} url=${String(s.subtitles[0].url).slice(0, 120)}`);
      }
    }
    return streams;
  } catch (e) {
    console.log(`getStreams THREW: ${e.message}`);
  }
}

async function verifyPlayable(streams, label) {
  if (!streams || !streams.length) return;
  const s = streams[0];
  const headers = s.headers || {};
  try {
    const res = await fetch(s.url, { headers, signal: AbortSignal.timeout(15000) });
    const ct = res.headers.get('content-type') || '';
    const isHls = String(s.url).includes('.m3u8') || String(s.url).includes('/m3u8/');
    let bodySnippet = '';
    if (isHls) {
      const text = await res.text();
      bodySnippet = text.slice(0, 80).replace(/\n/g, ' ');
    } else {
      // read first chunk then abort
      const reader = res.body.getReader();
      const { value } = await reader.read();
      await reader.cancel().catch(() => {});
      bodySnippet = `bytes[0..3]=${value ? Array.from(value.slice(0, 4)).join(',') : 'none'}`;
    }
    console.log(`[${label}] PLAYCHECK ${res.status} ct=${ct} hls=${isHls} body="${bodySnippet}"`);
  } catch (e) {
    console.log(`[${label}] PLAYCHECK FAIL: ${e.message}`);
  }
}

if (WHICH === 'animo' || WHICH === 'both') {
  const streams = await testModule('Animo (4animo.xyz)', '/home/z/my-project/upload/Animo.js');
  await verifyPlayable(streams, 'animo');
}
if (WHICH === 'anikage' || WHICH === 'both') {
  const streams = await testModule('AniKage (anikage.cc NEW variant)', '/home/z/my-project/upload/Anikage.js');
  await verifyPlayable(streams, 'anikage');
}
