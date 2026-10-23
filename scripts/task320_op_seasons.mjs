// One Piece season-numbering probe: TMDB S21E1 (Egghead) vs gateway indexing.
const FEM = 'https://fembox.aether.cx';
const UI = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDgxOTgsIm5iZiI6MTc5MjcwODE5OCwiZXhwIjoxODIzODEyMjE4LCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.RE3jeFO6FgCQN0B1X-HQGy1Qy0sR5lVW7AGVyTPIg4w';
const jf = async (url, ms = 12000) => {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
    const t = await r.text();
    try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, parse: t.slice(0, 60) }; }
  } catch (e) { return { status: 0, err: e.message }; }
};
const tryTv = async (tag, s, e) => {
  const g = await jf(`${FEM}/tv/37854/${s}/${e}?ui=${UI}`);
  const n = Array.isArray(g.json?.sources) ? g.json.sources.length : `http${g.status}`;
  const subs = Array.isArray(g.json?.subtitles) ? g.json.subtitles.length : '-';
  console.log(`${tag}: tiers=${n} subs=${subs}`);
  if (Array.isArray(g.json?.sources) && g.json.sources.length) {
    console.log(`   first: ${String(g.json.sources[0]?.quality)} ${String(g.json.sources[0]?.url).slice(0, 60)}`);
  }
};
await tryTv('OP S1E1 (Romance Dawn - TMDB S1)', 1, 1);
await tryTv('OP S1E5 (TMDB S1)', 1, 5);
await tryTv('OP S10E1 (TMDB S10 = Stampede arc era)', 10, 1);
await tryTv('OP S21E1 (Egghead - TMDB S21)', 21, 1);
await tryTv('OP S14E1000 (abs-1000 guess)', 14, 1000);
