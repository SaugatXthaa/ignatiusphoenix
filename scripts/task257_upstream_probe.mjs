#!/usr/bin/env node
// Task 257 — direct upstream liveness probes for the real-zero sources.
// Every probe uses got-scraping (browser fingerprint) with throwHttpErrors:false
// and reports status/body-shape so verdicts are measured, not guessed.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function probe(label, url, opts = {}) {
  const t0 = Date.now();
  try {
    const r = await gotScraping({
      url,
      headers: { 'user-agent': UA, ...(opts.headers || {}) },
      throwHttpErrors: false,
      followRedirect: opts.followRedirect !== false,
      timeout: { request: opts.timeout || 18000 },
      https: { rejectUnauthorized: false },
    });
    const body = typeof r.body === 'string' ? r.body : '';
    const head = body.slice(0, 120).replace(/\s+/g, ' ');
    const isJson = body.trim().startsWith('{') || body.trim().startsWith('[');
    const isHtml = /<html|<!DOCTYPE/i.test(body.slice(0, 400));
    const isChallenge = /Just a moment|cf-challenge|challenge-platform|Enable JavaScript/.test(body.slice(0, 3000));
    console.log(`${label.padEnd(34)} ${r.statusCode} ${((Date.now() - t0) / 1000).toFixed(1)}s len=${body.length} ${isJson ? 'JSON' : isHtml ? (isChallenge ? 'HTML+CF-CHALLENGE' : 'HTML') : 'RAW'} | ${head.slice(0, 90)}`);
    return { label, status: r.statusCode, body, headers: r.headers };
  } catch (e) {
    console.log(`${label.padEnd(34)} ERR ${((Date.now() - t0) / 1000).toFixed(1)}s ${String(e?.message || e).slice(0, 110)}`);
    return { label, status: 0, body: '', headers: {} };
  }
}

// 1. speedracelight shared API (cineby/videasy/videasyto/cinebyrocks)
const srl = await probe('speedracelight root', 'https://api.speedracelight.com/');
console.log('   (the 4 sources share this edge — 5xx here = documented weather, else our bug)');

// 2. cinemeta mapping for tt1303331 (my probe id validity)
await probe('cinemeta tt1303331', 'https://v3-cinemeta.strem.io/meta/movie/tt1303331.json');
// Dhamaal 4 candidates: probe cinemeta search
const dh = await probe('cinemeta search dhamaal', 'https://v3-cinemeta.strem.io/catalog/movie/top/search=dhamaal.json');
try {
  const jd = JSON.parse(dh.body);
  for (const m of (jd.metas || []).slice(0, 5)) console.log(`   -> ${m.id} ${m.name} (${m.releaseInfo})`);
} catch {}

// 3. cinefreak upstream (search-api.php for Inception)
await probe('cinefreak search-api', 'https://cinefreak.net/search-api.php?q=inception&pg=1', { headers: { Referer: 'https://cinefreak.net/fast-search/?q=inception', Accept: 'application/json' } });
await probe('cinefreak root', 'https://cinefreak.net/');

// 4. 2dhive search API (Frieren)
const tdh = await probe('2dhive api/search frieren', 'https://2dhive.com/api/search?q=Frieren');
try { const j = JSON.parse(tdh.body); console.log('   -> keys:', Object.keys(j), 'results:', (j.results || j.data || []).length); } catch {}

// 5. animecube root + a search page
await probe('animecube root', 'https://animecube.live/');

// 6. multishows search (Inception)
await probe('multishows search', 'https://multishows.top/search/Inception', { timeout: 20000 });

// 7. reanime search (HTML-not-JSON verdict)
const rea = await probe('reanime search', 'https://reanime.to/search?query=frieren');
console.log('   (if CF-CHALLENGE → weather; if real HTML app → our parser broke)');

// 8. anichan upstream (allinonedownloader-style session gate? find host)
await probe('anichan root', 'https://allanime.day/');
await probe('allanime api', 'https://api.allanime.day/api?variables={"search":{"query":"frieren"}}&extensions={"persistedQuery":{"version":1,"contentHash":"dummy"}}');

// 9. anisnatch (was 14 cards on Inception in Task 143)
await probe('anisnatch root', 'https://anisnatch.xyz/');
await probe('anisnatch search', 'https://anisnatch.xyz/search?q=inception');

// 10. movieblast search (Breaking Bad)
await probe('movieblast root', 'https://movieblast.cloud/');
await probe('movieblast search api', 'https://movieblast.cloud/api/search?q=breaking+bad');

// 11. imdbplay embed chain (stellarconductornexus.com)
await probe('imdbplay embed host', 'https://stellarconductornexus.com/embed/tv/tt0903747/1/1');
await probe('imdbplay legacy api', 'https://stellarconductornexus.com/api/tv/tt0903747/1/1');

// 12. dexter (BB)
await probe('dexter root', 'https://dexter.pw/');

// 13. gogoanime (home-redirect rejects)
await probe('gogoanime root', 'https://gogoanime.by/');
await probe('gogoanime category page', 'https://gogoanime.by/category/frieren-beyond-journeys-end');

// 14. wecollege (animo upstream)
await probe('wecollege root', 'https://wecolegaltd.com/');

console.log('\n(done)');
