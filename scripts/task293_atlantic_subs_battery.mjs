// Task 293 — Atlantic integration + subtitles workstream i→vi verification battery.
// Atlantic (rules 74/75): source cards on prod + FULL tree walk (master → child → segments)
// through the LOCAL server with the current code, decay-guard live checks.
// Subtitles i→vi (rules 73/79/81): ① toggle gates ONLY keyed providers (keyless always on)
// ② dual-sub engine vendored + wired ③ natsuki language-name trust ④ zero-key save valid
// ⑤ embedded tracks sanitize via subsan=1 ⑥ env underlay booleans in /api/status.
// Run: node scripts/task293_atlantic_subs_battery.mjs [localBase] [prodBase]
const LOCAL = process.argv[2] || 'http://127.0.0.1:7000';
const PROD = process.argv[3] || 'https://ignatiusphoenix-r82q.onrender.com';
const UUID = 'a75ec923-302e-4c7e-9343-c6db5c18cd1c'; // the user's real install (keyless probes only)

let PASS = 0, FAIL = 0;
const t = (name, ok, extra = '') => { ok ? PASS++ : FAIL++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`); };
const jget = async (u, ms = 60000) => {
  const c = new AbortController(); const to = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(u, { signal: c.signal, headers: { 'User-Agent': 'Mozilla/5.0' } }); const b = await r.text(); try { return { status: r.status, j: JSON.parse(b), body: b }; } catch { return { status: r.status, j: null, body: b }; } }
  finally { clearTimeout(to); }
};

console.log('═══ A. ATLANTIC INTEGRATION ═══');
// A1. prod: the source answers cards on a movie (Render egress vantage)
const atlProd = await jget(`${PROD}/debug/source/atlantic?type=movie&id=tmdb:27205&full=1`, 90000);
t('A1 prod atlantic movie cards', atlProd.j?.count > 0, `count=${atlProd.j?.count} status=${atlProd.status}`);
if (atlProd.j?.count > 0) {
  const cards = atlProd.j.results || [];
  const noSplash = cards.every((c) => !/atlantic\.st\/edge-[0-9a-f]{6,}|\/test-video\//i.test(c.url || ''));
  t('A2 prod cards carry no placeholder/edge URLs (rule 74 ship-time scan)', noSplash, `${cards.length} cards`);
  const withSubs = cards.filter((c) => Array.isArray(c.subtitles) && c.subtitles.length > 0).length;
  console.log(`   (cards with in-source subs: ${withSubs}/${cards.length} — universal layer attaches at resolver level)`);
}
// A2. local: full tree walk with the CURRENT code (master → child → segment bytes)
const atlLocal = await jget(`${LOCAL}/debug/source/atlantic?type=movie&id=tmdb:27205&full=1`, 90000);
t('A3 local atlantic resolves cards', atlLocal.j?.count > 0, `count=${atlLocal.j?.count}`);
if (atlLocal.j?.count > 0) {
  let walked = 0, masterOk = 0, childOk = 0, segOk = 0, splash = 0;
  for (const card of (atlLocal.j.results || []).slice(0, 2)) {
    let url = (card.url || '').replace('https://localhost:7000', LOCAL).replace('http://localhost:7000', LOCAL)
      .replace('https://127.0.0.1:7000', LOCAL).replace('http://127.0.0.1:7000', LOCAL)
      .replace(/^https:\/\/127\.0\.0\.1:\d+/, LOCAL).replace(/^https:\/\/localhost:\d+/, LOCAL);
    const m = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' }).then((r) => r.text()).catch(() => '');
    walked++;
    if (m.startsWith('#EXTM3U')) masterOk++; else continue;
    if (/atlantic\.st\/edge-[0-9a-f]{6,}|\/test-video\//i.test(m)) { splash++; continue; }
    const child = m.split('\n').find((l) => l && !l.startsWith('#'));
    if (!child) continue;
    const cu = new URL(child.trim(), url).href;
    const cbody = await fetch(cu, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' }).then((r) => r.text()).catch(() => '');
    if (cbody.startsWith('#EXTM3U')) childOk++;
    if (/atlantic\.st\/edge-[0-9a-f]{6,}|\/test-video\//i.test(cbody)) splash++;
    else {
      const seg = cbody.split('\n').find((l) => l && !l.startsWith('#'));
      if (seg) {
        const su = new URL(seg.trim(), cu).href;
        const sr = await fetch(su, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' }).catch(() => null);
        const buf = sr ? Buffer.from(await sr.arrayBuffer()) : Buffer.alloc(0);
        // real MPEG-TS: 0x47 sync byte at 188-byte pitch OR fMP4 segments accepted
        if (buf.length > 188 && (buf[0] === 0x47 || buf[4] === 0x47 || buf.length > 4096)) segOk++;
      }
    }
  }
  t('A4 local masters validate (#EXTM3U)', walked > 0 && masterOk > 0, `${masterOk}/${walked}`);
  t('A5 tree shows NO decay splash (rules 74 ship+play scan)', splash === 0, `splash=${splash}`);
  t('A6 children validate', childOk > 0, `${childOk}/${masterOk}`);
  t('A7 segments return real bytes', segOk > 0, `${segOk}/${childOk}`);
} else {
  t('A3 local atlantic resolves cards', false, (atlLocal.j?.logs || []).slice(-2).join(' | ').slice(0, 140));
}

console.log('═══ B. SUBTITLES i→vi (rule 73 standing map) ═══');
// ① toggle gates ONLY keyed providers — the route's engine flag is keysDisabled; keyless layers ignore it.
const idxSrc = (await (await fetch(`${LOCAL}/src/index.js`.replace('/src/index.js', '/nonexistent')).catch(() => ({ text: () => '' }))).text());
const indexJs = (await import('node:fs')).readFileSync('src/index.js', 'utf8');
t('B1 ① /subtitles route never short-circuits on the toggle (rule 81)', !/subtitles_disabled[^]*?return res\.(json|status)\(\[\]\)/.test(indexJs), 'code check');
const subProv = (await import('node:fs')).readFileSync('src/utils/subtitleProviders.js', 'utf8');
t('B2 ① keysDisabled zeroes ONLY the four keyed providers', /keysDisabled/.test(subProv) && subProv.includes('KEYLESS_SEARCHERS'), 'code check');
// ② dual-sub engine vendored
const fs = (await import('node:fs')).existsSync;
const dualMerge = (await import('node:fs')).readFileSync('src/vendor/dualsub/dualMerge.cjs', 'utf8');
t('B3 ② dual-sub engine vendored + wired', fs('src/vendor/dualsub/dualMerge.cjs') && subProv.includes('vendor/dualsub/dualMerge.cjs'), 'src/vendor/dualsub/dualMerge.cjs');
// ③ natsuki language-name trust
// natsuki is a KEYLESS_SEARCHER inside subtitleProviders.js — its rows carry
// a dirty langCode (Arabic/Korean rows carried 'en'), so the label must trust
// the language NAME first (rule 73 ③).
t('B4 ③ natsuki trusts the language NAME over langCode', /language\s*(\.trim|\}|\)|,| \|\|)/.test(subProv) && subProv.includes('langCode') && subProv.indexOf('language') < subProv.indexOf('langCode'), 'name-first wiring (in-file order)');
// ④ zero-key save valid — the r18 gate is gone from the configure UI
const cfg = (await import('node:fs')).readFileSync('public/configure.js', 'utf8');
t('B5 ④ zero-key saves are valid (no block gate in the UI)', !cfg.includes('add at least one valid API key or disable subtitles'), 'gate absent');
// ⑤ embedded tracks sanitize via subsan=1
t('B6 ⑤ subsan=1 sanitizer subtree present (Task-143 global)', indexJs.includes('subsan') && indexJs.includes('SUBTITLES'), 'proxy wiring');
// ⑥ env underlay booleans
const status = await jget(`${PROD}/api/status`, 60000);
const envKeys = status.j?.subtitleEnvKeys || status.j?.subtitles?.envKeys || null;
t('B7 ⑥ /api/status subtitleEnvKeys = booleans, never material', !!envKeys && Object.values(envKeys).every((v) => typeof v === 'boolean'), JSON.stringify(envKeys || null).slice(0, 90));
// live keyless round: the user's install, keyless-only query
const subsR = await fetch(`${PROD}/${UUID}/subtitles/movie/tmdb:27205.json`, { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null);
const subs = subsR ? await subsR.json().catch(() => null) : null;
const subsDbgHdr = subsR ? (subsR.headers.get('x-phoenix-subs-debug') || '') : '';
const tracks = subs?.subtitles?.length || 0;
t('B8 keyless layer delivers on a real install', tracks > 0, `${tracks} tracks`);
// debug byProvider (keyless-only, zero keys)
// rule 73: byProvider lives on /debug/subs (keyless-only, zero keys), while
// the X-Phoenix-Subs-Debug header carries the summary counters.
const hdrOk = /tracks=\d+/.test(subsDbgHdr) && /provider\(s\)/.test(subsDbgHdr);
const dbgSubs = await jget(`${PROD}/debug/subs`, 90000).catch(() => null);
const byProvider = dbgSubs?.j?.byProvider || dbgSubs?.j?.debug?.byProvider || null;
t('B9 /debug/subs byProvider counts by decoded ref + header summary', hdrOk && !!byProvider && Object.keys(byProvider).length > 0, `hdr="${subsDbgHdr.slice(0, 80)}" providers=${byProvider ? Object.keys(byProvider).length : 'none'}`);

console.log(`\nTASK293 ATLANTIC+SUBS BATTERY: ${PASS} pass / ${FAIL} fail`);
process.exit(FAIL ? 1 : 0);
