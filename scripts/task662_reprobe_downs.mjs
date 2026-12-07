// Task 662 — solo re-probes of the audit-ambiguous down sources.
// The 85-source audit ran conc=7; cinesrc answered "round budget busy" and
// several rows came back cards=null (probe shape/timeout). This script runs
// the candidates ONE AT A TIME with class-correct titles so every verdict is
// clean. Read-only.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const T = { movie: 'tt1375666', series: 'tt0944947:1:1', anime: 'tmdb:209867:1:1' };

// sourceId -> probe type + id (animeOnly sources get Frieren)
const CANDS = [
  ['nikastream', 'series', T.anime],
  ['cinesrc', 'movie', T.movie],
  ['anikoto', 'anime', T.anime],
  ['anipm', 'anime', T.anime],
  ['animo', 'anime', T.anime],
  ['asiantv', 'movie', T.movie],
  ['animecube', 'anime', T.anime],
  ['animesalt', 'movie', T.movie],
  ['anisnatch', 'movie', T.movie],
  ['gogoanime', 'anime', T.anime],
  ['nekowatch', 'movie', T.movie],
  ['rogmovies', 'movie', T.movie],
  ['vivarium', 'movie', T.movie],
  ['peckle', 'movie', T.movie],
  ['kadar', 'anime', T.anime],
  ['anichan', 'anime', T.anime],
  ['aether', 'movie', T.movie],
  ['2dhive', 'anime', T.anime],
  ['anikage', 'anime', T.anime],
  ['animegg', 'anime', T.anime],
  ['hianime', 'anime', T.anime],
  ['katdrama', 'movie', T.movie],
  ['allwish', 'anime', T.anime],
  ['movieshuntv2', 'series', T.anime],
];

async function probe(sourceId, type, id) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 75000);
  try {
    const r = await fetch(`${BASE}/debug/source/${sourceId}?type=${type}&id=${id}&wait=14000`, { signal: ctl.signal });
    const body = await r.json().catch(() => ({}));
    const cards = Array.isArray(body.results) ? body.results.length : null;
    const logs = (body.logs || []).filter((l) => /(fail|403|404|429|timeout|error|ENOTFOUND|challenge|blocked|empty|honest)/i.test(l)).slice(0, 3);
    return { sourceId, type, cards, ms: body.durationMs, logs };
  } catch (e) {
    return { sourceId, type, cards: null, ms: null, logs: ['probe-throw: ' + (e && e.message)] };
  } finally { clearTimeout(t); }
}

const only = process.argv.slice(2);
for (const [sid, type, id] of CANDS) {
  if (only.length && !only.includes(sid)) continue;
  const r = await probe(sid, type, id);
  const tag = r.cards > 0 ? 'UP' : (r.cards === 0 ? 'DOWN' : 'NULL');
  console.log(`${tag}  ${r.sourceId.padEnd(14)} type=${r.type.padEnd(6)} cards=${r.cards} ms=${r.ms}`);
  (r.logs || []).forEach((l) => console.log('     ', String(l).slice(0, 160)));
}
