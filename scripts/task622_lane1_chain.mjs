// Task 622 — LANE 1 follow-up: prove the hubcloud.ist chain end-to-end with the
// code's exact contract (getFromAcToken → searchHubcloud API → resolveFileUrl page shape).
// Research-only, sequential, 15s timeouts.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry, assertPublicProbeUrl } = require_('../src/utils/guardedProbe.cjs');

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

// 1. post page → first search-recover URL (decoded, exactly what getDownloadLinks regex captures)
console.log('══ 1. post page → search-recover URL (hubcloud.ist) ══');
const post = await grab(POST, { referer: 'https://new4.moviesdrive.cyou/' });
console.log(`  GET ${POST} → ${post.status} (${post.body.length}b)`);
const decoded = post.body.replace(/&amp;/g, '&');
const srMatch = decoded.match(/https:\/\/hubcloud\.[a-z]+\/drive\/search-recover\.php\?from_ac=[A-Za-z0-9_-]+(?:&q=[A-Za-z0-9+/=_-]+)?/i);
if (!srMatch) { console.log('  NO search-recover link — abort'); process.exit(0); }
const srUrl = srMatch[0];
console.log(`  search-recover URL: ${srUrl.slice(0, 110)}…`);
await sleep(1200);

// 2. getFromAcToken equivalent
console.log('══ 2. FROM_AC_TOKEN mint on hubcloud.ist ══');
const sr = await grab(srUrl, { referer: POST });
console.log(`  GET ${srUrl.slice(0, 80)}… → ${sr.status} (${sr.body.length}b)${sr.error ? ' ERR:' + sr.error : ''}`);
const tok = (sr.body || '').match(/FROM_AC_TOKEN\s*=\s*"([^"]+)"/);
console.log(`  FROM_AC_TOKEN: ${tok ? 'YES ' + tok[1].slice(0, 28) + '…' : 'NO — page head: ' + (sr.body || '').slice(0, 200).replace(/\s+/g, ' ')}`);
if (!tok) process.exit(0);
await sleep(1200);

// 3. searchHubcloud API equivalent
console.log('══ 3. hubcloud API search (adopted base) ══');
const q = encodeURIComponent('Oppenheimer 2160p');
const apiUrl = `${HUB}/drive/search-recover.php?api=search&q=${q}&page=1&from_ac=${tok[1]}`;
const api = await grab(apiUrl, { referer: HUB + '/' });
console.log(`  GET ${HUB}/drive/search-recover.php?api=search&q=Oppenheimer%202160p&page=1&from_ac=… → ${api.status} (${api.body.length}b)${api.error ? ' ERR:' + api.error : ''}`);
let fileId = null;
try {
  const j = JSON.parse(api.body);
  const hits = j.data || j.files || j.results || (Array.isArray(j) ? j : []);
  console.log(`  hits: ${hits.length}`);
  for (const h of hits.slice(0, 3)) console.log(`    - ${String(h.file_name || h.name || '').slice(0, 80)} | ${String(h.url || h.file_url || '').slice(0, 90)}`);
  const first = hits[0];
  fileId = first && (first.url ? String(first.url).match(/\/drive\/([A-Za-z0-9_]+)/)?.[1] : null);
} catch (e) {
  console.log(`  non-JSON (${api.body.length}b): ${api.body.slice(0, 240).replace(/\s+/g, ' ')}`);
}
await sleep(1200);

// 4. resolveFileUrl page shape on the ADOPTED base vs the CONSTANT base
console.log('══ 4. /drive/<id> page shape: adopted (.ist) vs constant (.cx) ══');
if (fileId) {
  const dIst = await grab(`${HUB}/drive/${fileId}`, { referer: HUB + '/' });
  console.log(`  ADOPTED ${HUB}/drive/${fileId.slice(0, 14)}… → ${dIst.status} (${dIst.body.length}b)${dIst.error ? ' ERR:' + dIst.error : ''}`);
  if (dIst.status === 200) {
    const tok2 = (dIst.body || '').match(/FROM_AC_TOKEN\s*=\s*"([^"]+)"/);
    const gamer = (dIst.body || '').match(/href="(https:\/\/gamerxyt\.com\/hubcloud\.php\?[^"]+)"/i);
    const varUrl = (dIst.body || '').match(/var\s+url\s*=\s*'([^']+)'/);
    console.log(`    FROM_AC_TOKEN=${tok2 ? 'YES' : 'NO'} | gamerxyt href=${gamer ? 'YES' : 'NO'} | var url=${varUrl ? (varUrl[1].slice(0, 70)) : 'NO'}`);
    for (const k of ['instant download', 'Download', 'pixel.hubcloud', 'gpdl', 'pixeldrain', 'r2.cloudflarestorage', 'workers.dev']) {
      const n = (dIst.body.match(new RegExp(k.replace('.', '\\.'), 'gi')) || []).length;
      console.log(`    marker ${k}: ${n}`);
    }
  }
  await sleep(1500);
  const dCx = await grab(`https://hubcloud.cx/drive/${fileId}`, { referer: 'https://hubcloud.cx/' });
  console.log(`  CONSTANT https://hubcloud.cx/drive/${fileId.slice(0, 14)}… → ${dCx.status}${dCx.error ? ' ERR:' + dCx.error : ''}   ← the code's resolveFileUrl hop`);
} else {
  console.log('  no fileId from api search — trying first post-page drive link pattern on .ist root page instead');
}
console.log('LANE1 CHAIN PROBE DONE');
