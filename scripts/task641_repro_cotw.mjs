#!/usr/bin/env node
// Task 641 — real-user reproduction on PRODUCTION (no code changes here).
// The owner's evidence: R1 fewer streams, R2 timeout, R3 only 3-4 sources,
// R4 timeout, R5 same 3-4; HubCloud cards fail at play time with
// "[stream] Failed to open .../dl/..." (Playback error screenshot).
// This script reproduces BOTH, as a user, against production 1.9.460.

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087'; // owner stored-config law
const MOVIE_ID = process.argv[2] || 'tt3866445'; // The Call of the Wild (2020)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ROUNDS = 5;

const streamUrl = (id) => `${BASE}/stremio/${UUID}/stream/movie/${id}.json`;

async function round(n, id) {
  const t0 = Date.now();
  try {
    const r = await fetch(streamUrl(id), { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(100000) });
    const ms = Date.now() - t0;
    if (!r.ok) return { n, status: r.status, ms, count: 0, err: 'http-' + r.status };
    const j = await r.json();
    const streams = j.streams || [];
    const labels = {};
    for (const s of streams) {
      // source label: PhoeniX cards carry name/label; try the common fields
      const nm = s.name || s.title || '';
      const m = String(nm).match(/PhoeniX|PenguPlay|HubCloud|HubDrive|4KHDHub|MoviesDrive|CineCat|Vidlink|Vidfast|Vivarium|Devid|Atlanti|Vespera|Chione|Lyra|Theia|Helios|Moscow|Vidora|Gogo|AnimeGG|Asiantv|Onetouch/i);
      const key = m ? m[0] : (nm.split(/[\n—-]/)[0] || 'other').trim().slice(0, 18);
      labels[key] = (labels[key] || 0) + 1;
    }
    const first = streams[0] || {};
    return { n, status: 200, ms, count: streams.length, labels, firstName: (first.name || first.title || '').slice(0, 60), all: streams };
  } catch (e) {
    return { n, status: 0, ms: Date.now() - t0, count: 0, err: String(e?.message || e).slice(0, 80) };
  }
}

function labelLine(labels) {
  return Object.entries(labels || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ') || '-';
}

// ── the 5 refresh rounds ──
let lastStreams = null;
for (let i = 1; i <= ROUNDS; i++) {
  const r = await round(i, MOVIE_ID);
  lastStreams = r.all || lastStreams;
  console.log(`R${r.n}: status=${r.status} wall=${r.ms}ms count=${r.count} ${r.err || ''}`);
  console.log(`    sources: ${labelLine(r.labels)}`);
  if (r.firstName) console.log(`    first: ${r.firstName}`);
}

// ── find hub-family cards (the screenshot's failing class) ──
const streams = lastStreams || [];
const hubCards = streams.filter((s) => {
  const t = JSON.stringify({ name: s.name, title: s.title, description: s.description }).toLowerCase();
  return /hubcloud|hubdrive|4khdhub/.test(t);
});
console.log(`\nHUB-FAMILY CARDS: ${hubCards.length}`);
const dlCards = streams.filter((s) => /\/dl\//.test(s.url || ''));
console.log(`CARDS POINTING AT /dl/: ${dlCards.length}`);
for (const c of dlCards.slice(0, 3)) {
  console.log(`  card: ${(c.name || c.title || '').replace(/\n/g, ' | ').slice(0, 90)}`);
  console.log(`  url:  ${(c.url || '').slice(0, 140)}`);
}

// ── play-time /dl walk (what libmpv does) ──
for (const c of dlCards.slice(0, 2)) {
  const url = c.url;
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(90000) });
    const ms = Date.now() - t0;
    const loc = r.headers.get('location') || '';
    console.log(`\n/dl WALK: status=${r.status} wall=${ms}ms loc=${(loc || '(none)').slice(0, 110)}`);
    if (r.status >= 300 && r.status < 400 && loc) {
      const t1 = Date.now();
      const r2 = await fetch(loc, { headers: { 'User-Agent': UA, Range: 'bytes=0-1023' }, redirect: 'manual', signal: AbortSignal.timeout(60000) });
      console.log(`  TARGET: status=${r2.status} wall=${Date.now() - t1}ms ct=${r2.headers.get('content-type') || '-'}`);
      try { await r2.body?.cancel(); } catch { }
    } else {
      const body = await r.text().catch(() => '');
      console.log(`  BODY: ${body.slice(0, 120)}`);
    }
  } catch (e) {
    console.log(`\n/dl WALK: THREW after ${Date.now() - t0}ms: ${String(e?.message || e).slice(0, 100)}`);
  }
}
console.log('\nDONE');
