// Task 251: framextv domain-split verification probe.
// Site moved framextv.tech → framextv.xyz (301). API host UNCHANGED
// (api.framextv.tech) — this probe proves the API still answers with the
// NEW site Referer via got-scraping (the transport framextv.cjs uses).
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  ok ? pass++ : fail++;
};

// 1. Old site 301s to new (followRedirect: false so the 301 itself is visible)
try {
  const r = await gotScraping.get('https://framextv.tech/', { headers: { 'User-Agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false, http2: false, followRedirect: false });
  check('framextv.tech → 301 → framextv.xyz', r.statusCode === 301 && /framextv\.xyz/.test(r.headers.location || ''), `status=${r.statusCode} loc=${r.headers.location}`);
} catch (e) { check('framextv.tech redirect', false, e.message); }

// 2. New site serves
try {
  const r = await gotScraping.get('https://framextv.xyz/', { headers: { 'User-Agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false, http2: false });
  check('framextv.xyz serves 200', r.statusCode === 200, `status=${r.statusCode} bytes=${(r.body || '').length}`);
} catch (e) { check('framextv.xyz 200', false, e.message); }

// 3. api.framextv.xyz does NOT resolve (proves API host is unchanged)
let dnsDead = false;
try {
  await gotScraping.get('https://api.framextv.xyz/', { headers: { 'User-Agent': UA }, timeout: { request: 10000 }, throwHttpErrors: false, http2: false });
} catch (e) { dnsDead = /getaddrinfo|ENOTFOUND|EAI_AGAIN/i.test(String(e)); }
check('api.framextv.xyz does not resolve (API did not move)', dnsDead);

// 4. API answers with the NEW Referer (framextv.xyz) — got-scraping, the
//    exact transport + header set framextv.cjs fallback sweep now sends
try {
  const r = await gotScraping.get('https://api.framextv.tech/api/stream?type=movie&id=27205&provider=barbarian', {
    headers: { 'User-Agent': UA, 'Accept': 'application/json', 'Referer': 'https://framextv.xyz/' },
    timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
  });
  const j = JSON.parse(r.body || '{}');
  const n = (j.sources || []).length;
  const subs = (j.subtitles || []).length;
  check('API 200 with NEW .xyz Referer', r.statusCode === 200 && j.success === true && n > 0, `sources=${n} subtitles=${subs}`);
  const fourK = (j.sources || []).find(s => /4k|2160/i.test(s.quality || ''));
  check('4K source present', !!fourK, fourK ? fourK.quality : 'none');
} catch (e) { check('API with new referer', false, e.message); }

console.log(`\n${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);
