// Task 613: AI translation completion proof on PRODUCTION — refetch the
// Make/Learn entries after the async jobs finish (the first fetch mints the
// job + returns the honest pending cue). Verifies the user's REAL keys:
// tr_provider=gemini + tr_multi providers openrouter (subtitlecat keyless).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
import { readFileSync } from 'node:fs';
const creds = JSON.parse(readFileSync('/home/z/my-project/.secrets/task613_account.json', 'utf8'));
const inst = `${BASE}/stremio/${creds.uuid}/${encodeURIComponent(creds.encryptedPassword)}`;
function decodeRef(u) {
  try {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/.exec(String(u || ''));
    if (!m) return null;
    return JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
  } catch { return null; }
}
const res = await fetch(`${inst}/subtitles/series/tmdb:1384216.json`, { signal: AbortSignal.timeout(40000) });
const j = await res.json().catch(() => ({ subtitles: [] }));
const subs = j.subtitles || [];
const makes = subs.filter(s => /^make /i.test(s.label || ''));
const learns = subs.filter(s => /^learn /i.test(s.label || ''));
console.log(`picker: ${subs.length} tracks, makes=${makes.length} learns=${learns.length}`);
const byProv = (arr) => {
  const m = new Map();
  for (const s of arr) { const r = decodeRef(s.url); if (r?.p === 'xlat' && r.pr && !m.has(r.pr)) m.set(r.pr, s); }
  return m;
};
const mkByProv = byProv(makes);
const lnByProv = byProv(learns);
console.log('make providers:', [...mkByProv.keys()].join(','));
console.log('learn providers:', [...lnByProv.keys()].join(','));
// mint the jobs first (parallel)
for (const s of [...mkByProv.values(), ...lnByProv.values()]) {
  try { await fetch(s.url, { signal: AbortSignal.timeout(20000) }); } catch { /* mint best-effort */ }
}
console.log('jobs minted — waiting 25s for the AI legs to finish…');
await new Promise(r => setTimeout(r, 25000));
async function refetch(label, s) {
  try {
    const r = await fetch(s.url, { signal: AbortSignal.timeout(30000) });
    const txt = await r.text();
    const cues = (txt.match(/-->/g) || []).length;
    const pending = /translation in progress/i.test(txt);
    const sample = txt.split('\n').filter(l => l && !l.startsWith('WEBVTT') && !/-->/ .test(l) && !/^\d+$/.test(l.trim())).slice(0, 3).join(' | ').slice(0, 120);
    console.log(`${label.padEnd(44)} HTTP ${r.status} bytes=${String(txt.length).padStart(7)} cues=${String(cues).padStart(4)} pending=${pending} sample="${sample}"`);
    return r.status === 200 && cues > 0 && !pending;
  } catch (e) { console.log(`${label.padEnd(44)} ERROR ${e.message}`); return false; }
}
let okCount = 0, tot = 0;
for (const [prov, s] of mkByProv) { tot++; if (await refetch(`MAKE [${prov}] ` + s.label.slice(12, 40), s)) okCount++; }
for (const [prov, s] of lnByProv) { tot++; if (await refetch(`LEARN [${prov}] ` + s.label.slice(13, 41), s)) okCount++; }
console.log(`\nAI-leg completion: ${okCount}/${tot} entries carried real translated cues on refetch`);
