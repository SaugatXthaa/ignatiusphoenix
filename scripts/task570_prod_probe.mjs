#!/usr/bin/env node
// Task 570 — production debug-probe of the 8 lanes in the owner's directive:
// removal candidates (vidy, vidly, cineby, hdfilme) + move targets
// (animelover, allwish) + imdb lanes (playimdb, imdbplay).
import { gotScraping } from 'got-scraping';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
// movie = Inception (27205, the Task-569 roster id); anime series = Solo
// Leveling S2E1 (tmdb:127532:2:1 — delivery-proven monitor probe) and
// Frieren S2E1 (tmdb:209867:2:1).
const PROBES = [
  ['vidy', 'movie', 'tmdb:27205'],
  ['vidly', 'movie', 'tmdb:27205'],
  ['cineby', 'movie', 'tmdb:27205'],
  ['hdfilme', 'movie', 'tmdb:27205'],
  ['animelover', 'series', 'tmdb:127532:2:1'],
  ['allwish', 'series', 'tmdb:127532:2:1'],
  ['playimdb', 'movie', 'tmdb:27205'],
  ['imdbplay', 'movie', 'tmdb:27205'],
];

const jobs = PROBES.map(async ([id, type, tid]) => {
  const url = `${BASE}/debug/source/${id}?type=${type}&id=${encodeURIComponent(tid)}&wait=25000`;
  const t0 = Date.now();
  let out;
  try {
    const r = await gotScraping({ url, timeout: { request: 60000 }, throwHttpErrors: false });
    const j = JSON.parse(String(r.body || '{}'));
    const streams = Array.isArray(j.results) ? j.results : [];
    const realCount = typeof j.count === 'number' ? j.count : streams.length;
    const sample = streams.slice(0, 2).map((s) => ({
      q: s.quality || s.name, title: String(s.title || s.description || '').slice(0, 60),
    }));
    out = { id, count: realCount, ms: Date.now() - t0, error: j.error || null, sample };
  } catch (e) {
    out = { id, count: -1, ms: Date.now() - t0, error: String(e.message).slice(0, 100) };
  }
  console.log(JSON.stringify(out));
  return out;
});
await Promise.all(jobs);
