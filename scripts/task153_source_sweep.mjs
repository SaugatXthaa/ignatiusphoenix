#!/usr/bin/env node
// Task 153: all-source PLAYBACK-ERROR sweep — "fix all the errors for all the
// sources streams" (user ask, 2026-10-01).
//
// For every live source: resolve fresh cards on prod (debug/source = real
// ship-time path, cache bypassed) for Inception (movie) and/or Frieren S1E1
// (series/anime), then byte-sniff up to 3 card URLs the way a player's first
// fetch would:
//   #EXTM3U → hls | FTYP/styp/moov@4 or 0x47-sync → media | '<'/'{' → POISON
// Skips known non-playback URL shapes (one-time links, download pages) —
// those are not proxy streams (Task 152: googleusercontent one-time class).
//
// Output: scripts/task153_sweep_results.json + console verdict lines.
// Usage: node scripts/task153_source_sweep.mjs [baseUrl]
//   baseUrl default: https://ignatiusphoenix-5zrn.onrender.com (prod vantage)

const BASE = (process.argv[2] || process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com').replace(/\/+$/, '');

const PROBES = [
  { label: 'movie', qs: 'type=movie&id=tt1375666' },      // Inception
  { label: 'series', qs: 'type=series&id=tt2560140:1:1' }, // Frieren S1E1 (AoT format — no bare-tt footgun)
];

// URL shapes that are NOT proxy streams — probing them produces false POISON.
const SKIP_URL_RE = /googleusercontent|drive\.google\.com\/file|youtube\.com|youtu\.be|\.onrender\.com\/(upload|range-proxy)|gofile\.io\/(?!downloadapi)|pixeldrain\.com\/u\/(?!api)/i;

const sniff = (buf) => {
  const b = buf.subarray(0, 4096);
  const s = b.toString('latin1');
  if (s.startsWith('#EXTM3U')) return 'hls';
  if (b.length > 8 && (s.slice(4, 8) === 'ftyp' || s.slice(4, 8) === 'styp' || s.slice(4, 8) === 'moov')) return 'fmp4';
  if (b[0] === 0x47 && b[188] === 0x47) return 'ts';
  if (/^\s*<(!doctype|html|\?xml)/i.test(s)) return 'html';
  if (/^\s*[{\[]/.test(s)) return 'json';
  if (/^flv/i.test(s)) return 'flv';
  if (/^\xff\xfb|^\xff\xf3|^ID3/.test(s)) return 'mp3';
  if (/^RIFF/.test(s) && s.slice(8, 12) === 'WEBP') return 'webp-decoy';
  return `other:${s.slice(0, 16).replace(/[^\x20-\x7e]/g, '.').trim()}`;
};

async function fetchCardHead(url, extraHeaders = {}) {
  // Range 0-65535: playlists ignore it (small anyway); direct files cap the pull.
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 25000);
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Accept': '*/*', Range: 'bytes=0-65535', ...extraHeaders },
      redirect: 'follow',
      signal: ac.signal,
    });
    const reader = r.body?.getReader();
    let buf = Buffer.alloc(0);
    if (reader) {
      const { value } = await reader.read();
      if (value) buf = Buffer.from(value);
      try { await reader.cancel(); } catch {}
    }
    return { status: r.status, ct: r.headers.get('content-type') || '', verdict: sniff(buf) };
  } catch (e) {
    return { status: 0, ct: '', verdict: `error:${(e?.message || e).slice(0, 40)}` };
  } finally { clearTimeout(t); }
}

const results = [];
const t0 = Date.now();

async function main() {
  const srcs = (await (await fetch(`${BASE}/sources.json`)).json()).map(s => s.id || s);
  console.error(`sweep ${srcs.length} sources on ${BASE}`);
  for (const id of srcs) {
    const entry = { id, probes: {}, cards: [], verdict: 'ZERO' };
    for (const p of PROBES) {
      try {
        const r = await (await fetch(`${BASE}/debug/source/${id}?${p.qs}&full=1`)).json();
        const cards = (r.results || []).map(x => ({
          url: x.url || '',
          requestHeaders: x.requestHeaders || null,
          title: (x.meta?.title || '').slice(0, 60),
        }));
        entry.probes[p.label] = { count: r.count ?? (r.results || []).length, ms: r.durationMs, err: r.error };
        entry.cards.push(...cards.slice(0, 3));
        if (r.timedOut) entry.probes[p.label].timeout = true;
      } catch (e) {
        entry.probes[p.label] = { err: String(e?.message || e).slice(0, 60) };
      }
    }
    const totalCount = Object.values(entry.probes).reduce((a, p) => a + (p.count || 0), 0);
    // byte-sniff up to 3 cards across both probes (distinct URLs only)
    const seen = new Set();
    for (const c of entry.cards) {
      if (entry.cardChecks >= 3) break;
      if (!c.url || seen.has(c.url)) continue;
      seen.add(c.url);
      if (SKIP_URL_RE.test(c.url)) { entry.cardChecks = (entry.cardChecks || 0) + 1; continue; }
      const h = await fetchCardHead(c.url, c.requestHeaders || {});
      entry.cardChecks = (entry.cardChecks || 0) + 1;
      entry.checked = entry.checked || [];
      entry.checked.push({ url: c.url.slice(0, 110), status: h.status, ct: h.ct.slice(0, 40), verdict: h.verdict });
      if (h.verdict === 'html' || h.verdict === 'json' || h.verdict.startsWith('error:') || (h.status >= 400 && h.status !== 429)) {
        entry.poison = entry.poison || [];
        entry.poison.push({ url: c.url.slice(0, 110), status: h.status, ct: h.ct.slice(0, 40), verdict: h.verdict });
      }
    }
    entry.verdict =
      (entry.poison && entry.poison.length) ? 'POISON'
        : totalCount === 0 ? 'ZERO'
          : 'OK';
    results.push(entry);
    const extra = entry.poison ? ` POISON=${JSON.stringify(entry.poison[0])}` : ` checked=${entry.cardChecks || 0}`;
    console.log(`[${entry.verdict}] ${id}${extra}`);
    await new Promise(r => setTimeout(r, 400)); // gentle on the 0.1-CPU tier
  }
  const fs = await import('fs');
  const out = { base: BASE, startedAt: new Date(t0).toISOString(), durationMs: Date.now() - t0, results };
  fs.writeFileSync(new URL('./task153_sweep_results.json', import.meta.url), JSON.stringify(out, null, 2));
  const by = {};
  for (const r of results) by[r.verdict] = (by[r.verdict] || 0) + 1;
  console.error(`\nDONE ${results.length} sources in ${Math.round((Date.now() - t0) / 1000)}s → ${JSON.stringify(by)}`);
  console.error(`POISON: ${results.filter(r => r.verdict === 'POISON').map(r => r.id).join(', ') || 'none'}`);
  console.error(`ZERO:   ${results.filter(r => r.verdict === 'ZERO').map(r => r.id).join(', ')}`);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
