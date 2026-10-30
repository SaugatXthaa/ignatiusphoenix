// Task 319 prod verify — v1.9.118: febbox class end-to-end on production.
import { writeFileSync } from 'node:fs';
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const out = { at: new Date().toISOString(), checks: [] };
let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`); }
  out.checks.push({ name, ok: !!cond, detail: String(detail).slice(0, 260) });
}

// 0) deploy poll → 1.9.118
let ver = null;
for (let i = 0; i < 30; i++) {
  try {
    const m = await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(25000) })).json();
    ver = m.version;
    if (ver === '1.9.118') break;
  } catch { /* render warming */ }
  await new Promise(r => setTimeout(r, 25000));
}
ok('prod is v1.9.118', ver === '1.9.118', `got ${ver}`);

// 1) cinecat: the fem gateway leg fires on prod (movie)
const jc = await (await fetch(`${BASE}/debug/source/cinecat?type=movie&id=tt1375666`, { signal: AbortSignal.timeout(80000) })).json().catch(() => null);
const clog = (jc?.logs || []).join(' | ');
ok('cinecat: fem gateway leg ran (live window OR honest window-closed log)',
  clog.includes('fem gateway:') || clog.includes('fem: mapping') || clog.includes('fem gateway failed'),
  clog.slice(0, 220));
ok('cinecat: Inception delivers cards', (jc?.count || 0) >= 2, `count=${jc?.count}`);
const sheguCard = (jc?.results || []).find((c) => String(c.url).includes('hls.shegu.net'));
ok('cinecat: shegu 4K-class card present', !!sheguCard, (jc?.results || []).map(c => String(c.url).slice(0, 60)).join(' ; ').slice(0, 200));

// 2) aether: armed owner credential + full chain
const ja = await (await fetch(`${BASE}/debug/source/aether?type=movie&id=tt1375666`, { signal: AbortSignal.timeout(80000) })).json().catch(() => null);
const alog = (ja?.logs || []).join(' | ');
ok('aether: leg executed (not token-starved)', !alog.includes('no febbox token'), alog.slice(0, 200));
ok('aether: Inception cards', (ja?.count || 0) >= 1, `count=${ja?.count} logs=${alog.slice(0, 160)}`);
ok('aether: title guard verified mapping', alog.includes('mapping tmdb:27205 → superstream') , alog.slice(0, 160));

// 3) peckle: live cards (env-armed)
const jp = await (await fetch(`${BASE}/debug/source/peckle?type=movie&id=tt1375666`, { signal: AbortSignal.timeout(80000) })).json().catch(() => null);
ok('peckle: Inception cards', (jp?.count || 0) >= 3, `count=${jp?.count}`);

// 4) playprobe one shegu card (Range 0-64 → 200/206 + m3u8 magic)
if (sheguCard?.url) {
  try {
    const pr = await fetch(sheguCard.url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Range: 'bytes=0-64' }, signal: AbortSignal.timeout(15000) });
    const head = pr.status === 200 ? await pr.text() : '';
    ok('playprobe: shegu HLS card answers 200/206 with #EXTM3U', (pr.status === 206 || pr.status === 200) && (head.includes('#EXTM3U') || pr.headers.get('content-type')?.includes('mpegurl')),
      `status=${pr.status} ct=${pr.headers.get('content-type')} head=${head.slice(0, 30)}`);
  } catch (e) { ok('playprobe: shegu HLS card', false, e.message); }
} else {
  ok('playprobe: shegu card available', false, 'no shegu card in cinecat results — window class');
}

// 5) TV honest behavior on prod (series WITH season — the true app shape)
const jtv = await (await fetch(`${BASE}/debug/source/aether?type=series&id=tt0903747:1:1`, { signal: AbortSignal.timeout(80000) })).json().catch(() => null);
const tvlog = (jtv?.logs || []).join(' | ');
ok('aether TV S1E1: title guard on the TV mapping', tvlog.includes('Breaking Bad') || tvlog.includes('mapping tmdb:1396'), tvlog.slice(0, 180));
ok('aether TV S1E1: cards or honest window-closed', (jtv?.count || 0) >= 1 || tvlog.includes('window closed') || tvlog.includes('quality rows: 0'), `count=${jtv?.count}`);

writeFileSync('/tmp/task319_prod_verify.json', JSON.stringify(out, null, 2));
console.log(`\nTASK 319 PROD VERIFY: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
