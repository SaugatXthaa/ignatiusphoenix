#!/usr/bin/env node
// Task 408 — convergence experiment on a FRESH title (no caches touched).
// Reproduces the user's Stremio experience: open a cold title, refresh a few
// times, watch whether the 4K-capable heavy sources ever converge.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ID = process.env.TITLE_ID || 'tt1375666'; // Inception — untouched today
const ROUNDS = Number(process.env.ROUNDS || 4);
const GAP_MS = Number(process.env.GAP_MS || 20000);

const tally = (st) => {
  const perSource = {};
  let fourK = 0;
  for (const s of st) {
    const m = String(s.name || '').split('·').map(x => x.trim());
    const src = m[2] || '?';
    perSource[src] = (perSource[src] || 0) + 1;
    if (/4k|2160/i.test(s.name + ' ' + (s.description || ''))) fourK++;
  }
  return { perSource, fourK };
};

for (let r = 1; r <= ROUNDS; r++) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 120000);
  try {
    const res = await fetch(`${BASE}/stream/movie/${ID}.json`, { signal: ctl.signal });
    const j = await res.json();
    const st = j.streams || [];
    const { perSource, fourK } = tally(st);
    const srcs = Object.keys(perSource).length;
    const uhd = perSource['UHDMovies'] || 0;
    console.log(`r${r}: ${Date.now() - t0}ms streams=${st.length} sources=${srcs} 4Kcards=${fourK} UHDMovies=${uhd}`);
    console.log(`   ${JSON.stringify(perSource)}`);
  } catch (e) {
    console.log(`r${r}: ERROR ${e.message}`);
  } finally { clearTimeout(to); }
  if (r < ROUNDS) await new Promise(rr => setTimeout(rr, GAP_MS));
}
