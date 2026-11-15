#!/usr/bin/env node
// Task 570 — FINAL production verification of the removal + move wave.
import { gotScraping } from 'got-scraping';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PROBES = [
  ['animelover', 'series', 'tmdb:127532:2:1'], // Solo Leveling S2E1 (AniList 176496)
  ['allwish', 'series', 'tmdb:127532:2:1'],
  ['imdbplay', 'movie', 'tmdb:27205'],          // Inception (vidbolt/orion)
  ['playimdb', 'movie', 'tmdb:27205'],          // honest 0 (mirrors empty upstream)
  ['vidly', 'movie', 'tmdb:27205'],             // removed → 404
  ['vidy', 'movie', 'tmdb:27205'],
  ['cineby', 'movie', 'tmdb:27205'],
  ['hdfilme', 'movie', 'tmdb:27205'],
];

const jobs = PROBES.map(async ([id, type, tid]) => {
  const url = `${BASE}/debug/source/${id}?type=${type}&id=${encodeURIComponent(tid)}&wait=22000`;
  try {
    const r = await gotScraping({ url, timeout: { request: 65000 }, throwHttpErrors: false });
    const j = JSON.parse(String(r.body || '{}'));
    const results = Array.isArray(j.results) ? j.results : [];
    const count = typeof j.count === 'number' ? j.count : results.length;
    const sample = results.slice(0, 2).map((s) => ({
      ext: s.externalUrl ? 'EXT' : 'DIR',
      t: String((s.meta || {}).title || '').slice(0, 55),
      u: String(s.url || s.externalUrl || '').slice(0, 80),
    }));
    console.log(JSON.stringify({ id, status: r.statusCode, count, notFound: j.error || null, sample }));
  } catch (e) {
    console.log(JSON.stringify({ id, err: String(e.message).slice(0, 90) }));
  }
});
await Promise.all(jobs);
