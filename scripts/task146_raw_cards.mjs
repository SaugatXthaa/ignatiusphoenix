#!/usr/bin/env node
// Task 146: raw card inspection — which addon/source produced each card
const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
const id = process.argv[2] || 'tt32820897';
const type = process.argv[3] || 'movie';

const res = await fetch(`${BASE}/stream/${type}/${id}.json`, { headers: { accept: 'application/json' } });
const j = await res.json();
const streams = j.streams || [];
for (const s of streams) {
  const url = s.url || s.externalUrl || '';
  let host = '';
  try { host = new URL(url).hostname; } catch {}
  const name = (s.name || '').replace(/\n/g, ' § ');
  const title1 = (s.title || '').split('\n')[0];
  const srcTag = s.sources || '';
  console.log(JSON.stringify({ name, host, title: title1.slice(0, 60), behavior: s.behaviorHints?.proxyHeaders ? 'hdrs' : undefined, extUrl: s.externalUrl ? 'EXT' : undefined, subs: s.subtitles?.length || 0, url: url.slice(0, 110) }));
}
