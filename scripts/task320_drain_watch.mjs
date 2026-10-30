// Task 320: verify the background drain upgrades labels between fetches.
// Fetch 1 (fresh fp via cache-buster param) → unverified=N expected; wait;
// Fetch 2 → unverified should drop and non-en labels should not decrease
// (drain only ever adds verified truth). Also confirm max-age flips to 600
// when the drain completes (unverified=0).
const BASE = process.argv[2] || 'http://127.0.0.1:7000';
const id = process.argv[3] || 'tt0111161'; // Shawshank (142 candidates measured)
const snap = async (tag, bust) => {
  const r = await fetch(`${BASE}/subtitles/movie/${id}.json?sub_langs_primary=en,ko&sub_langs_secondary=ko&sub_dual=1&bust=${bust}`, { signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => null);
  const subs = j?.subtitles || [];
  const dbg = r.headers.get('x-phoenix-subs-debug') || '';
  const unv = /unverified=(\d+)/.exec(dbg)?.[1] ?? '?';
  const enRows = subs.filter(s => /^English/.test(s.label || '') && !s.dual).length;
  const nonEn = subs.filter(s => !/^English/.test(s.label || '') && !s.dual);
  const ko = subs.filter(s => s.lang === 'ko' && !s.dual).length;
  const duals = subs.filter(s => s.dual).length;
  console.log(`${tag}: tracks=${subs.length} unverified=${unv} enRows=${enRows} nonEnRows=${nonEn.length} ko=${ko} duals=${duals} cc=${r.headers.get('cache-control')} nonEnLabels=${[...new Set(nonEn.map(s => (s.label || '').split(' (')[0]))].slice(0, 12).join('|')}`);
  return { subs: subs.length, unv, enRows, nonEn: nonEn.length, ko, duals };
};
const b1 = Date.now();
const f1 = await snap('fetch1(+0s)', b1);
for (let t = 45; t <= 165; t += 40) {
  await new Promise(r => setTimeout(r, 40000));
  const s = await snap(`fetch@+${t + 40}s`, Date.now());
  if (s.unv === '0') { console.log('drain COMPLETE (unverified=0)'); break; }
}
console.log('done.');
