// Task 622 — LANE 3i debug: dump the getVideo HTML shell to see why it refuses.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry } = require_('../src/utils/guardedProbe.cjs');

const DESKTOP131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANIMESALT = 'https://animesalt.cx/';
const HASH = 'a693585b9a146f10110cc02796e18144';
const gs = (await import('got-scraping')).gotScraping;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function req(url, { method = 'GET', body, headers = {}, timeoutMs = 14000 } = {}) {
  const parsed = assertPublicProbeEntry(url);
  try {
    const res = await gs(parsed.href, {
      method, body, headers, timeout: { request: timeoutMs }, throwHttpErrors: false,
      followRedirect: true, https: { rejectUnauthorized: false },
    });
    const setc = res.headers['set-cookie'];
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : String(res.body || ''), cookies: Array.isArray(setc) ? setc : (setc ? [setc] : []), url: res.url, headers: res.headers };
  } catch (e) { return { status: 0, error: String(e?.code || e?.message || e).slice(0, 110), body: '', cookies: [], headers: {} }; }
}

// embed first (cookie)
const r1 = await req(`https://ravok.buzz/video/${HASH}`, { headers: { 'User-Agent': DESKTOP131, 'Referer': ANIMESALT } });
let jar = [];
for (const c of r1.cookies) { const m = /^([^=]+)=([^;]*)/.exec(c); if (m) jar.push(`${m[1]}=${m[2]}`); }
console.log(`embed → ${r1.status} cookie=[${jar.join('; ')}] (${r1.body.length}b)`);
console.log(`embed body:\n${r1.body.slice(0, 1200)}`);
await sleep(1200);

// getVideo WITHOUT XHR (expected: HTML shell)
const noXhr = await req(`https://ravok.buzz/player/index.php?data=${encodeURIComponent(HASH)}&do=getVideo`, {
  method: 'POST',
  headers: { 'User-Agent': DESKTOP131, 'Referer': ANIMESALT, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Cookie: jar.join('; ') },
  body: `hash=${encodeURIComponent(HASH)}&r=${encodeURIComponent(ANIMESALT)}`,
});
console.log(`\ngetVideo no-XHR → ${noXhr.status} (${noXhr.body.length}b)`);
console.log(`body[:400]: ${noXhr.body.slice(0, 400).replace(/\s+/g, ' ')}`);
await sleep(1200);

// getVideo WITH XHR + cookie (the code shape)
const xhr = await req(`https://ravok.buzz/player/index.php?data=${encodeURIComponent(HASH)}&do=getVideo`, {
  method: 'POST',
  headers: { 'User-Agent': DESKTOP131, 'Referer': ANIMESALT, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Cookie: jar.join('; ') },
  body: `hash=${encodeURIComponent(HASH)}&r=${encodeURIComponent(ANIMESALT)}`,
});
console.log(`\ngetVideo XHR+cookie → ${xhr.status} (${xhr.body.length}b)`);
console.log(`body[:900]: ${xhr.body.slice(0, 900).replace(/\s+/g, ' ')}`);
console.log('\nLANE3I DEBUG DONE');
