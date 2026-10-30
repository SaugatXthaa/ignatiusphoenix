// Task 318g — fem gateway differential (real vs garbage token) + aether.ist bundle analysis
import { writeFileSync } from 'node:fs';
const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const out = { at: new Date().toISOString() };

async function p(url, tag) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
    const txt = await r.text();
    let j = null; try { j = JSON.parse(txt); } catch {}
    const rec = { status: r.status, body: j ? { sources: j.sources?.length, subtitles: j.subtitles?.length, error: j.error, other: Object.keys(j).filter(k => !['sources', 'subtitles'].includes(k)) } : txt.slice(0, 140) };
    if (j?.sources?.length) rec.firstSource = { ...j.sources[0], url: String(j.sources[0].url || '').slice(0, 120) };
    return rec;
  } catch (e) { return { error: e.message }; }
}

out.realToken = await p(`https://fembox.aether.cx/movie/27205?ui=${JWT}`, 'real');
console.log('real:', JSON.stringify(out.realToken));
out.garbageToken = await p('https://fembox.aether.cx/movie/27205?ui=garbage-token-abc123', 'garbage');
console.log('garbage:', JSON.stringify(out.garbageToken));
out.noToken = await p('https://fembox.aether.cx/movie/27205?ui=', 'empty');
console.log('empty:', JSON.stringify(out.noToken));
out.tvSquid = await p(`https://fembox.aether.cx/tv/93405-1-1?ui=${JWT}`, 'squid');
console.log('tvSquid:', JSON.stringify(out.tvSquid));
out.tvArcane = await p(`https://fembox.aether.cx/tv/94605?ui=${JWT}`, 'arcane-noep');
console.log('tvArcane:', JSON.stringify(out.tvArcane));

// aether.ist JS bundle — find fem calls
try {
  const r = await fetch('https://aether.ist/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  const html = await r.text();
  const chunks = [...new Set((html.match(/\/_next\/static\/[a-z0-9/_.-]+\.js/g) || []))].slice(0, 10);
  out.chunks = chunks.length;
  const hits = [];
  for (const c of chunks.slice(0, 8)) {
    try {
      const jr = await fetch('https://aether.ist' + c, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      const js = await jr.text();
      const m = js.match(/fembox[a-z0-9.-]*\/[a-z0-9/${}._?=&-]*/gi);
      if (m) hits.push(...m.slice(0, 10));
      const m2 = js.match(/[`'"](?:\/(?:movie|tv)\/[a-z0-9/${}._?=&-]{0,60})[`'"]/gi);
      if (m2) hits.push(...m2.slice(0, 10));
    } catch { /* chunk fetch fail */ }
  }
  out.bundleFemCalls = [...new Set(hits)].slice(0, 20);
  console.log('bundle calls:', JSON.stringify(out.bundleFemCalls, null, 1));
} catch (e) { out.bundleErr = e.message; }

writeFileSync('/tmp/task318g_fem_diff.json', JSON.stringify(out, null, 2));
console.log('DONE');
