// Task 501 — owner: "check subtitles are too less even i have added 4 api
// subtitles keys and 2 ai translation subtiles and 1 keyless ai transaltaion
// and all other key less subtiles provider, do verify first maybe i am
// mistaken … check and verify as a user as well in production for multiple
// movies/series animes and k dramas".
//
// OBSERVATION-ONLY production verify. No code changes here.
//
// Instruments (all on the LIVE deployment):
//   ① /subtitles/:type/:id.json — the EXACT route Stremio's picker calls.
//     Sent config-less so resolveSubtitleConfigFallback ② inherits the
//     OWNER's own dashboard state (their 4 legacy sub keys + language prefs
//     + dual) — i.e. "as configured". X-Phoenix-Subs-Debug carries
//     keys= / primary= / secondary= / dual= / tracks= / make= / cfgSrc=
//     kp=per-provider candidates·shipped·errors·cooldowns / unverified=.
//   ② /debug/subs — the keysDisabled=true control: pure keyless layer
//     (granite/natsuki/subtitlecat/osub/tsdb/scs/osv3) byProvider.
//   ③ POST /api/subtitles/test-keyless — the configure-UI keyless chips'
//     exact probe (same-origin posture, same as the dashboard itself).
//   ④ POST /api/subtitles/test-translation for the KEYLESS TR lanes
//     (googletranslate, subtitlecat) — the owner's "1 keyless ai translation".
//     Keyed TR engines are NOT probed with fake keys (would burn quota tiers
//     and prove nothing about the owner's own keys).
//   ⑤ materialization E2E: fetch one real track ref + (if present) one
//     Make (AI) xlat ref through /subtitle-file/ and count cues — proves
//     track URLs actually serve sanitized VTT end-to-end.
//
// Title slate (movie / movie / series / anime / K-drama), ids already
// verified in earlier tasks' two-step Cinemeta lookups or default probes:
//   tt0111161 Shawshank (movie, testSubKey's own probe title)
//   tt1375666 Inception (movie)
//   tmdb:1396:1:1 Breaking Bad S1E1 (series — /debug/subs default)
//   tmdb:209867:1:1 Jujutsu Kaisen S1E1 (anime)
//   tmdb:93405:1:1 Squid Game S1E1 (K-drama)

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = BASE; // same-origin posture exactly as the configure UI posts

const SLATE = [
  { name: 'Shawshank Redemption (movie)', type: 'movie', id: 'tt0111161' },
  { name: 'Inception (movie)', type: 'movie', id: 'tt1375666' },
  { name: 'Breaking Bad S1E1 (series)', type: 'series', id: 'tmdb:1396:1:1' },
  { name: 'Jujutsu Kaisen S1E1 (anime)', type: 'series', id: 'tmdb:209867:1:1' },
  { name: 'Squid Game S1E1 (K-drama)', type: 'series', id: 'tmdb:93405:1:1' },
];

const SUBTITLE_FILE_PATH = '/subtitle-file/';
const b64urlDecode = (s) => {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
};
function refProviderOf(url) {
  try {
    const m = String(url || '').match(/\/subtitle-file\/([^/?#]+?)(?:\.vtt)?(?:[?#].*)?$/);
    if (!m) return 'unknown';
    const raw = b64urlDecode(m[1]);
    const ref = JSON.parse(raw);
    return String(ref?.p || 'unknown');
  } catch { return 'unknown'; }
}

function parseDebugHeader(h) {
  const out = {};
  for (const part of String(h || '').split('; ')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

async function jget(url, timeoutMs = 70_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    const headers = Object.fromEntries(res.headers.entries());
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    return { status: res.status, headers, body };
  } finally { clearTimeout(t); }
}

async function jpost(url, payload, timeoutMs = 45_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, host: new URL(BASE).host },
      body: JSON.stringify(payload || {}),
      signal: ctl.signal,
    });
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    return { status: res.status, body };
  } finally { clearTimeout(t); }
}

async function fetchText(url, timeoutMs = 30_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    const text = await res.text();
    return { status: res.status, text };
  } finally { clearTimeout(t); }
}

function summarizePicker(title, r) {
  const dbg = parseDebugHeader(r.headers['x-phoenix-subs-debug']);
  const subs = Array.isArray(r.body?.subtitles) ? r.body.subtitles : [];
  const byLang = {};
  const byProvider = {};
  let makeCount = 0;
  let sampleNormal = null;
  let sampleMake = null;
  for (const s of subs) {
    const lang = String(s.lang || '?');
    byLang[lang] = (byLang[lang] || 0) + 1;
    const p = refProviderOf(s.url);
    if (p === 'xlat') { makeCount++; if (!sampleMake) sampleMake = s.url; }
    else {
      byProvider[p] = (byProvider[p] || 0) + 1;
      if (!sampleNormal) sampleNormal = s.url;
    }
  }
  return { title, status: r.status, dbg, total: subs.length, byLang, byProvider, makeCount, sampleNormal, sampleMake };
}

