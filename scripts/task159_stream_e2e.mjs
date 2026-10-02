#!/usr/bin/env node
// Task 159 — REAL end-to-end /stream verification on PROD (the exact path a
// Stremio client takes: resolver + quality sort + formatter + caching), plus
// top-card playprobes (magic bytes; 403/HTML-block detection).
//
// Rounds: movie (Inception tt1375666), series (Breaking Bad S1E1 tt0903747:1:1),
//         anime (Frieren S1E1 tt22248376:1:1 — exercises the anime-only set).
// Checks per round: HTTP status, card count, per-source breakdown, global
// quality ladder (4K→360p, zero violations contract from Task 154), top-card
// playprobe (status + content-type + magic bytes).
//
// Usage: node scripts/task159_stream_e2e.mjs

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const ROUNDS = [
  { tag: 'movie', id: 'tt1375666', label: 'Inception' },
  { tag: 'series', id: 'tt0903747:1:1', label: 'Breaking Bad S1E1' },
  { tag: 'series', id: 'tt22248376:1:1', label: 'Frieren S1E1 (anime set)' },
];

const Q_RANK = { '4K': 0, '1440p': 1, '1080p': 2, '720p': 3, '480p': 4, '360p': 5 };
function qRank(name) {
  const m = String(name || '').match(/·\s*(4K|1440p|1080p|720p|480p|360p)/);
  return m ? Q_RANK[m[1]] : 9;
}

async function playprobe(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-3000' },
      redirect: 'follow',
      signal: AbortSignal.timeout(25_000),
    });
    const ct = r.headers.get('content-type') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    const head = buf.subarray(0, 64).toString('utf8');
    const ms = Date.now() - t0;
    let verdict;
    if (r.status === 403) verdict = 'HTTP_403';
    else if (r.status >= 400) verdict = 'HTTP_' + r.status;
    else if (head.startsWith('#EXTM3U')) verdict = 'PLAY_OK hls';
    else if (head.startsWith('<') || /text\/html/i.test(ct)) verdict = 'HTML_BLOCK';
    else if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) verdict = 'PLAY_OK matroska';
    else if (buf.length >= 8 && buf.subarray(4, 8).toString('latin1') === 'ftyp') verdict = 'PLAY_OK mp4';
    else if (buf.length >= 189 && buf[0] === 0x47 && buf[188] === 0x47) verdict = 'PLAY_OK mpegts';
    else if (/video|octet-stream|mpegurl|mp2t|matroska|application\/stream/i.test(ct)) verdict = 'PLAY_OK ct-only';
    else verdict = 'UNKNOWN_BODY';
    return { verdict, status: r.status, ct, bytes: buf.length, ms, finalUrl: String(r.url || url).slice(0, 120) };
  } catch (e) {
    const msg = String(e?.message || e);
    return { verdict: /timeout/i.test(msg) ? 'TIMEOUT' : 'FETCH_ERR', error: msg.slice(0, 90), ms: Date.now() - t0 };
  }
}

const results = [];
for (const round of ROUNDS) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/stream/${round.tag}/${encodeURIComponent(round.id)}.json`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(90_000),
    });
    const j = await r.json().catch(() => ({}));
    const ss = Array.isArray(j.streams) ? j.streams : [];
    const dt = ((Date.now() - t0) / 1000).toFixed(1);

    const perSource = {};
    for (const s of ss) {
      const src = s._src || (String(s.name || '').split('·')[2] || '').trim() || '?';
      perSource[src] = (perSource[src] || 0) + 1;
    }
    const ranks = ss.map((s) => qRank(s.name));
    let violations = 0;
    for (let i = 1; i < ranks.length; i++) if (ranks[i] < ranks[i - 1]) violations++;

    console.log(`\n══ ${round.label} — HTTP ${r.status}, ${ss.length} cards in ${dt}s, ${Object.keys(perSource).length} sources, ladder violations=${violations}`);
    console.log('   per-source:', JSON.stringify(perSource));

    let probe = null;
    if (ss.length) {
      probe = await playprobe(ss[0].url);
      // a hard failure on the top card gets one re-roll on the next card
      if (/403|HTML|HTTP_5|TIMEOUT|FETCH_ERR|UNKNOWN/.test(probe.verdict) && ss[1]) {
        const probe2 = await playprobe(ss[1].url);
        probe = { ...probe, rerolled: true, second: probe2.verdict, secondStatus: probe2.status };
        if (/PLAY_OK/.test(probe2.verdict)) probe.verdict = probe.verdict + ' (top only; #2 ' + probe2.verdict + ')';
      }
      console.log(`   top-card playprobe:`, JSON.stringify(probe));
    }
    results.push({ round: round.label, id: round.id, http: r.status, cards: ss.length, seconds: +dt, perSource, ladderViolations: violations, topCard: probe });
  } catch (e) {
    const msg = String(e?.message || e);
    console.log(`\n══ ${round.label} — FAILED: ${msg.slice(0, 120)}`);
    results.push({ round: round.label, id: round.id, error: msg.slice(0, 160) });
  }
}

const fs = await import('fs');
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task159_stream_e2e_results.json', JSON.stringify(results, null, 1));
console.log('\nresults → scripts/task159_stream_e2e_results.json');
