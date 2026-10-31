// Task 424 probe — production /stream card-embedded subtitles for Moana 2026 (TMDB 1108427)
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const t0 = Date.now();
const res = await fetch(`${BASE}/stream/movie/tmdb:1108427.json`, { headers: { accept: 'application/json' } });
const j = await res.json();
const streams = Array.isArray(j.streams) ? j.streams : [];
console.log(`HTTP ${res.status} in ${Date.now() - t0}ms; cards=${streams.length}`);
const refProviderOf = (u) => {
  try {
    const m = String(u || '').match(/\/subtitle-file\/([^/?#]+?)(?:\.vtt)?(?:[?#].*)?$/);
    if (!m) return 'external';
    try {
      const ref = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64url').toString('utf8'));
      return ref?.p || 'unknown';
    } catch { return 'undecodable'; }
  } catch { return 'external'; }
};
let cardsWithSubs = 0, totalTracks = 0, dualTracks = 0, langTotals = {}, labelSamples = [];
let maxPerCard = 0, maxCardIdx = -1;
streams.forEach((s, i) => {
  const subs = Array.isArray(s.subtitles) ? s.subtitles : [];
  if (subs.length) cardsWithSubs++;
  totalTracks += subs.length;
  if (subs.length > maxPerCard) { maxPerCard = subs.length; maxCardIdx = i; }
  for (const t of subs) {
    const l = String(t.lang || '?');
    langTotals[l] = (langTotals[l] || 0) + 1;
    if (String(t.lang).includes('+') || /dual/i.test(String(t.label || ''))) dualTracks++;
    const p = refProviderOf(t.url);
    if (labelSamples.length < 14) labelSamples.push({ lang: l, label: String(t.label || '(none)').slice(0, 48), provider: p, dual: t.dual === true });
  }
});
console.log(`cardsWithSubs=${cardsWithSubs}; totalTracks=${totalTracks}; maxPerCard=${maxPerCard} (card #${maxCardIdx}); dualTracks=${dualTracks}`);
console.log(`langTotals=${JSON.stringify(langTotals)}`);
console.log('sample tracks:');
for (const s of labelSamples) console.log(`  lang=${s.lang} provider=${s.provider} dual=${s.dual} label="${s.label}"`);
// per-card breakdown for a few cards
console.log('per-card counts (first 10 with subs):');
let shown = 0;
streams.forEach((s, i) => {
  const subs = Array.isArray(s.subtitles) ? s.subtitles : [];
  if (subs.length && shown < 10) {
    shown++;
    const langs = {};
    for (const t of subs) { const l = String(t.lang || '?'); langs[l] = (langs[l] || 0) + 1; }
    console.log(`  card#${i} ${String(s.name || '').slice(0, 40)} -> ${JSON.stringify(langs)}`);
  }
});
