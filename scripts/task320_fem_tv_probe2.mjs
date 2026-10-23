// Task 320 — why do SOME anime TV windows die deterministically?
// Probe /info/tv for the failing shows + try superstream-id vs tmdb-id + episode shapes.
const FEM = 'https://fembox.aether.cx';
const UI = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDgxOTgsIm5iZiI6MTc5MjcwODE5OCwiZXhwIjoxODIzODEyMjE4LCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.RE3jeFO6FgCQN0B1X-HQGy1Qy0sR5lVW7AGVyTPIg4w';
const jf = async (url, ms = 12000) => {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36', Accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
    const t = await r.text();
    try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, parse: String(t).slice(0, 80) }; }
  } catch (e) { return { status: 0, err: e.message }; };
};
const show = (tag, g) => {
  const ss = g.json?.superstream;
  console.log(`${tag}: http=${g.status} ${ss ? `superstream.id=${ss.id} title="${ss.title}"` : `body=${JSON.stringify(g.json ?? g.parse ?? g.err ?? {}).slice(0, 120)}`}`);
  return ss?.id;
};
// failing shows
const ddd = await show('info/tv/229672 (Dan Da Dan)', await jf(`${FEM}/info/tv/229672`));
const op = await show('info/tv/37854 (One Piece)', await jf(`${FEM}/info/tv/37854`));
// controls that work
const bb = await show('info/tv/1396 (Breaking Bad)', await jf(`${FEM}/info/tv/1396`));
const fr = await show('info/tv/209867 (Frieren)', await jf(`${FEM}/info/tv/209867`));

// If superstream.id differs from tmdb id, try the /tv route with the SUPERSTREAM id.
const tryTv = async (tag, id, s, e) => {
  const g = await jf(`${FEM}/tv/${id}/${s}/${e}?ui=${UI}`);
  console.log(`${tag}: http=${g.status} tiers=${Array.isArray(g.json?.sources) ? g.json.sources.length : 'shape'} subs=${Array.isArray(g.json?.subtitles) ? g.json.subtitles.length : '-'}`);
};
console.log('--- superstream-id vs tmdb-id on /tv route ---');
if (op && op !== 37854) { await tryTv('OnePiece superstream id 1x1', op, 1, 1); await tryTv('OnePiece superstream id 21x1', op, 21, 1); }
if (ddd && ddd !== 229672) { await tryTv('DanDaDan superstream id 1x1', ddd, 1, 1); }
else if (ddd) { console.log('(superstream id == tmdb id for Dan Da Dan — 404 is gateway-side absence)'); await tryTv('DanDaDan tmdb 1x1 retry', 229672, 1, 1); }
// One Piece absolute-episode hypothesis (season 21 = Egghead; gateway may index by absolute ep)
console.log('--- One Piece absolute episode shapes ---');
await tryTv('OnePiece tmdb S1E1094', 37854, 1, 1094);
await tryTv('OnePiece tmdb S21E1094', 37854, 21, 1094);
// Dan Da Dan retry via /info/tv season shape — maybe /tv/:id/:s/:e needs ep>0 specials
console.log('--- Dan Da Dan episode variations ---');
await tryTv('DDD S1E2', 229672, 1, 2);
await tryTv('DDD S1E12', 229672, 1, 12);
// Frieren later episodes (subs=3 at E28 — check E1 vs E28 tiers)
await tryTv('Frieren S1E1 ctrl', 209867, 1, 1);
await tryTv('Frieren S1E28 ctrl', 209867, 1, 28);
