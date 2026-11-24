// Task 622 — LANE 1 follow-up #3: which hubcloud host serves the FILE page?
// The API (on .ist) returns file URLs on hubcloud.mov — check DNS + page shape
// on .mov AND on .ist (what a naive "adopted base" fix would dial).
import { createRequire } from 'module';
import dns from 'node:dns/promises';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry } = require_('../src/utils/guardedProbe.cjs');

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const gs = (await import('got-scraping')).gotScraping;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function grab(url, { referer = '', timeoutMs = 15000, noFollow = false } = {}) {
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
      followRedirect: !noFollow,
      http2: false,
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '', loc: res.headers['location'] || '', finalUrl: res.url || '' };
  } catch (e) {
    return { status: 0, error: String(e?.code || e?.message || e).slice(0, 120) };
  }
}

console.log('══ DNS: hubcloud.mov ══');
try { const a = await dns.lookup('hubcloud.mov', { all: true }); console.log('  OK ' + a.map(x => x.address).slice(0, 3).join(',')); }
catch (e) { console.log('  FAIL ' + (e.code || e.message)); }
try { const a = await dns.lookup('pixel.hubcloud.ist', { all: true }); console.log('  pixel.hubcloud.ist OK ' + a.map(x => x.address).slice(0, 2).join(',')); }
catch (e) { console.log('  pixel.hubcloud.ist FAIL ' + (e.code || e.message)); }
try { const a = await dns.lookup('pixel.hubcloud.mov', { all: true }); console.log('  pixel.hubcloud.mov OK ' + a.map(x => x.address).slice(0, 2).join(',')); }
catch (e) { console.log('  pixel.hubcloud.mov FAIL ' + (e.code || e.message)); }
await sleep(500);

// file ids straight from the measured api=search hits (previous script)
const ids = {
  mov1080: 'pac5jkk7iqccmm1',   // from q="Oppenheimer 1080p" hit[0]
  mov2160: 'uj9ukzw6zksvksv',   // from q="Oppenheimer 2160p" hit[0]
};
console.log('\n══ /drive/<id> page shape per host ══');
for (const [tag, id] of Object.entries(ids)) {
  for (const base of ['https://hubcloud.mov', 'https://hubcloud.ist']) {
    const r = await grab(`${base}/drive/${id}`, { referer: base + '/' });
    const b = r.body || '';
    const tok = b.match(/FROM_AC_TOKEN\s*=\s*"([^"]+)"/);
    const gamer = b.match(/href="(https:\/\/gamerxyt\.com\/hubcloud\.php\?[^"]+)"/i);
    const varUrl = b.match(/var\s+url\s*=\s*'([^']+)'/);
    const markers = ['instant download', 'Download', 'pixel.hubcloud', 'gpdl', 'pixeldrain', 'r2.cloudflarestorage', 'workers.dev', 'gamerxyt']
      .map(k => `${k}=${(b.match(new RegExp(k.replace('.', '\\.'), 'gi')) || []).length}`).join(' ');
    console.log(`  [${tag}] ${base}/drive/${id} → ${r.status} (${b.length}b)${r.error ? ' ERR:' + r.error : ''}${r.loc ? ' loc:' + r.loc.slice(0, 50) : ''}`);
    if (r.status === 200 && b.length > 200) {
      console.log(`      FROM_AC_TOKEN=${tok ? 'YES' : 'NO'} gamerxytHref=${gamer ? 'YES' : 'NO'} varUrl=${varUrl ? 'YES(' + varUrl[1].slice(0, 60) + ')' : 'NO'}`);
      console.log(`      markers: ${markers}`);
    }
    await sleep(1500);
  }
}

// Also: does hubcloud.ist 302 /drive/<id> → .mov?
console.log('\n══ redirect behavior: .ist /drive/<id> no-follow ══');
const r2 = await grab('https://hubcloud.ist/drive/pac5jkk7iqccmm1', { referer: 'https://hubcloud.ist/', noFollow: true });
console.log(`  hubcloud.ist/drive/pac5jkk7iqccmm1 no-follow → ${r2.status}${r2.loc ? ' Location=' + r2.loc : ''}`);
console.log('\nLANE1 HOST-MAP DONE');
