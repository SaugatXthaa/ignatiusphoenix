// Task 622 — LANE 2 in-process repro: run rogmovies.cjs getStreams directly
// with full console capture (GodFather 2022 = tmdb 863931, the historically
// verified post). Research-only: loads src/nuvio/rogmovies.cjs, calls it.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('../src/nuvio/rogmovies.cjs');

console.log('ROGMOVIES_BASE constant in code:', mod.ROGMOVIES_BASE);

// Stepwise replication with the module's own internals where exported:
// 1) search
const hits = await mod.searchRogMovies('GodFather');
console.log(`searchRogMovies('GodFather') → ${hits.length} hit(s)`);
hits.slice(0, 3).forEach(h => console.log(`   ${h.title?.slice(0, 70)} | ${h.permalink}`));

const match = mod.findBestMatch(hits, 'GodFather', '2022');
console.log(`findBestMatch → ${match ? match.title.slice(0, 60) + ' | ' + match.permalink : 'NULL'}`);
if (!match) process.exit(0);

// 2) parse the post page fetched through the module's own transport
const html = await (async () => {
  // fetchText isn't exported; emulate with got-scraping at the module's base
  const gs = (await import('got-scraping')).gotScraping;
  const url = mod.ROGMOVIES_BASE + match.permalink;
  try {
    const res = await gs(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', accept: 'text/html,*/*' },
      timeout: { request: 25000 }, throwHttpErrors: false, followRedirect: true, http2: false,
    });
    console.log(`post fetch ${url} → ${res.statusCode} final=${String(res.url).slice(0, 80)}`);
    return res.body;
  } catch (e) { console.log(`post fetch FAILED: ${e.code || e.message}`); return ''; }
})();

const parsed = mod.parsePostPage(html);
console.log(`parsePostPage → ${parsed.length} quality row(s)`);
parsed.slice(0, 6).forEach(p => console.log(`   [${p.header.slice(0, 60)}] → ${p.nexdriveUrl}`));

// 3) full getStreams (the lane's actual call) — 40s cap, full console output
console.log('\n── getStreams(tmdb 863931 movie) ──');
const t0 = Date.now();
const streams = await Promise.race([
  mod.getStreams('863931', 'movie', undefined, undefined, {}),
  new Promise(r => setTimeout(() => r(null), 40000)),
]);
console.log(`getStreams → ${streams === null ? 'TIMEOUT/NULL' : streams.length + ' stream(s)'} @${Date.now() - t0}ms`);
(streams || []).forEach(s => console.log(`   ${s.name} | ${s.quality} | ${String(s.url).slice(0, 90)}`));
process.exit(0);