const results = { pickers: [], debugSubs: [], keylessChips: null, trLanes: {}, materialization: {}, notes: [] };

console.log('════ ① PICKER FACE (/subtitles, config-less → owner-default) ════');
for (const t of SLATE) {
  const url = `${BASE}/subtitles/${t.type}/${encodeURIComponent(t.id)}.json`;
  try {
    const r = await jget(url);
    const s = summarizePicker(t.name, r);
    results.pickers.push(s);
    console.log(`\n▶ ${t.name}  [HTTP ${r.status}]`);
    console.log(`  debug: ${r.headers['x-phoenix-subs-debug'] || '(none)'}`);
    console.log(`  tracks=${s.total}  make(AI)=${s.makeCount}`);
    console.log(`  byProvider: ${JSON.stringify(s.byProvider)}`);
    console.log(`  byLang: ${JSON.stringify(s.byLang)}`);
  } catch (e) {
    console.log(`▶ ${t.name}  PROBE FAILED: ${e.message}`);
    results.pickers.push({ title: t.name, error: e.message });
  }
}

console.log('\n════ ② KEYLESS CONTROL (/debug/subs, keysDisabled=true) ════');
for (const t of SLATE.slice(0, 3).concat([SLATE[4]])) {
  const url = `${BASE}/debug/subs?type=${t.type}&id=${encodeURIComponent(t.id)}`;
  try {
    const r = await jget(url, 40_000);
    const b = r.body || {};
    console.log(`▶ ${t.name}: count=${b.count} byProvider=${JSON.stringify(b.byProvider)} dur=${b.durationMs}ms timedOut=${b.timedOut}`);
    results.debugSubs.push({ title: t.name, count: b.count, byProvider: b.byProvider, timedOut: b.timedOut });
  } catch (e) {
    console.log(`▶ ${t.name}: probe failed ${e.message}`);
  }
}

console.log('\n════ ③ KEYLESS CHIPS (configure-UI probe, 7 layers) ════');
try {
  const r = await jpost(`${BASE}/api/subtitles/test-keyless`, {});
  const res = r.body?.results || {};
  for (const [id, v] of Object.entries(res)) {
    console.log(`  ${id}: ok=${v.ok} candidates=${v.candidates} ${v.latencyMs}ms ${v.message ? `msg="${String(v.message).slice(0, 60)}"` : ''}`);
  }
  results.keylessChips = res;
} catch (e) { console.log(`  keyless chips probe failed: ${e.message}`); }

console.log('\n════ ④ KEYLESS AI-TRANSLATION LANES ════');
for (const provider of ['googletranslate', 'subtitlecat']) {
  try {
    const r = await jpost(`${BASE}/api/subtitles/test-translation`, { provider }, 40_000);
    const v = r.body?.result || {};
    console.log(`  ${provider}: valid=${v.valid} ${v.latencyMs}ms msg="${String(v.message || '').slice(0, 90)}"`);
    results.trLanes[provider] = v;
  } catch (e) { console.log(`  ${provider}: probe failed ${e.message}`); }
}

console.log('\n════ ⑤ MATERIALIZATION E2E (one real track + one Make/AI track) ════');
const first = results.pickers.find((p) => p.sampleNormal);
if (first?.sampleNormal) {
  const url = first.sampleNormal;
  const r = await fetchText(url.startsWith('http') ? url : `${BASE}${url}`);
  const cues = (r.text.match(/-->/g) || []).length;
  console.log(`  real track (${refProviderOf(url)}): HTTP ${r.status} bytes=${r.text.length} cueArrows=${cues} head="${r.text.slice(0, 60).replace(/\s+/g, ' ')}"`);
  results.materialization.realTrack = { status: r.status, bytes: r.text.length, cues };
} else {
  console.log('  no real track sampled (no picker tracks)');
}
const mk = results.pickers.find((p) => p.sampleMake);
if (mk?.sampleMake) {
  const url = mk.sampleMake;
  const r = await fetchText(url.startsWith('http') ? url : `${BASE}${url}`);
  const cues = (r.text.match(/-->/g) || []).length;
  console.log(`  Make/AI track (${refProviderOf(url)}): HTTP ${r.status} bytes=${r.text.length} cueArrows=${cues}`);
  results.materialization.makeTrack = { status: r.status, bytes: r.text.length, cues };
} else {
  console.log('  no Make/AI track present in pickers (tr vault may be cold this boot — keyed TR rides install identity only)');
  results.notes.push('make=0 across pickers → AI-translation entries ride getTrConfigFor(ownerSid) seeded by real install traffic this boot; absence here is NOT proof the owner translation config is broken');
}

console.log('\n════ RAW JSON (for the record) ════');
console.log(JSON.stringify(results, null, 1).slice(0, 6000));
