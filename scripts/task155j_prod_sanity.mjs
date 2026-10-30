// Task 155j — Frieren + Breaking Bad playback sanity pass from PROD vantage.
// imdb ids verified via TMDB external_ids first (no guessing), then:
//   1. prod /stream/series/<imdb>:1:1.json — per-source card counts + quality histogram
//   2. top cards playprobed through prod /debug/rawfetch (range-capped) — the
//      honest prod-egress view (sandbox egress is a documented soft-block class)
import fs from 'fs';
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = path.join(__dirname, 'task155_sanity_results.json');

// pull a TMDB key from the repo's central registry without printing it
const secrets = fs.readFileSync('/home/z/my-project/phoenix-analysis/src/utils/site-secrets.cjs', 'utf8');
const m = secrets.match(/TMDB_PRIMARY\s*[:=]\s*["']([a-f0-9]{32})["']/) || secrets.match(/["']([a-f0-9]{32})["']/);
if (!m) { console.error('no TMDB key found'); process.exit(1); }
const KEY = m[1];

async function jget(url, timeout = 60000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { Accept: 'application/json' } });
  return { status: r.status, json: await r.json().catch(() => null) };
}

// ---- 1. verify imdb ids via TMDB ----
const shows = [
  { name: 'Frieren: Beyond Journey\u2019s End', tmdb: 209867 },
  { name: 'Breaking Bad', tmdb: 1396 },
];
for (const s of shows) {
  const r = await jget(`https://api.themoviedb.org/3/tv/${s.tmdb}/external_ids?api_key=${KEY}`);
  s.imdb = r.json?.imdb_id || null;
  s.tmdbVerifiedName = r.json?.name || null; // external_ids has no name; fetch main
  const main = await jget(`https://api.themoviedb.org/3/tv/${s.tmdb}?api_key=${KEY}`);
  s.tmdbVerifiedName = main.json?.name || s.tmdbVerifiedName;
  console.log(`[155j] ${s.name}: tmdb=${s.tmdb} → imdb=${s.imdb} (TMDB name: "${s.tmdbVerifiedName}")`);
}
const bad = shows.filter(s => !s.imdb || !/^tt\d+$/.test(s.imdb));
if (bad.length) { console.error('[155j] ABORT — unverified imdb ids:', bad); process.exit(1); }

// ---- 2. prod stream rounds ----
const results = { shows: [], startedAt: new Date().toISOString() };
for (const s of shows) {
  const rec = { name: s.name, imdb: s.imdb, url: `${PROD}/stream/series/${s.imdb}:1:1.json` };
  const t0 = Date.now();
  const r = await jget(rec.url, 90000);
  rec.ms = Date.now() - t0;
  rec.status = r.status;
  const streams = Array.isArray(r.json?.streams) ? r.json.streams : [];
  rec.totalCards = streams.length;
  // per-source counts (name prefix before the last '·' segment is brand-agnostic; use meta or name tokens)
  const bySrc = {};
  const qualityHist = { '2160p': 0, '1080p': 0, '720p': 0, '480p': 0, other: 0 };
  for (const st of streams) {
    const nm = st.name || '';
    // addon native cards: "🐦‍🔥 PhoeniX · <quality> · <Source> · <Server>"
    const parts = nm.split('·').map(x => x.trim());
    const src = (st.name?.match(/PhoeniX · [^·]+ · ([^·]+) ·/) || [])[1]
      || (st.description?.match(/PhoeniX · [^·]+ · ([^·]+) ·/) || [])[1]
      || nm.replace(/🐦‍🔥/g, '').trim().split(' ').slice(-1)[0];
    bySrc[src] = (bySrc[src] || 0) + 1;
    const q = parts[1] || '';
    if (qualityHist[q] === undefined) qualityHist.other++;
    else qualityHist[q]++;
  }
  rec.bySource = bySrc;
  rec.qualityHistogram = qualityHist;
  // global ladder check on the returned order
  const rank = { '2160p': 0, '1080p': 1, '720p': 2, '480p': 3 };
  let violations = 0;
  let prev = -1;
  for (const st of streams) {
    const q = (st.name || '').split('·')[1]?.trim();
    const rk = rank[q];
    if (rk === undefined) continue;
    if (rk < prev) violations++;
    else prev = rk;
  }
  rec.ladderViolations = violations;
  results.shows.push(rec);
  console.log(`\n[155j] ${s.name} (${s.imdb}): ${streams.length} cards @${(rec.ms / 1000).toFixed(1)}s, ladderViolations=${violations}`);
  console.log('  bySource:', JSON.stringify(bySrc));
  console.log('  quality:', JSON.stringify(qualityHist));

  // ---- 3. playprobe top cards from PROD vantage via rawfetch ----
  const picks = [];
  const seenQ = new Set();
  for (const st of streams) {
    const q = (st.name || '').split('·')[1]?.trim() || '';
    const srcMatch = (st.name?.match(/PhoeniX · [^·]+ · ([^·]+) ·/) || [])[1] || '';
    if (!st.url) continue;
    if (seenQ.has(q) && picks.length >= 4) continue;
    if (picks.length >= 5) break;
    if (picks.some(p => p.src === srcMatch)) continue; // one card per source
    seenQ.add(q);
    picks.push({ src: srcMatch, q, url: st.url });
  }
  rec.playprobes = [];
  for (const p of picks) {
    const rf = `${PROD}/debug/rawfetch?url=${encodeURIComponent(p.url)}&maxbytes=4096`;
    try {
      const rr = await jget(rf, 40000);
      const body = rr.json || {};
      rec.playprobes.push({ src: p.src, q: p.q, status: body.status, ct: body.ct, head: (body.head || '').slice(0, 40) });
      console.log(`  probe ${p.src} ${p.q}: status=${body.status} ct=${body.ct || '?'} head=${(body.head || '').slice(0, 24).replace(/\n/g, '')}`);
    } catch (e) {
      rec.playprobes.push({ src: p.src, q: p.q, error: (e?.message || String(e)).slice(0, 80) });
      console.log(`  probe ${p.src} ${p.q}: ERR ${(e?.message || '').slice(0, 60)}`);
    }
  }
}

results.finishedAt = new Date().toISOString();
fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
console.log('\n[155j] evidence →', OUT);
