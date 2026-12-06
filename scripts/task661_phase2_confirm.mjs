// Task 661 phase 2 — confirm probes for the 37 zero-card sources with
// title-class-correct titles and FULL log tails. A source is classified
// verified-DOWN only if every title in its class also returns 0.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const WAIT = 14000;
const T = {
  inception: { type: 'movie', id: 'tt1375666' },
  cotw: { type: 'movie', id: 'tt7504726' },
  got: { type: 'series', id: 'tt0944947:1:1' },
  frieren: { type: 'series', id: 'tmdb:209867:1:1' },
  demonslayer: { type: 'series', id: 'tmdb:85937:1:1' },
};
const A = [T.frieren, T.demonslayer]; // anime-class confirm pair
const M = [T.inception, T.cotw]; // movie-class confirm pair
const S = [T.got, T.inception]; // general series+movie pair

// per-source probe plans: [probe list]
const PLANS = {
  anikoto: A, animo: A, anichan: A, animecube: A, gogoanime: A, allwish: A,
  animesalt: A, gotaku: A, toonworld4all: A, nekowatch: A, anisnatch: A, kadar: A,
  animotvslash: A,
  asiantv: [T.got, T.cotw],
  vivarium: M, moviebox: M, aether: M, rogmovies: M, moviesmod: M,
  hdhub4uv2: M, katdrama: M, movies4u: M, cinejoyaio: M, bollyflix: M,
  megakino: M,
  castle: S, cinesrc: S, movieshuntv2: S, imdbplay: S, peckle: S,
  videasy: S, vidbolt: S,
  atlantic: [T.frieren, T.inception],
  vidora: [T.inception, T.got],
  mkvdrama: S, bingebang: S,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probe(src, t) {
  const url = `${BASE}/debug/source/${src}?type=${t.type}&id=${t.id}&wait=${WAIT}`;
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 90000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    const body = await r.json().catch(() => ({}));
    if (r.status === 429) { await sleep(((body.retryAfter || 15)) * 1000); return probe(src, t); }
    const cards = Array.isArray(body.results) ? body.results.length
      : Array.isArray(body.cards) ? body.cards.length
      : Array.isArray(body.streams) ? body.streams.length : null;
    return { src, t: `${t.type}:${t.id}`, cards, dur: body.durationMs, logs: (body.logs || []).slice(-12) };
  } catch (e) {
    return { src, t: `${t.type}:${t.id}`, cards: null, dur: null, logs: ['FETCH_ERR ' + String(e && e.message || e)] };
  } finally { clearTimeout(to); }
}

async function main() {
  const entries = Object.entries(PLANS);
  const out = [];
  let i = 0;
  async function worker() {
    while (i < entries.length) {
      const [src, list] = entries[i++];
      const runs = [];
      for (const t of list) {
        const r = await probe(src, t);
        console.error(`[p2] ${src} ${r.t} -> ${r.cards} cards ${r.dur ?? '?'}ms`);
        runs.push(r);
        if (r.cards > 0) break; // one hit = source alive; stop probing it
        await sleep(1500);
      }
      out.push({ src, runs });
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);
  console.log('\n=== PHASE 2 CONFIRM ===');
  for (const { src, runs } of out) {
    const alive = runs.some((r) => (r.cards || 0) > 0);
    console.log(`\n${src}: ${alive ? 'ALIVE (recovered in phase2)' : 'VERIFIED-0 on all titles'}`);
    for (const r of runs) {
      console.log(`  ${r.t} -> ${r.cards} cards ${r.dur ?? '?'}ms`);
      for (const l of r.logs.slice(-6)) console.log('     ', String(l).slice(0, 190));
    }
  }
  (await import('fs')).writeFileSync('/tmp/source_audit_2.json', JSON.stringify(out, null, 1));
}
main().catch((e) => { console.error(e); process.exit(1); });
