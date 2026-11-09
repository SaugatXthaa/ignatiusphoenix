// Task 501 follow-ups:
//  A) Task-315 drain upgrade — the picker's FIRST response ships only
//     verified candidates (unverified=N ride a background drain that
//     upgrades labels within ~2-3 min; cache max-age=75 while unverified>0).
//     Re-probe the same titles after the drain window and compare.
//  B) Counterfactual — explicit language config: primary=en,
//     secondary=ko,hi,es (+ dual on). Keys still ride owner-default
//     (the query sets ONLY language keys, so owner-sync fills the 4 keys).
//     Proves the engine scales with the CONFIGURED language set — the
//     "too less" lever is the dashboard language config, not the providers.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const b64urlDecode = (s) => {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
};
function refProviderOf(url) {
  try {
    const m = String(url || '').match(/\/subtitle-file\/([^/?#]+?)(?:\.vtt)?(?:[?#].*)?$/);
    return m ? String(JSON.parse(b64urlDecode(m[1]))?.p || 'unknown') : 'unknown';
  } catch { return 'unknown'; }
}
const dbg = (h) => Object.fromEntries(String(h || '').split('; ').filter((p) => p.includes('=')).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
async function probe(label, url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(70_000) });
  const body = await r.json().catch(() => null);
  const d = dbg(r.headers.get('x-phoenix-subs-debug'));
  const subs = Array.isArray(body?.subtitles) ? body.subtitles : [];
  const byLang = {}; const byProvider = {}; let make = 0;
  for (const s of subs) {
    byLang[String(s.lang || '?')] = (byLang[String(s.lang || '?')] || 0) + 1;
    const p = refProviderOf(s.url);
    if (p === 'xlat') make++;
    else byProvider[p] = (byProvider[p] || 0) + 1;
  }
  console.log(`▶ ${label}`);
  console.log(`  tracks=${subs.length} make=${make} unverified=${d.unverified || '0'} kp=${d.kp || '(none)'}`);
  console.log(`  byLang=${JSON.stringify(byLang)}`);
  console.log(`  byProvider=${JSON.stringify(byProvider)}`);
  return { tracks: subs.length, byLang, unverified: d.unverified };
}

console.log('════ A) DRAIN UPGRADE (re-probe after background verify) ════');
console.log('waiting 150s for the Task-320 drain to upgrade the provisional sets...');
await new Promise((r) => setTimeout(r, 150_000));
const shaw1 = await probe('Shawshank RE-PROBE (1st read was 25 tracks, unverified=161)',
  `${BASE}/subtitles/movie/tt0111161.json`);
const sq1 = await probe('Squid Game RE-PROBE (1st read was 18 tracks)',
  `${BASE}/subtitles/series/tmdb:93405:1:1.json`);

console.log('\n════ B) COUNTERFACTUAL — broader configured language set ════');
const q = 'sub_langs_primary=en&sub_langs_secondary=ko%2Chi%2Ces&sub_dual=on';
await probe('Shawshank with secondary=ko,hi,es (owner keys ride via owner-sync)',
  `${BASE}/subtitles/movie/tt0111161.json?${q}`);
await probe('Squid Game with secondary=ko,hi,es (K-drama + Korean target)',
  `${BASE}/subtitles/series/tmdb:93405:1:1.json?${q}`);
console.log('\n(done)');
