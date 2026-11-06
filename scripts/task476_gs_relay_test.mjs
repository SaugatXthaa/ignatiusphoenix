// Task 476 got-scraping relay continuity test — do seed→sources survive two
// separate gotScraping calls through cors.eu.org (no jar / shared jar)?
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let gotScraping, CookieJar;
try { ({ gotScraping } = require('got-scraping')); } catch { ({ gotScraping } = require('/home/z/my-project/phoenix-analysis/node_modules/got-scraping')); }
try { ({ CookieJar } = require('tough-cookie')); } catch { ({ CookieJar } = require('/home/z/my-project/phoenix-analysis/node_modules/tough-cookie')); }
const RELAY = 'https://cors.eu.org/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, Referer: 'https://vidy.st/', Accept: '*/*' };
const enc = (u) => RELAY + encodeURIComponent(u);
async function get(url, jar, opts = {}) {
  const res = await gotScraping.get(url, {
    headers: HEADERS, timeout: { request: 12000 }, throwHttpErrors: false, http2: false,
    ...(jar ? { cookieJar: jar } : {}), ...opts,
  });
  return { status: res.statusCode, body: res.body };
}
const mode = process.argv[2] || 'nojar';
const jar = mode === 'jar' ? new CookieJar() : null;
const t0 = Date.now();
const seedRes = await get(enc('https://api.wecollege.net/seed?mediaId=272'), jar);
let seed = '';
try { seed = JSON.parse(seedRes.body).seed; } catch {}
console.log(`[${mode}] seed status=${seedRes.status} seed=${seed.slice(0, 18)}… in ${Date.now() - t0}ms`);
if (!seed) { console.log('seed body:', String(seedRes.body).slice(0, 120)); process.exit(1); }
const q = new URLSearchParams({ title: 'The Dark Knight', mediaType: 'movie', year: 2008, tmdbId: '272', imdbId: 'tt0468569', enc: '2', seed });
const srcRes = await get(enc(`https://api.wecollege.net/miami/sources?${q}`), jar);
let ok = false, n = 0;
try { const j = JSON.parse(Buffer.from(srcRes.body, 'base64url').length ? '' : '{}'); } catch {}
// decrypt via the probe's verified cipher
const mod = (await import('fs')).readFileSync('/home/z/my-project/scripts/task476_movy_probe.mjs', 'utf8');
const head = mod.slice(0, mod.indexOf('const seedCache'));
const fs = await import('fs');
fs.writeFileSync('/tmp/mv_gs_test.mjs', head + `
const out = decrypt(${JSON.stringify(String(srcRes.body).trim())}, ${JSON.stringify(seed)}, 272);
const j = JSON.parse(out);
console.log('sources:', (j.sources || []).length, 'qualities:', (j.sources || []).map((s) => s.quality).join(','));
`);
const { execSync } = await import('child_process');
try { console.log(execSync('node /tmp/mv_gs_test.mjs').toString()); ok = true; } catch (e) { console.log('decrypt fail:', String(e.stderr || e.message).slice(0, 160)); }
console.log(`[${mode}] sources status=${srcRes.status} bytes=${String(srcRes.body).length} decrypt=${ok ? 'OK' : 'FAIL'} total=${Date.now() - t0}ms`);
