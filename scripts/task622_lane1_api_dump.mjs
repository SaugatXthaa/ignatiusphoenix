// Task 622 — LANE 1 follow-up #2: dump the raw api=search response shape on hubcloud.ist
// and walk a real /drive/<id> page. Research-only, sequential.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry } = require_('../src/utils/guardedProbe.cjs');

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const gs = (await import('got-scraping')).gotScraping;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function grab(url, { referer = '', timeoutMs = 15000 } = {}) {
  const parsed = assertPublicProbeEntry(url);
  try {
    const res = await gs(parsed.href, {
      headers: {
        'user-agent': DESKTOP,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
        ...(referer ? { referer } : {}),
      },
      timeout: { request: timeoutMs },
      throwHttpErrors: false,
      followRedirect: true,
      http2: false,
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '', finalUrl: res.url || '' };
  } catch (e) {
    return { status: 0, error: String(e?.code || e?.message || e).slice(0, 120) };
  }
}

const HUB = 'https://hubcloud.ist';
const POST = 'https://new4.moviesdrive.cyou/doppenheimer-2023/';

const post = await grab(POST, { referer: 'https://new4.moviesdrive.cyou/' });
const decoded = post.body.replace(/&amp;/g, '&');
const srUrl = decoded.match(/https:\/\/hubcloud\.[a-z]+\/drive\/search-recover\.php\?from_ac=[A-Za-z0-9_-]+(?:&q=[A-Za-z0-9+/=_-]+)?/i)[0];
const sr = await grab(srUrl, { referer: POST });
const tok = sr.body.match(/FROM_AC_TOKEN\s*=\s*"([^"]+)"/)[1];
console.log(`token: ${tok.slice(0, 28)}…`);
await sleep(1200);

for (const q of ['Oppenheimer 1080p', 'Oppenheimer 720p', 'Oppenheimer 480p', 'Oppenheimer 2160p']) {
  const apiUrl = `${HUB}/drive/search-recover.php?api=search&q=${encodeURIComponent(q)}&page=1&from_ac=${tok}`;
  const api = await grab(apiUrl, { referer: HUB + '/' });
  console.log(`\n── q="${q}" → ${api.status} (${api.body.length}b)`);
  console.log(`  raw: ${api.body.slice(0, 500).replace(/\s+/g, ' ')}`);
  await sleep(1500);
}
console.log('\nLANE1 RAW-API DUMP DONE');
