// Task 320 — anime TV windows hunt: measure the fem gateway's TV-vs-movie
// window flap rate directly (the user: "fem TV flaps more than movies").
// Probes /info + /movie/:id + /tv/:id/:s/:e with the renewed febbox ui token
// across several rounds, on titles measured live in Task 319 plus anime TV.
const FEM = 'https://fembox.aether.cx';
const UI = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDgxOTgsIm5iZiI6MTc5MjcwODE5OCwiZXhwIjoxODIzODEyMjE4LCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.RE3jeFO6FgCQN0B1X-HQGy1Qy0sR5lVW7AGVyTPIg4w';

const jf = async (url, ms = 10000) => {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36', Accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
    const t = await r.text();
    try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, parse: String(t).slice(0, 60) }; }
  } catch (e) { return { status: 0, err: e.message }; }
};

const MOVIES = [
  ['Inception', 27205],
  ['The Dark Knight', 155],
  ['Oppenheimer', 872585],
];
const TV = [
  ['Breaking Bad S1E1', 1396, 1, 1],
  ['Frieren S1E1', 209867, 1, 1],
  ['Freiren S1E28', 209867, 1, 28],
  ['One Piece S21E1 (anime TV)', 37854, 21, 1],
  ['Dan Da Dan S1E1 (anime TV)', 229672, 1, 1],
];

const ROUNDS = Number(process.argv[2] || 3);
let movieOk = 0, movieTries = 0, tvOk = 0, tvTries = 0;
const detail = [];
for (let round = 1; round <= ROUNDS; round++) {
  for (const [name, id] of MOVIES) {
    movieTries++;
    const g = await jf(`${FEM}/movie/${id}?ui=${UI}`);
    const n = Array.isArray(g.json?.sources) ? g.json.sources.length : -1;
    const subs = Array.isArray(g.json?.subtitles) ? g.json.subtitles.length : -1;
    if (n > 0) movieOk++;
    detail.push(`r${round} MOVIE ${name}: http=${g.status} tiers=${n} subs=${subs}`);
  }
  for (const [name, id, s, e] of TV) {
    tvTries++;
    const g = await jf(`${FEM}/tv/${id}/${s}/${e}?ui=${UI}`);
    const n = Array.isArray(g.json?.sources) ? g.json.sources.length : -1;
    const subs = Array.isArray(g.json?.subtitles) ? g.json.subtitles.length : -1;
    if (n > 0) tvOk++;
    detail.push(`r${round} TV    ${name}: http=${g.status} tiers=${n} subs=${subs}`);
  }
  if (round < ROUNDS) await new Promise(r => setTimeout(r, 3000));
}
console.log(detail.join('\n'));
console.log(`\nSUMMARY: movies ${movieOk}/${movieTries} windows live | TV ${tvOk}/${tvTries} windows live`);
