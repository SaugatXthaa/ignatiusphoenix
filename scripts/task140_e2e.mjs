// Task 140 — e2e: Animo (new) + AniKage (new variant) ship real, playable,
// subtitle-carrying sub+dub cards through the REAL /stream route, and the
// formatter Editor layout ships the user-ordered restructure.
// Run against a locally booted addon (PORT=7140).
import { execSync } from "child_process";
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

// Card routing contract (Task 140):
//   AniKage → /proxy cards (server-side Referer, measured playing)
//   Animo   → DIRECT cdn.4animo.xyz cards + behaviorHints.proxyHeaders
//             (the /proxy hls=1 path TARPITS from Render's egress — §C#19)
const akNonProxy = anikageCards.filter(s => !String(s.url || '').includes('/proxy?'));
check('AniKage cards routed via /proxy', akNonProxy.length === 0);
const amDirect = animoCards.filter(s => /^https:\/\/cdn\.4animo\.xyz\//.test(String(s.url || '')));
const amProxy = animoCards.filter(s => String(s.url || '').includes('/proxy?'));
check('Animo cards ship DIRECT (cdn.4animo.xyz) for device proxyHeaders', amDirect.length === animoCards.length, `${amDirect.length}/${animoCards.length} direct, ${amProxy.length} proxied`);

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
// Animo: device-direct contract — the card URL is raw; the PLAYER (libcurl
// fingerprint) sends the Referer from proxyHeaders. node fetch's undici
// fingerprint is 403'd BY DESIGN of the gate — use real curl for the check.
function curlBody(url, referer) {
  const ref = referer ? `-H "Referer: ${referer}"` : '';
  return execSync(`curl -s --max-time 30 ${ref} -H "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" "${url}"`, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
}
if (animoCards[0]) {
  try {
    const ref = animoCards[0].proxyHeaders?.request?.Referer;
    const text = curlBody(String(animoCards[0].url), ref);
    const ok = text.trimStart().startsWith('#EXTM3U');
    check('Animo direct card + curl Referer (device contract)', ok, text.slice(0, 45).replace(/\s+/g, ' '));
    if (ok) {
      const child = text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))[0];
      if (child && child.includes('cdn.4animo.xyz')) {
        const cText = curlBody(child, ref);
        check('Animo direct child + curl Referer plays', cText.trimStart().startsWith('#EXTM3U'), cText.slice(0, 40).replace(/\s+/g, ' '));
      }
    }
  } catch (e) {
    check('Animo direct card + curl Referer (device contract)', false, String(e.message).slice(0, 80));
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
      // (pre-extraction). AniKage → proxy URL; Animo → direct URL + Referer
      // (device contract). Upstreams soft-rate-limit bursts — try up to 3
      // different providers' cards.
      let ok = false, snippet = '';
      for (const card of dbg.results.slice(0, 3)) {
        if (ok) break;
        const ref = card.requestHeaders?.Referer;
        let playUrl = String(card.url);
        const isDirect = !playUrl.includes('/proxy?');
        for (let attempt = 0; attempt < 2 && !ok; attempt++) {
          let text2 = '';
          if (isDirect) {
            // device-direct card — curl = libcurl fingerprint (node undici is 403'd by design)
            try { text2 = curlBody(playUrl, ref); } catch (e2) { text2 = String(e2.message).slice(0, 60); }
          } else {
            const res2 = await localFetch(playUrl, { signal: AbortSignal.timeout(40000) });
            text2 = await res2.text();
          }
          ok = text2.trimStart().startsWith('#EXTM3U');
          snippet = text2.slice(0, 40).replace(/\s+/g, ' ');
          if (!ok) await new Promise(r => setTimeout(r, 1500));
        }
      }
      check(`${sid} movie card plays (device/proxy contract)`, ok, snippet);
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
check('"Import" button present', js.includes(', "Import")'));
check('"Export" button present', js.includes(', "Export")'));
// Task 149 polish contract: the four actions are tool-buttons, Save is the
// accent primary, the Modified pill ships.
check('editor actions use .tool-button', (js.match(/className: "tool-button/g) || []).length >= 4);
check('Save is primary (is-primary)', js.includes('"tool-button is-primary"'));
check('dirty-pill ships (Modified indicator)', js.includes('dirty-pill'));
// Layout order: buttons row → presets row → Name Template → Description Template
const iImport = js.indexOf(', "Import")');
const iPresetBar = js.indexOf('"Formatter template"');
const iName = js.indexOf('"Name Template"');
const iDesc = js.indexOf('"Description Template"');
check('order: Import < templates < Name < Description', iImport > 0 && iImport < iPresetBar && iPresetBar < iName && iName < iDesc, `${iImport},${iPresetBar},${iName},${iDesc}`);
// One horizontal line = same flex row for Import/Export/Save/Reset
const rowStart = js.indexOf('display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginTop: "12px"');
const rowSlice = rowStart > 0 ? js.slice(rowStart, rowStart + 2500) : '';
check('Import/Export/Save/Reset share one row', rowSlice.includes('"Import")') && rowSlice.includes('"Export")') && rowSlice.includes('"Save")') && rowSlice.includes('Reset to Default'), '');
check('every editor action iconed + primary Save in-row', rowSlice.includes('h(Upload') && rowSlice.includes('h(Download') && rowSlice.includes('h(Bookmark') && rowSlice.includes('h(RotateCcw'), '');
// Import = .json device picker
const iEditorImport = js.indexOf('accept: "application/json,.json"');
check('editor Import input filtered to .json', iEditorImport > 0 && iEditorImport < js.indexOf('"Formatter template"'), '');
// Save button still opens the save dialog; Reset still restores default
check('Save wired to openSaveDialog', rowSlice.includes('onClick: openSaveDialog'));
check('Reset wired to handleUseDefaultFormatter', rowSlice.includes('onClick: handleUseDefaultFormatter'));

console.log(`\n=== RESULT: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
