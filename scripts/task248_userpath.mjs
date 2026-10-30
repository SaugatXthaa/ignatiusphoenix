// Task 248 — user-path proof: poll merged /stream until vidy delivers
// (no debug warm-up — exactly what a user's Stremio request does).
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const jget = async (u, t = 90000) => (await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(t) })).json();

let vidyCards = [], all = 0, rounds = 0;
for (let i = 1; i <= 10; i++) {
  rounds = i;
  const st = await jget(`${BASE}/stream/movie/tmdb:27205.json`);
  all = (st.streams || []).length;
  // vidy cards: name/title carries "Vidy <City>" (serverName chain) — FrameX
  // rides the same zenoak CDN, so host-matching would false-positive.
  vidyCards = (st.streams || []).filter(s => /\bVidy\s+(Miami|Boise|Seattle|Phoenix|Atlanta|Reno|Vegas|Austin|Anikoto)/.test(String(s.name || '') + ' ' + String(s.title || '')));
  console.log(`round ${i}: total=${all} vidy=${vidyCards.length}`);
  if (vidyCards.length >= 3) break;
  await sleep(80000);
}

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log(`PASS ${label}${extra ? ' — ' + extra : ''}`); } else { fail++; console.log(`FAIL ${label}${extra ? ' — ' + extra : ''}`); } };
ok(vidyCards.length >= 3, `merged vidy cards after ${rounds} round(s)`, `vidy=${vidyCards.length} total=${all}`);
const proxied = vidyCards.filter(s => String(s.url || '').includes('/proxy?'));
ok(proxied.length === vidyCards.length && proxied.length > 0, 'all vidy cards /proxy-wrapped', `${proxied.length}/${vidyCards.length}`);
ok(vidyCards.some(s => /2160|4K/i.test(String(s.description || '') + String(s.title || ''))), 'vidy 4K card in merged response');
ok(vidyCards.some(s => (s.subtitles || []).length > 0), 'vidy merged cards carry subtitle tracks', `${Math.max(...vidyCards.map(s => (s.subtitles || []).length))} tracks`);
const pick = proxied[0]?.url || vidyCards[0]?.url;
if (pick) {
  const r = await fetch(pick, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45000) });
  const body = await r.text();
  ok(r.status === 200 && body.startsWith('#EXTM3U'), 'playprobe #EXTM3U through prod', `status=${r.status} bytes=${body.length}`);
  const throughProxy = body.includes('/proxy?') || proxied.length === 0;
  ok(throughProxy, 'playlist segments rewritten through /proxy');
  const subs = proxied[0]?.subtitles || vidyCards[0]?.subtitles || [];
  if (subs.length) {
    const sr = await fetch(subs[0].url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) });
    const sb = await sr.text();
    ok(sr.status === 200 && !sb.trim().startsWith('<'), 'subtitle track fetches clean', `status=${sr.status} bytes=${sb.length}`);
  } else console.log('SKIP subtitle — no tracks on picked card');
}
console.log(`\n=== USER-PATH PROOF: ${pass} pass / ${fail} fail (${rounds} rounds) ===`);
process.exit(fail ? 1 : 0);
