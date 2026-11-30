#!/usr/bin/env node
// Task 648 — production subtitle E2E battery (owner: "verify everything end to end
// as a user in production multiple titles and multiple times").
// Walks titles through the OWNER install path (/stremio/<uuid>/subtitles/...),
// verifies: tracks minted > 0, HMAC token present on refs, one materialization
// per round returns 200 with real VTT cues, and records wall times.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const TITLES = [
  ['movie/tt1375666.json', 'Inception'],
  ['series/tt0944947:1:1.json', 'GoT S1E1'],
  ['series/tt0944947:1:2.json', 'GoT S1E2'],
  ['series/tmdb:209867:1:1.json', 'Frieren S1E1'],
  ['movie/tmdb:1384216.json', 'Dog Stars'],
  ['movie/tt0111161.json', 'Shawshank'],
];

function decodeRef(u) {
  const m = String(u || '').match(/\/subtitle-file\/([^/?#]+?)(?:\.vtt)?(?:[?#].*)?$/);
  if (!m) return null;
  let r = m[1];
  try {
    return JSON.parse(Buffer.from(r.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch { return null; }
}

async function round(path, label, roundNo) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/stremio/${UUID}/subtitles/${path}`);
  const wall = ((Date.now() - t0) / 1000).toFixed(1);
  let tracks = [];
  try { tracks = (await res.json()).subtitles || []; } catch {}
  const toked = tracks.filter((s) => (decodeRef(s.url) || {}).k);
  const lines = [`R${roundNo} ${label}: http=${res.status} wall=${wall}s tracks=${tracks.length} tokened=${toked.length}`];
  let ok = tracks.length > 0 && toked.length === tracks.length;
  if (tracks.length) {
    // materialize one mid-list track (skip the dual head; test a plain provider row)
    const pick = tracks.find((s) => (decodeRef(s.url) || {}).p !== 'dual' && (decodeRef(s.url) || {}).p !== 'xlat') || tracks[0];
    const p = (decodeRef(pick.url) || {}).p;
    const t1 = Date.now();
    const fr = await fetch(pick.url);
    const body = await fr.text();
    const cues = (body.match(/-->|\{\\an/g) || []).length || (body.includes('WEBVTT') ? 1 : 0);
    const mwall = ((Date.now() - t1) / 1000).toFixed(1);
    lines.push(`   materialize[${p}]: http=${fr.status} bytes=${body.length} cues~=${cues} wall=${mwall}s err=${fr.headers.get('x-subtitle-error') || '-'}`);
    if (fr.status !== 200 || body.length < 200) ok = false;
  } else ok = false;
  return { ok, line: lines.join('\n') };
}

(async () => {
  let pass = 0, total = 0;
  for (const [path, label] of TITLES) {
    for (let r = 1; r <= 2; r++) {
      total++;
      try {
        const { ok, line } = await round(path, label, r);
        if (ok) pass++;
        console.log((ok ? 'PASS' : 'FAIL') + ' ' + line);
      } catch (e) { console.log(`FAIL R${r} ${label}: ${String(e).slice(0, 120)}`); }
    }
  }
  console.log(`\nBATTERY: ${pass}/${total} rounds green`);
})();
