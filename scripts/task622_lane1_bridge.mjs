// Task 622 — LANE 1 final: walk drive page → gamerxyt bridge on the LIVE hosts
// to prove the downstream chain is intact once the hubcloud domain is fixed.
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

// 1. file page (on hubcloud.ist — the adopted base; it 302s to .mov transparently)
const fileUrl = 'https://hubcloud.ist/drive/pac5jkk7iqccmm1'; // Oppenheimer 1080p 60FPS hit
console.log(`GET ${fileUrl}`);
const d = await grab(fileUrl, { referer: 'https://new4.moviesdrive.cyou/' });
console.log(`  → ${d.status} (${d.body.length}b)`);
const varUrl = (d.body || '').match(/var\s+url\s*=\s*'([^']+)'/)?.[1]
  || (d.body || '').match(/href="(https:\/\/gamerxyt\.com\/hubcloud\.php\?[^"]+)"/i)?.[1];
console.log(`  gamerxyt bridge: ${varUrl || 'NOT FOUND'}`);
if (!varUrl) process.exit(0);
await sleep(1500);

// 2. gamerxyt bridge page (the Task-462 hop)
const g = await grab(varUrl, { referer: 'https://hubcloud.ist/' });
console.log(`\nGET ${varUrl.slice(0, 90)}…`);
console.log(`  → ${g.status} (${g.body.length}b)${g.error ? ' ERR:' + g.error : ''}`);
const b = g.body || '';
for (const k of ['pixel.hubcloud', 'gpdl.hubcloud', 'pixeldrain', 'r2.cloudflarestorage', 'workers.dev', 'dl.php', 'googleusercontent', 'hbplay']) {
  console.log(`  marker ${k}: ${(b.match(new RegExp(k.replace('.', '\\.'), 'gi')) || []).length}`);
}
const px = b.match(/https:\/\/pixel\.hubcloud\.[a-z]+\/\?id=[A-Za-z0-9:_-]+/i);
const r2 = b.match(/https:\/\/[a-z0-9-]+\.r2\.cloudflarestorage\.com\/[^"'\s<>]+/i);
const pd = [...b.matchAll(/https:\/\/pixeldrain\.[a-z]+\/u\/([A-Za-z0-9]+)/gi)].map(m => m[1]);
console.log(`  pixelUrl: ${px ? px[0].slice(0, 80) : '—'}`);
console.log(`  r2Url: ${r2 ? r2[0].slice(0, 90) + '…' : '—'}`);
console.log(`  pixeldrainIds: ${pd.join(',') || '—'}`);
if (px) {
  await sleep(1500);
  const p = await grab(px[0], { referer: 'https://hubcloud.ist/' });
  console.log(`\n  GET pixel chain → ${p.status} final=${String(p.finalUrl).slice(0, 100)}${p.error ? ' ERR:' + p.error : ''}`);
}
console.log('\nLANE1 BRIDGE PROBE DONE');
