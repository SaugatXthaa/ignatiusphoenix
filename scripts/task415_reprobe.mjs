// Task 415 — focused re-verification of the Task-414 flagged set, per owner lead:
//   ① febbox cookie was added to the Render env → verify the token-gated pair
//     (peckle, aether) + the cinecat febbox leg now deliver on PROD.
//   ② katdrama ("was working fine 3-4 hr ago") → deep multi-round re-probe on
//     prod + DIRECT upstream probes of the SvelteKit __data.json rung.
//   ③ every other CF-challenged / degraded source re-probed closely, both vantages,
//     before any verdict. Verify-first; no code is touched by this script.
// Artifacts → scripts/task415_reprobe_results.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const TIMEOUT_MS = 90000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function prodProbe(sourceId, type, probeId) {
  for (let tries = 0; tries < 3; tries++) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(`${PROD}/debug/source/${encodeURIComponent(sourceId)}?type=${type}&id=${encodeURIComponent(probeId)}&wait=2`, { signal: ctl.signal });
      clearTimeout(timer);
      const b = await r.json().catch(() => null);
      const res = { http: r.status, body: b, wallMs: Date.now() - t0 };
      if (r.status !== 429) return res;
      await sleep(8000);
    } catch (e) {
      clearTimeout(timer);
      const res = { http: 0, body: null, wallMs: Date.now() - t0, err: String(e?.cause?.code || e?.name || e) };
      if (tries === 2) return res;
      await sleep(4000);
    }
  }
  return { http: 429, body: null, wallMs: 0 };
}

function summarize(res) {
  if (!res.body) return `${res.err || `http ${res.http}`}`;
  const count = Number(res.body.count) || 0;
  const logs = res.body.logs || [];
  const febboxLeg = (logs.join(' ').match(/febbox=(\d+)/g) || []).join(' ');
  return `${count} cards ${febboxLeg}`.trim();
}

// direct upstream probes from the SANDBOX vantage (plain UA — mirrors the scrapers)
async function directProbe(label, url, headers = {}) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,application/json,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', ...headers }, signal: ctl.signal, redirect: 'follow' });
    clearTimeout(timer);
    const ct = r.headers.get('content-type') || '';
    let snippet = '';
    if (/json|ndjson|text/i.test(ct)) {
      const txt = await r.text().then(t => t.slice(0, 400));
      snippet = txt.replace(/\s+/g, ' ').slice(0, 220);
    }
    return { label, url, status: r.status, ct, ms: Date.now() - t0, finalUrl: r.url, snippet };
  } catch (e) {
    clearTimeout(timer);
    return { label, url, status: 0, err: String(e?.cause?.code || e?.name || e), ms: Date.now() - t0 };
  }
}

const PLAN = [
  // ① febbox family (the owner added the cookie to Render env)
  { id: 'peckle', type: 'series', probeId: 'tt0944947:1:1', tag: 'febbox-family', rounds: 1 },
  { id: 'aether', type: 'movie', probeId: 'tt1375666', tag: 'febbox-family', rounds: 1 },
  { id: 'cinecat', type: 'movie', probeId: 'tt1375666', tag: 'febbox-family', rounds: 1 },
  // ② katdrama deep re-probe (3 interleaved rounds, movie + series classes)
  { id: 'katdrama', type: 'movie', probeId: 'tt1375666', tag: 'katdrama-deep', rounds: 3 },
  { id: 'katdrama', type: 'series', probeId: 'tt0944947:1:1', tag: 'katdrama-deep', rounds: 3 },
  // ③ the CF walls + degraded set, two rounds each (challenge-cache window spacing)
  { id: 'animotvslash', type: 'series', probeId: 'tmdb:85937:1:1', tag: 'wall-recheck', rounds: 2 },
  { id: 'nikastream', type: 'series', probeId: 'tmdb:85937:1:1', tag: 'wall-recheck', rounds: 2 },
  { id: 'animecube', type: 'series', probeId: 'tmdb:85937:1:1', tag: 'wall-recheck', rounds: 2 },
  { id: 'anisnatch', type: 'movie', probeId: 'tt1375666', tag: 'wall-recheck', rounds: 2 },
  { id: 'hdfilme', type: 'movie', probeId: 'tt1375666', tag: 'wall-recheck', rounds: 2 },
  { id: 'toonworld4all', type: 'movie', probeId: 'tt1375666', tag: 'degraded-recheck', rounds: 2 },
  { id: 'persianstremio', type: 'movie', probeId: 'tt1375666', tag: 'degraded-recheck', rounds: 2 },
];

