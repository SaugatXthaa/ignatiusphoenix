// Task 424 verify-first probe — production subtitle pipeline for Moana (2026 live action, TMDB 1108427)
// Reads the X-Phoenix-Subs-Debug header + per-language track counts on three faces:
//   1. plain /subtitles (no identity → ownerSubtitleConfig fallback face)
//   2. forced configured face (?sub_langs_primary=en&sub_langs_secondary=ko&sub_dual=on)
//   3. control title (Inception tmdb:27205) on the plain face — is Moana special or is the layer broken?
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';

async function probe(label, path) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}${path}`, { headers: { accept: 'application/json' } });
  const dbg = res.headers.get('x-phoenix-subs-debug') || '(no header)';
  const cache = res.headers.get('cache-control') || '';
  let body = null;
  try { body = await res.json(); } catch { /* ignore */ }
  const subs = Array.isArray(body?.subtitles) ? body.subtitles : [];
  const byLang = {};
  for (const s of subs) {
    const l = String(s.lang || '?');
    byLang[l] = (byLang[l] || 0) + 1;
  }
  const duals = subs.filter((s) => s.dual === true || String(s.lang).includes('+') || /dual/i.test(String(s.label || '')));
  console.log(`\n=== ${label} === ${path}`);
  console.log(`HTTP ${res.status} in ${Date.now() - t0}ms; Cache-Control: ${cache}`);
  console.log(`X-Phoenix-Subs-Debug: ${dbg}`);
  console.log(`tracks=${subs.length}; byLang=${JSON.stringify(byLang)}`);
  console.log(`dual tracks=${duals.length}${duals.length ? ' -> ' + duals.slice(0, 3).map((d) => `${d.lang}:${String(d.label || '').slice(0, 40)}`).join(' | ') : ''}`);
  // sample a few labels per language bucket
  for (const [l, n] of Object.entries(byLang)) {
    const sample = subs.filter((s) => s.lang === l).slice(0, 2).map((s) => String(s.label || s.id).slice(0, 60));
    console.log(`  [${l}] n=${n} e.g. ${sample.join(' ;; ')}`);
  }
}

const q = new URLSearchParams({ sub_langs_primary: 'en', sub_langs_secondary: 'ko', sub_dual: 'on' }).toString();

await probe('MOANA plain (owner-fallback face)', '/subtitles/movie/tmdb:1108427.json');
await probe('MOANA forced en+ko+dual', `/subtitles/movie/tmdb:1108427.json?${q}`);
await probe('CONTROL Inception plain', '/subtitles/movie/tmdb:27205.json');
await probe('CONTROL Inception forced en+ko+dual', `/subtitles/movie/tmdb:27205.json?${q}`);
