// Task 224 — single-case deep probe with full log capture.
const CASE = process.argv[2] || 'tmdb:209867:1:1';
const BASE = process.env.BASE || 'http://127.0.0.1:7100';
const r = await fetch(`${BASE}/debug/source/gogoanime?type=series&id=${encodeURIComponent(CASE)}`, { signal: AbortSignal.timeout(120000) });
const j = await r.json();
console.log('count:', Array.isArray(j.results) ? j.results.length : j.count);
for (const l of j.logs || j.capturedLogs || []) console.log('  ' + l.slice(0, 200));
