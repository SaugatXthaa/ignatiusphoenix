// Task 140 — e2e: Animo (new) + AniKage (new variant) ship real, playable,
// subtitle-carrying sub+dub cards through the REAL /stream route, and the
// formatter Editor layout ships the user-ordered restructure.
// Run against a locally booted addon (PORT=7140).
const BASE = process.env.BASE || 'http://127.0.0.1:7140';

let pass = 0, fail = 0;
function check(label, ok, detail = '') {
  if (ok) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label}${detail ? ` — ${detail}` : ''}`); }
}

async function getStreams(path) {
  const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(150000) });
  if (!res.ok) return { error: res.status, streams: [] };
  const data = await res.json();
  return { streams: data.streams || [], error: null };
}

function cardText(s) {
  return `${s.name || ''} ${s.title || ''} ${s.description || ''}`;
}

// ─────────────────────────────────────────────────────────────────
console.log('\n== 1. Registry: animo + anikage present ==');
const sources = await (await fetch(`${BASE}/sources.json`)).json();
const ids = sources.map(s => s.id || s);
check('animo in registry', ids.includes('animo'));
check('anikage in registry', ids.includes('anikage'));
const animoEntry = sources.find(s => (s.id || s) === 'animo');
check('animo animeOnly+tags', animoEntry && animoEntry.animeOnly === true && Array.isArray(animoEntry.tags) && animoEntry.tags.includes('Anime'), JSON.stringify(animoEntry));

console.log('\n== 2. Frieren S1E1 — series round ==');
const t0 = Date.now();
const { streams: frierenStreams, error: frierenErr } = await getStreams('/stream/series/tt22248376:1:1.json');
const dt = ((Date.now() - t0) / 1000).toFixed(1);
check('series round returned', !frierenErr && frierenStreams.length > 0, `${frierenStreams.length} cards in ${dt}s${frierenErr ? ` err=${frierenErr}` : ''}`);

const anikageCards = frierenStreams.filter(s => /anikage/i.test(cardText(s)));
const animoCards = frierenStreams.filter(s => /animo/i.test(cardText(s)) && !/anikage|animotv/i.test(cardText(s)));
// AniMoTVSlash's label contains "Animo" — exclude it explicitly
const animotvCards = frierenStreams.filter(s => /animotv/i.test(cardText(s)));
check('AniKage cards present', anikageCards.length > 0, `${anikageCards.length} cards`);
check('Animo cards present', animoCards.length > 0, `${animoCards.length} cards (animotvslash separately: ${animotvCards.length})`);

const anikageSub = anikageCards.filter(s => /\bsub\b|japanese/i.test(cardText(s)));
const anikageDub = anikageCards.filter(s => /\bdub\b|english/i.test(cardText(s)));
check('AniKage sub+dub both', anikageSub.length > 0 && anikageDub.length > 0, `sub=${anikageSub.length} dub=${anikageDub.length}`);
const animoSub = animoCards.filter(s => /japanese|\bsub\b/i.test(cardText(s)));
const animoDub = animoCards.filter(s => /english|\bdub\b/i.test(cardText(s)));
check('Animo sub+dub both', animoSub.length > 0 && animoDub.length > 0, `sub=${animoSub.length} dub=${animoDub.length}`);

// Providers: anikage koto/kiwi/wave/dib, animo a-1/s-1/hd-1/hd-2
const akProviders = new Set(anikageCards.map(s => (cardText(s).match(/koto|kiwi|wave|dib|megg|neko/i) || [])[0]).filter(Boolean));
check('AniKage ≥2 providers live', akProviders.size >= 2, [...akProviders].join(','));
const animoServers = new Set(animoCards.map(s => (cardText(s).match(/HD-1|HD-2|A-1|S-1/i) || [])[0]).filter(Boolean));
check('Animo servers seen', animoServers.size >= 1, [...animoServers].join(','));

// Subtitles attached
const withSubs = [...anikageCards, ...animoCards].filter(s => Array.isArray(s.subtitles) && s.subtitles.length > 0);
check('subtitle tracks attached to cards', withSubs.length > 0, `${withSubs.length}/${anikageCards.length + animoCards.length} cards carry subs`);

// All new-source cards are proxy URLs (never raw header-gated URLs)
const nonProxy = [...anikageCards, ...animoCards].filter(s => !String(s.url || '').includes('/proxy?'));
check('every card routed via /proxy', nonProxy.length === 0, nonProxy.length ? nonProxy[0].url?.slice(0, 100) : '');

console.log('\n== 3. Playability of the shipped cards ==');
// Local-host artifact: card URLs carry ctx.hostUrl's https scheme even on
// the local http test server — swap the scheme for the playcheck fetches.
const localFetch = (u, opts) => fetch(String(u).replace('https://127.0.0.1:7140', 'http://127.0.0.1:7140'), opts);
async function playcheck(card, label, expectHls) {
  try {
    const res = await localFetch(card.url, { signal: AbortSignal.timeout(40000) });
    const text = await res.text();
    const isM3u8 = text.trimStart().startsWith('#EXTM3U');
    check(`${label} proxied fetch ${res.status}`, res.ok && isM3u8 === expectHls, text.slice(0, 60).replace(/\s+/g, ' '));
    return text;
  } catch (e) {
    check(`${label} proxied fetch`, false, e.message);
    return '';
  }
}
if (anikageCards[0]) await playcheck(anikageCards[0], 'AniKage card', true);
let animoMaster = '';
if (animoCards[0]) animoMaster = await playcheck(animoCards[0], 'Animo card', true);
// Animo tree: /p?t= children match no m3u8 pattern — the hls=1 rewrite must
// turn them into /proxy children. Fetch the first child to prove it.
if (animoMaster) {
  const child = animoMaster.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))[0];
  if (child) {
    try {
      const cUrl = child.startsWith('http') ? child : new URL(child, 'http://127.0.0.1:7140').href;
      const res = await localFetch(cUrl, { signal: AbortSignal.timeout(40000) });
      const text = await res.text();
      check('Animo variant child rewritten+playable', res.ok && text.trimStart().startsWith('#EXTM3U') && child.includes('/proxy?'), text.slice(0, 50).replace(/\s+/g, ' '));
    } catch (e) {
      check('Animo variant child rewritten+playable', false, e.message);
    }
  }
}
if (withSubs[0]) {
  const subUrl = withSubs[0].subtitles[0].url;
  try {
    const res = await localFetch(subUrl, { signal: AbortSignal.timeout(30000) });
    const text = await res.text();
    check('proxied subtitle is VTT', res.ok && /^\s*(WEBVTT|\uFEFFWEBVTT)/.test(text), text.slice(0, 40).replace(/\s+/g, ' '));
  } catch (e) {
    check('proxied subtitle is VTT', false, e.message);
  }
}

console.log('\n== 4. Movie path — Your Name (tt5311514) ==');
// NOTE: the resolver deliberately SKIPS animeOnly sources on movie requests
// (Task 69/91 measured budget rule — Itachi/Anikoto/AniKage/Animo all alike;
// env ANIME_SOURCES_ON_MOVIES=1 overrides). Movie support of the sources
// themselves is proven via /debug/source (handleInternal, bypasses skip).
const { streams: movieStreams } = await getStreams('/stream/movie/tt5311514.json');
check('movie round returns mainstream cards', movieStreams.length > 0, `${movieStreams.length} cards`);
for (const [sid, min] of [['animo', 4], ['anikage', 2]]) {
  try {
    const dbg = await (await fetch(`${BASE}/debug/source/${sid}?type=movie&id=tt5311514`, { signal: AbortSignal.timeout(120000) })).json();
    check(`${sid} resolves the anime movie (direct probe)`, (dbg.count || 0) >= min, `${dbg.count} cards in ${dbg.durationMs}ms`);
    if (dbg.results && dbg.results.length) {
      // /debug/source returns handleInternal output = RAW url + requestHeaders
      // (pre-extraction). Mirror the AnimeDirect extractor to build the proxy
      // URL exactly as the pipeline would at playback time. Upstreams soft-
      // rate-limit bursts (measured: same token 403s once, 200s on a later
      // identical request) — try up to 3 different providers' cards.
      let ok = false, snippet = '';
      for (const card of dbg.results.slice(0, 3)) {
        if (ok) break;
        let playUrl = String(card.url);
        if (!playUrl.includes('/proxy?')) {
          const p = new URL('/proxy', 'http://127.0.0.1:7140');
          p.searchParams.set('url', playUrl);
          const ref = card.requestHeaders?.Referer;
          if (ref) p.searchParams.set('referer', ref);
          if (card.meta?.forceHls) p.searchParams.set('hls', '1');
          playUrl = p.href;
        }
        for (let attempt = 0; attempt < 2 && !ok; attempt++) {
          const res2 = await localFetch(playUrl, { signal: AbortSignal.timeout(40000) });
          const text2 = await res2.text();
          ok = res2.ok && text2.trimStart().startsWith('#EXTM3U');
          snippet = text2.slice(0, 40).replace(/\s+/g, ' ');
          if (!ok) await new Promise(r => setTimeout(r, 1500));
        }
      }
      check(`${sid} movie card plays via /proxy`, ok, snippet);
    }
  } catch (e) {
    check(`${sid} resolves the anime movie (direct probe)`, false, e.message);
  }
}

console.log('\n== 5. Formatter Editor layout (Task 140 UI) ==');
const js = await (await fetch(`${BASE}/public/configure.js?v=130`)).text();
check('v=130 served', js.length > 1000);
// Renames
check('Import renamed (no "Import file" in editor)', !js.includes('"Import file"'));
check('Export renamed (no "Export JSON")', !js.includes('"Export JSON"'));
check('"Import" button present', js.includes('}, "Import")'));
check('"Export" button present', js.includes('}, "Export")'));
// Layout order: buttons row → presets row → Name Template → Description Template
const iImport = js.indexOf('}, "Import")');
const iPresetBar = js.indexOf('"Formatter template"');
const iName = js.indexOf('"Name Template"');
const iDesc = js.indexOf('"Description Template"');
check('order: Import < templates < Name < Description', iImport > 0 && iImport < iPresetBar && iPresetBar < iName && iName < iDesc, `${iImport},${iPresetBar},${iName},${iDesc}`);
// One horizontal line = same flex row for Import/Export/Save/Reset
const rowStart = js.indexOf('display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginTop: "12px"');
const rowSlice = rowStart > 0 ? js.slice(rowStart, rowStart + 2500) : '';
check('Import/Export/Save/Reset share one row', rowSlice.includes('"Import")') && rowSlice.includes('"Export")') && rowSlice.includes('"Save")') && rowSlice.includes('Reset to Default'), '');
// Import = .json device picker
const iEditorImport = js.indexOf('accept: "application/json,.json"');
check('editor Import input filtered to .json', iEditorImport > 0 && iEditorImport < js.indexOf('"Formatter template"'), '');
// Save button still opens the save dialog; Reset still restores default
check('Save wired to openSaveDialog', rowSlice.includes('onClick: openSaveDialog'));
check('Reset wired to handleUseDefaultFormatter', rowSlice.includes('onClick: handleUseDefaultFormatter'));

console.log(`\n=== RESULT: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