const prodRows = [];
console.log('══ PHASE A: prod vantage (paced, 429-backoff) ══');
for (const item of PLAN) {
  for (let round = 1; round <= item.rounds; round++) {
    const res = await prodProbe(item.id, item.type, item.probeId);
    const s = summarize(res);
    console.log(`  [r${round}] ${item.id.padEnd(15)} ${item.type.padEnd(6)} ${item.probeId.padEnd(20)} → ${s} (${Math.round(res.wallMs / 100) / 10}s)`);
    prodRows.push({ ...item, round, probe: `${item.type}:${item.probeId}`, http: res.http, wallMs: res.wallMs, count: res.body?.count ?? null, logs: (res.body?.logs || []).slice(0, 10), summarize: s });
    await sleep(2500);
  }
}

console.log('══ PHASE B: direct upstream probes (sandbox vantage, plain UA) ══');
const KMHD_Q = (base, q) => `${base}/__data.json?x-sveltekit-invalidated=01&q=${encodeURIComponent(q)}&page=1`;
const directPlan = [
  { label: 'katmoviehd root', url: 'https://new.katmoviehd.top/' },
  { label: 'katmoviehd search Inception', url: KMHD_Q('https://new.katmoviehd.top', 'Inception'), headers: { Referer: 'https://new.katmoviehd.top/' } },
  { label: 'katmoviehd search Breaking Bad', url: KMHD_Q('https://new.katmoviehd.top', 'Breaking Bad'), headers: { Referer: 'https://new.katmoviehd.top/' } },
  { label: 'katdrama.my root (TV base)', url: 'https://new.katdrama.my/' },
  { label: 'katdrama.my search Breaking Bad', url: KMHD_Q('https://new.katdrama.my', 'Breaking Bad'), headers: { Referer: 'https://new.katdrama.my/' } },
  { label: 'kmhd.me root', url: 'https://links.kmhd.me/' },
  { label: 'animotvslash root', url: 'https://animotvslash.org/' },
  { label: 'animotvslash wp-json search', url: 'https://animotvslash.org/wp-json/wp/v2/search?search=Demon%20Slayer&per_page=20&_fields=title%2Cid%2Curl' },
  { label: 'nikastream root', url: 'https://nikastream.blog/' },
  { label: 'animecube root', url: 'https://animecube.live/' },
  { label: 'anisnatch root', url: 'https://anisnatch.to/' },
  { label: 'hd-filme root (plain UA)', url: 'https://hd-filme.bond/' },
  { label: 'toonworld4all root', url: 'https://toonworld4all.lol/' },
  { label: 'persianstremio stream api', url: 'https://persianstremio.vercel.app/stream/movie/tt1375666.json' },
];
const directRows = [];
for (const d of directPlan) {
  const r = await directProbe(d.label, d.url, d.headers || {});
  console.log(`  ${r.label.padEnd(36)} → ${r.status}${r.ct ? ' ' + r.ct.split(';')[0] : ''} (${Math.round(r.ms / 100) / 10}s)${r.snippet ? ' | ' + r.snippet.slice(0, 120) : ''}${r.err ? ' ERR ' + r.err : ''}`);
  directRows.push(r);
  await sleep(1200);
}

const out = { generatedAt: new Date().toISOString(), prod: PROD, prodRows, directRows };
const outPath = path.join(ROOT, 'scripts', 'task415_reprobe_results.json');
fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(`written: ${outPath}`);
