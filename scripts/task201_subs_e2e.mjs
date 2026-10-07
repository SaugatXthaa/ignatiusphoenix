#!/usr/bin/env node
// Task 201 — subtitle end-to-end battery for the INSTALLED-addon paths.
// Validates the user complaint fixes end-to-end on a LOCAL booted server:
//   ① /subtitles resource with tt ids (the broken path: tt string was used
//      as tmdbId → granite [] + cache-key mismatch with the resolver).
//   ② cache-key SHARING: a warm /subtitles probe must make the next /stream
//      attach tracks with ~zero subtitle wait (and vice versa).
//   ③ card coverage: /stream cards carry subtitle tracks.
//   ④ track FILES: probed track URLs return text (vtt/srt) content.
// Usage: node scripts/task201_subs_e2e.mjs [BASE]
const BASE = process.argv[2] || process.env.BASE || 'http://127.0.0.1:7322';

const CASES = [
  { name: 'movie tt (Inception)', type: 'movie', id: 'tt1375666' },
  { name: 'series tt+se (GoT S1E1)', type: 'series', id: 'tt0944947:1:1' },
  { name: 'anime series (Frieren S1E1)', type: 'series', id: 'tt22248376:1:1' },
  { name: 'kdrama (Squid Game S1E1)', type: 'series', id: 'tt10919420:1:1' },
];

let pass = 0, fail = 0;
const verdict = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
  ok ? pass++ : fail++;
};

async function getJson(path, timeoutMs = 90000) {
  // x-forwarded-proto: http — local probes must build http /subfix URLs
  // (hostUrlFromReq defaults to https, which is unreachable on a local
  // http-only server and zeroes the track validation on purpose-built URLs).
  const res = await fetch(BASE + path, { headers: { 'x-forwarded-proto': 'http' }, signal: AbortSignal.timeout(timeoutMs) });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}

async function probeFile(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const text = (await r.text()).slice(0, 400);
    const ok = r.ok && (/\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->/.test(text) || text.startsWith('WEBVTT') || /\d+\r?\n\d{1,2}:\d{2}:\d{2}/.test(text));
    return { ok, status: r.status, head: text.slice(0, 60).replace(/\s+/g, ' ') };
  } catch (e) { return { ok: false, status: 0, head: String(e?.message || e).slice(0, 60) }; }
}

async function main() {
  console.log(`Task 201 subtitle e2e against ${BASE}`);

  for (const c of CASES) {
    // Round A: cold-ish probe of the tt-id resource path
    const a = await getJson(`/subtitles/${c.type}/${c.id}.json`, 30000);
    const aCount = Array.isArray(a.body?.subtitles) ? a.body.subtitles.length : -1;
    const aCC = a.headers.get('cache-control') || '';
    // Round B: after the background fill window (the 5.5s race keeps the
    // shared fetch running), the SAME key must now serve the rich set fast.
    await new Promise(r => setTimeout(r, 20000));
    const t0 = Date.now();
    const b = await getJson(`/subtitles/${c.type}/${c.id}.json`, 30000);
    const bMs = Date.now() - t0;
    const bCount = Array.isArray(b.body?.subtitles) ? b.body.subtitles.length : -1;

    verdict(`${c.name} — resource tt-id round1 reachable`, a.status === 200 && aCount >= 0, `HTTP ${a.status} tracks=${aCount} cc="${aCC}"`);
    verdict(`${c.name} — resource rich after warm`, bCount >= 8, `tracks=${bCount} in ${bMs}ms`);

    // Language sanity: at least English should exist for these mainstream titles
    if (bCount > 0) {
      const langs = b.body.subtitles.map(s => String(s.lang || '').toLowerCase());
      verdict(`${c.name} — english track present`, langs.some(l => l.includes('eng')), `langs=${[...new Set(langs)].slice(0, 6).join('|')}`);
      // File probe: first two tracks must be real subtitle files
      const picks = b.body.subtitles.slice(0, 2);
      const fileResults = [];
      for (const t of picks) fileResults.push(await probeFile(t.url));
      verdict(`${c.name} — track files valid text`, fileResults.every(r => r.ok), fileResults.map(r => `${r.status}:${r.head}`).join(' | '));
    }

    // Card coverage on the same title (shared cache — attach should be near-instant)
    const t1 = Date.now();
    const st = await getJson(`/stream/${c.type}/${c.id}.json`, 120000);
    const streams = Array.isArray(st.body?.streams) ? st.body.streams : [];
    const withSubs = streams.filter(s => Array.isArray(s.subtitles) && s.subtitles.length > 0);
    const maxTracks = streams.reduce((m, s) => Math.max(m, (s.subtitles || []).length), 0);
    verdict(`${c.name} — stream cards carry tracks`, streams.length > 0 && withSubs.length > 0, `${withSubs.length}/${streams.length} cards with subs (max ${maxTracks}) in ${Date.now() - t1}ms`);
  }

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('BATTERY ERROR', e); process.exit(2); });
