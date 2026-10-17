// task285r24_source_audit.mjs — multi-title content-identity audit.
// User order: "every sources check with multiple movies/series/animes to
// confirm some doesn't have same specific content, before returning results."
// For EVERY source: probe with several DIFFERENT titles (2 movies + 1 series
// episode + 1 anime episode for anime-only sources), fingerprint each result
// set the same way SourceMonitor.contentFingerprint does (name-set + url-path
// set hashes), and flag any source whose fingerprint matches across two
// different titles — the "same specific content regardless of what you ask
// for" defect class (the measured Castle wrong-content bug).
import fs from 'fs';

const BASE = process.env.BASE || 'http://127.0.0.1:7100';
const OUT = '/home/z/my-project/phoenix-fix/scripts/task285r24_source_audit.json';
const PROBES = [
  { type: 'movie', id: 'tt1375666', label: 'Inception' },
  { type: 'movie', id: 'tt15239678', label: 'Dune 2' },
  { type: 'series', id: 'tt0903747:1:1', label: 'Breaking Bad S1E1' },
];
const ANIME_PROBES = [
  { type: 'series', id: 'tmdb:209867:2:1', label: 'Frieren S2E1' },
  { type: 'series', id: 'tmdb:134667:2:2', label: 'Sword S2E2' },
];

const sources = await (await fetch(`${BASE}/sources.json`)).json();
const animeOnly = new Set(sources.filter(s => s.animeOnly).map(s => s.id));
console.log(`audit: ${sources.length} sources, ${animeOnly.size} anime-only`);

// fingerprint — same normalization as SourceMonitor.contentFingerprint
// (r24-hardened: host + path + normalized query with rotating params
// stripped, our own /proxy wrappers unwrapped to the inner url — the first
// audit run's path-only matching false-flagged stellar/atlantic/animelover,
// which carry per-title payloads behind generic gateway paths).
const FP_STRIP = new Set(['token','expires','expire','sig','signature','key','auth','authorization','ts','time','nonce','e','exp','hdnts']);
function fpUrlIdentity(u) {
  try {
    let uu = (u instanceof URL) ? u : new URL(String(u));
    if (!/^https?:$/.test(uu.protocol)) return null;
    if ((uu.pathname === '/proxy' || uu.pathname === '/range-proxy' || uu.pathname.startsWith('/reanime-proxy')) && uu.searchParams.get('url')) {
      uu = new URL(uu.searchParams.get('url'));
    }
    const params = [...uu.searchParams.entries()].filter(([k]) => !FP_STRIP.has(k.toLowerCase())).map(([k, v]) => `${k}=${v}`).sort();
    return uu.host + uu.pathname.replace(/\/+$/, '') + (params.length ? `?${params.join('&')}` : '');
  } catch { return null; }
}
function fingerprint(results) {
  if (!Array.isArray(results) || !results.length) return null;
  const names = [], paths = [];
  for (const r of results.slice(0, 60)) {
    const nm = String(r?.name || r?.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const ds = String(r?.description || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (nm) names.push(nm);
    if (nm && ds && ds !== nm) names.push(ds);
    const id = fpUrlIdentity(r?.url || r?.externalUrl || null);
    if (id) paths.push(id);
  }
  if (!names.length && !paths.length) return null;
  const hash = (arr) => {
    const s = [...new Set(arr)].sort().join('\u0001');
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(36);
  };
  return { name: names.length ? hash(names) : null, path: paths.length ? hash(paths) : null, n: results.length };
}

async function probe(sourceId, probe) {
  const url = `${BASE}/debug/source/${sourceId}?type=${probe.type}&id=${encodeURIComponent(probe.id)}`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    const j = await r.json();
    return { count: j.count || 0, fp: fingerprint(j.results), logs: undefined };
  } catch (e) {
    return { count: 0, fp: null, error: String(e?.message || e).slice(0, 80) };
  }
}

const out = { at: new Date().toISOString(), sources: {}, staticContent: [], probeTitles: [...PROBES, ...ANIME_PROBES].map(p => p.label) };
const queue = sources.map(s => s.id);
const results = {};
const CONC = Number(process.env.AUDIT_CONC || 4);
let i = 0;
async function worker() {
  while (i < queue.length) {
    const id = queue[i++];
    const probes = animeOnly.has(id) ? ANIME_PROBES : PROBES;
    const rows = [];
    for (const p of probes) {
      const r = await probe(id, p);
      rows.push({ ...p, ...r });
      process.stdout.write(`  ${id} × ${p.label}: ${r.count}${r.error ? ' (' + r.error + ')' : ''}\n`);
    }
    // static-content verdict: identical fingerprint across two DIFFERENT titles
    let staticFlag = null;
    for (let a = 0; a < rows.length && !staticFlag; a++) {
      for (let b = a + 1; b < rows.length; b++) {
        const fa = rows[a].fp, fb = rows[b].fp;
        if (!fa || !fb || rows[a].count === 0 || rows[b].count === 0) continue;
        if ((fa.name && fb.name && fa.name === fb.name) || (fa.path && fb.path && fa.path === fb.path)) {
          staticFlag = { a: rows[a].label, b: rows[b].label, via: fa.name && fa.name === fb.name ? 'name-set' : 'url-path-set', counts: [rows[a].count, rows[b].count] };
          break;
        }
      }
    }
    results[id] = {
      probes: rows.map(r => ({ label: r.label, count: r.count, ms: undefined, error: r.error || null })),
      staticContent: staticFlag,
      delivered: rows.filter(r => r.count > 0).length,
    };
    if (staticFlag) out.staticContent.push({ id, ...staticFlag });
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
out.sources = results;
out.flagged = out.staticContent.length;
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(`\nAUDIT DONE — ${Object.keys(results).length} sources, ${out.staticContent.length} static-content flags`);
for (const f of out.staticContent) console.log(`  FLAG ${f.id}: same content for ${f.a} AND ${f.b} (${f.via})`);
