#!/usr/bin/env node
// Task 443 — live all-provider subtitle census on PROD via the config-less
// owner-default path (rules.md 114/116): no raw key material is read, printed
// or stored; every track ref is decoded to its PROVIDER IDENTITY only.
// Verifies: keyless layer (atlantic), keyed providers that answer for the
// owner's stored keys (subsource/subdl/wyzie/jimaku), and whether the AI
// (xlat) chain is minted from the owner's translation config.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const TARGETS = [
  { label: 'Spider-Man 2002 (movie)', path: '/subtitles/movie/tt0145487.json' },
  { label: 'One Piece S1E1 (anime)', path: '/subtitles/series/tt0388629:1:1.json' },
];

function decodeRef(url) {
  const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(url || ''));
  if (!m) return { p: 'RAW_URL', raw: String(url).slice(0, 60) };
  try {
    const j = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return { p: j.p, l: j.l, srcP: j.src?.p, to: j.to, k: j.k ? 'yes' : 'no' };
  } catch { return { p: 'UNDECODABLE', raw: m[1].slice(0, 40) }; }
}

for (const t of TARGETS) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE + t.path, { signal: AbortSignal.timeout(90000) });
    const ms = Date.now() - t0;
    const ct = res.headers.get('x-phoenix-subs-debug') || '';
    if (!res.ok) { console.log(`${t.label}: HTTP ${res.status} (${ms}ms) ${ct}`); continue; }
    const j = await res.json();
    const subs = Array.isArray(j) ? j : (j.subtitles || []);
    const census = {};
    for (const s of subs) {
      const d = decodeRef(s.url);
      const key = d.p === 'xlat' ? `xlat->${d.to}` : d.p;
      census[key] = (census[key] || 0) + 1;
    }
    console.log(`\n=== ${t.label}: ${subs.length} tracks (${ms}ms) cfgSrc[${ct}]`);
    console.log('   provider census:', JSON.stringify(census));
    // sample one xlat entry for the live job fetch
    const xlat = subs.find(s => decodeRef(s.url).p === 'xlat');
    if (xlat) {
      console.log('   xlat sample:', JSON.stringify({ label: xlat.label?.slice(0, 70), lang: xlat.lang }));
      console.log('   xlat url:', xlat.url.slice(0, 130));
    }
  } catch (e) {
    console.log(`${t.label}: ERR ${String(e.message || e).slice(0, 100)}`);
  }
}
