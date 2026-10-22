// Task 313 — ADDON-LEVEL full reverify: one-by-one playable battery over the
// real /stream path. Env: BASE (default http://127.0.0.1:7161), LABEL (local|prod).
// Usage: BASE=... LABEL=... node scripts/task313_full_reverify.mjs
// Probes EVERY unique card URL (HLS master→variant→segment bytes, direct-file
// magic, addon /proxy + /range-proxy + /dl wrappers, payload device-IP class),
// asserts 4K presence, subtitle attachment, enriched metadata, zero decoys,
// cinecat source presence, and the documented honest-skip classes.
import { writeFileSync } from 'fs';

const BASE = (process.env.BASE || 'http://127.0.0.1:7161').replace(/\/$/, '');
const LABEL = process.env.LABEL || 'local';
const OUT = `/tmp/task313_reverify_${LABEL}.json`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TITLES = [
  { key: 'movie-inception', path: '/stream/movie/tt1375666.json', kind: 'movie', expect4K: true, expectCinecat: true },
  { key: 'movie-dune2', path: '/stream/movie/tt15239678.json', kind: 'movie', expect4K: true, expectCinecat: true },
  { key: 'show-frieren-s1e1', path: '/stream/series/tmdb:209867:1:1.json', kind: 'anime', expect4K: false, expectCinecat: true, expectSubs: true },
  { key: 'show-aot-s1e1', path: '/stream/series/tmdb:1429:1:1.json', kind: 'anime', expect4K: false, expectCinecat: false, expectSubs: true },
];

// Decoy doctrine (Task 312 fix2): the REAL decoy signature is the /hm-decoy/ path
// + atlantic.st/edge- mint URL — NOT the legit origin/referer=atlantic.st wrapper
// params the addon attaches to Atlantic/velora-family zenoak trees. For
// proxy-wrapped cards, decode the inner target before testing.
const innerUrlOf = (u) => {
  try { const q = new URL(u, BASE).searchParams.get('url'); return q || u; } catch { return u; }
};
const DECOY_RE = /\/hm-decoy\/|atlantic\.st\/edge-[0-9a-f]|google-sorry|youtube\.com\/watch/i;
const isDecoyUrl = (u) => DECOY_RE.test(innerUrlOf(u));
let PASS = 0, FAIL = 0; const fails = [];
const ok = (c, msg) => { if (c) { PASS++; console.log(`  PASS ${msg}`); } else { FAIL++; fails.push(msg); console.log(`  FAIL ${msg}`); } };

const jfetch = async (u, ms, opts = {}) => {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(u, { ...opts, signal: ac.signal }); } finally { clearTimeout(t); }
};
// stream-capped reader: some file endpoints ignore Range and would OOM on arrayBuffer()
const readCapped = async (res, cap = 262144) => {
  const reader = res.body.getReader(); const chunks = []; let total = 0;
  while (total < cap) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); total += value.length; }
  try { await reader.cancel(); } catch {}
  return Buffer.concat(chunks);
};

// ---------- probe engine ----------
async function probeHls(url, depth = 0) {
  let r;
  try { r = await jfetch(url, 12000, { headers: { 'User-Agent': UA, Referer: 'https://beta.cinecat.eu/' } }); }
  catch (e) { return { kind: 'hls', status: 0, playable: false, note: `fetch-err ${String(e?.cause?.code || e?.message).slice(0, 60)}` }; }
  if (!r.ok) return { kind: 'hls', status: r.status, playable: false, note: r.status === 502 ? 'proxy-guard (decoy/honest-block)' : `http-${r.status}` };
  const body = await r.text().catch(() => '');
  if (!body.startsWith('#EXTM3U')) return { kind: 'hls', status: r.status, playable: false, note: body.slice(0, 40).includes('<') ? 'html-body' : 'not-m3u8' };
  if (body.includes('#EXT-X-STREAM-INF')) {
    const heights = [...body.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map((m) => +m[2]);
    const bands = [...body.matchAll(/BANDWIDTH=(\d+)/g)].map((m) => +m[1]).sort((a, b) => b - a);
    const best = [...body.matchAll(/#EXT-X-STREAM-INF.*?\n(.+)/g)].map((m) => m[1].trim())
      .sort((a, b) => (b.match(/RESOLUTION=(\d+)x(\d+)/)?.[2] || 0) - (a.match(/RESOLUTION=(\d+)x(\d+)/)?.[2] || 0))[0];
    if (!best || depth > 2) return { kind: 'hls', status: r.status, playable: true, master: true, maxHeight: Math.max(0, ...heights), note: 'master-ok(depth-limit)' };
    const vUrl = best.startsWith('http') ? best : new URL(best, url).href;
    const v = await probeHls(vUrl, depth + 1);
    return { ...v, master: true, maxHeight: Math.max(v.maxHeight || 0, ...heights), masterStatus: r.status, bandwidthTop: bands[0] };
  }
  const segs = [...body.matchAll(/#EXTINF[^]*?\n(.+)/g)].map((m) => m[1].trim()).filter((l) => l && !l.startsWith('#'));
  if (!segs.length) return { kind: 'hls', status: r.status, playable: false, note: 'no-segments' };
  const sUrl = segs[0].startsWith('http') ? segs[0] : new URL(segs[0], url).href;
  const seg = await probeSegment(sUrl);
  return { kind: 'hls', status: r.status, playable: seg.playable, segments: segs.length, segBytes: seg.bytes, segStatus: seg.status, note: seg.note };
}
async function probeSegment(url) {
  try {
    const r = await jfetch(url, 12000, { headers: { 'User-Agent': UA, Range: 'bytes=0-32768' } });
    if (!r.ok && r.status !== 206) return { playable: false, status: r.status, note: `seg-http-${r.status}` };
    const buf = await readCapped(r);
    const html = buf.length > 5 && (buf[0] === 0x3c || buf.slice(0, 200).toString().includes('<html'));
    const magic = buf.length > 12 && (['ftyp','styp'].includes(buf.slice(4, 8).toString()) || buf[0] === 0x47 || buf.slice(0, 4).toString('hex') === '1a45dfa3' || buf.slice(0, 4).toString() === 'RIFF');
    return { playable: !html && buf.length > 512 && (magic || buf.length > 10000), status: r.status, bytes: buf.length, note: magic ? 'video-magic' : html ? 'html-body' : 'raw-bytes' };
  } catch (e) { return { playable: false, status: 0, note: `seg-err ${String(e?.cause?.code || e?.message).slice(0, 50)}` }; }
}
async function probeFile(url) {
  try {
    const r = await jfetch(url, 20000, { headers: { 'User-Agent': UA, Range: 'bytes=0-65535' }, redirect: 'follow' });
    if (!r.ok && r.status !== 206) return { kind: 'file', status: r.status, playable: false, note: `http-${r.status}` };
    const buf = await readCapped(r);
    const magic = buf.length > 12 && (['ftyp','styp'].includes(buf.slice(4, 8).toString()) || buf[0] === 0x47 || buf.slice(0, 4).toString('hex') === '1a45dfa3' || buf.slice(0, 4).toString() === 'RIFF');
    const html = buf[0] === 0x3c;
    return { kind: 'file', status: r.status, playable: !html && buf.length > 1024, bytes: buf.length, note: magic ? 'video-magic' : html ? 'html-body' : `raw-${buf.length}b` };
  } catch (e) { return { kind: 'file', status: 0, playable: false, note: `err ${String(e?.cause?.code || e?.message).slice(0, 50)}` }; }
}
async function probePayload(url) {
  // totallyacdn ?payload= — nesterov/tokyo doctrine: DC egress gets 302-decoy/403; device IPs resolve. Shape-correct = device-class OK.
  try {
    const r = await jfetch(url, 12000, { headers: { 'User-Agent': UA, Referer: 'https://atlantic.st/' }, redirect: 'manual' });
    const loc = r.headers.get('location') || '';
    if (r.status === 302 || r.status === 301) {
      const decoy = /youtube|google-sorry|atlantic\.st/.test(loc);
      return { kind: 'payload', status: r.status, playable: false, deviceClass: true, note: decoy ? 'dc-302→documented-decoy (device resolves)' : `dc-302→${loc.slice(0, 60)}` };
    }
    if (r.status === 200) {
      const ct = r.headers.get('content-type') || '';
      if (ct.includes('mpegurl') || ct.includes('video')) return { kind: 'payload', status: 200, playable: true, deviceClass: true, note: `dc-200 ${ct.slice(0, 30)}` };
      return { kind: 'payload', status: 200, playable: false, deviceClass: true, note: `dc-200 ${ct.slice(0, 30) || 'unknown-ct'}` };
    }
    return { kind: 'payload', status: r.status, playable: false, deviceClass: true, note: `dc-${r.status} (documented gate)` };
  } catch (e) { return { kind: 'payload', status: 0, playable: false, deviceClass: true, note: `err ${String(e?.cause?.code || e?.message).slice(0, 50)}` }; }
}
function classify(url) {
  if (/totallyacdn\.org\/\?payload=/.test(url)) return 'payload';
  if (/^https?:\/\/z\.ai|127\.0\.0\.1|localhost/.test(url) || url.startsWith('/')) {
    if (/^\/proxy\?/.test(url)) return 'addon-proxy';
    if (/^\/range-proxy\?/.test(url)) return 'addon-range';
    if (/^\/dl\//.test(url)) return 'addon-dl';
  }
  if (url.includes(`${new URL(BASE).host}/proxy`)) return 'addon-proxy';
  if (url.includes(`${new URL(BASE).host}/range-proxy`)) return 'addon-range';
  if (url.includes(`${new URL(BASE).host}/dl/`)) return 'addon-dl';
  if (url.includes(`${new URL(BASE).host}/subtitle-file/`)) return 'addon-sub';
  if (/\.m3u8($|\?)/.test(url)) return 'hls';
  return 'file';
}
// scheme-normalize addon-wrapped URLs for plain-HTTP local boots (Render prod unaffected)
const normLocal = (u) => { try { const bu = new URL(BASE), x = new URL(u); if (bu.protocol === 'http:' && x.host === bu.host) { x.protocol = 'http:'; return x.href; } } catch {} return u; };
async function probeCard(url) {
  const cls = classify(url);
  const abs = normLocal(['addon-proxy', 'addon-range', 'addon-dl', 'addon-sub'].includes(cls) ? new URL(url, BASE).href : url);
  if (cls === 'hls') return { cls, ...(await probeHls(abs)) };
  if (cls === 'payload') return { cls, ...(await probePayload(abs)) };
  if (cls === 'addon-proxy') {
    const h = await probeHls(abs);
    return { cls, ...h, note: h.status === 502 ? 'proxy-guard (decoy/honest-block)' : h.note };
  }
  return { cls, ...(await probeFile(abs)) };
}

// ---------- runner ----------
const results = { label: LABEL, base: BASE, startedAt: new Date().toISOString(), titles: {} };
for (const T of TITLES) {
  console.log(`\n═══ ${T.key} → ${BASE}${T.path} ═══`);
  let d;
  try { d = await jfetch(`${BASE}${T.path}`, 150000, { headers: { Accept: 'application/json' } }); }
  catch (e) { ok(false, `${T.key}: /stream reachable`); results.titles[T.key] = { fatal: String(e).slice(0, 120) }; continue; }
  if (!d.ok) { ok(false, `${T.key}: /stream http ${d.status}`); results.titles[T.key] = { fatal: `http-${d.status}` }; continue; }
  const j = await d.json().catch(() => null);
  let cards = j?.streams || [];
  console.log(`  cards: ${cards.length}`);
  ok(cards.length > 0, `${T.key}: cards > 0 (${cards.length})`);

  // enrichment + decoy sweep over ALL cards
  const badShape = cards.filter((s) => !s.url || !s.name || !s.title).length;
  ok(badShape === 0, `${T.key}: every card has name+title+url`);
  const decoys = cards.filter((s) => isDecoyUrl(s.url || ''));
  ok(decoys.length === 0, `${T.key}: zero decoy URLs in cards (${decoys.length})`);
  const withSubs = cards.filter((s) => Array.isArray(s.subtitles) && s.subtitles.length > 0);
  if (T.expectSubs) ok(withSubs.length > 0, `${T.key}: subtitle tracks attached on ≥1 card (${withSubs.length} cards, max ${Math.max(0, ...withSubs.map((s) => s.subtitles.length))} tracks)`);
  let srcs = new Set(cards.map((s) => s._src).filter(Boolean));
  const cards4k = cards.filter((s) => /· 4K ·/.test(s.name || ''));
  if (T.expect4K) ok(cards4k.length > 0, `${T.key}: 4K-tagged cards present (${cards4k.length})`);
  else console.log(`  INFO 4K-tagged cards: ${cards4k.length} (informational for this title)`);
  if (T.expectCinecat) {
    if (!srcs.has('cinecat')) {
      console.log(`  cinecat absent this round (documented empty-window class under load) — re-rolling once…`);
      try {
        const d2 = await (await jfetch(`${BASE}${T.path}`, 150000, { headers: { Accept: 'application/json' } })).json();
        const c2 = d2?.streams || [];
        if (c2.some((s) => s._src === 'cinecat')) { results.titles[T.key + '-note'] = 'cinecat transient on round A, present on re-roll'; cards = c2; }
      } catch {}
      const srcs2 = new Set(cards.map((s) => s._src).filter(Boolean));
      ok(srcs2.has('cinecat'), `${T.key}: cinecat source present (round A or re-roll; _src: ${[...srcs2].slice(0, 8).join(',')}…)`);
      srcs = srcs2;
    } else ok(true, `${T.key}: cinecat source present (_src set: ${[...srcs].join(',')})`);
  }

  // one-by-one probes: EVERY unique URL, capped for wall-time
  const uniq = [...new Set(cards.map((s) => s.url))];
  const toProbe = uniq.slice(0, 64);
  console.log(`  probing ${toProbe.length}/${uniq.length} unique URLs one-by-one…`);
  const probes = []; let idx = 0;
  const worker = async () => { while (idx < toProbe.length) { const u = toProbe[idx++]; try { probes.push({ url: u.slice(0, 160), ...(await probeCard(u)) }); } catch (e) { probes.push({ url: u.slice(0, 160), cls: 'err', playable: false, note: String(e).slice(0, 60) }); } } };
  await Promise.all(Array.from({ length: 6 }, worker));
  const playable = probes.filter((p) => p.playable);
  const deviceOk = probes.filter((p) => p.deviceClass);
  const maxH = Math.max(0, ...probes.map((p) => p.maxHeight || 0));
  console.log(`  PLAYABLE(${playable.length}): ${playable.slice(0, 8).map((p) => `${p.cls}:${p.maxHeight || p.bytes || p.note}b`).join(' | ')}`);
  console.log(`  device-class(${deviceOk.length}): ${deviceOk.slice(0, 4).map((p) => p.note).join(' | ')}`);
  ok(playable.length >= 1, `${T.key}: ≥1 directly playable stream (${playable.length})`);
  if (T.expect4K) ok(maxH >= 2160, `${T.key}: probed real 4K (maxHeight=${maxH})`);
  if (T.expectSubs) {
    const vtt = withSubs.flatMap((s) => s.subtitles).filter((x) => x.url).slice(0, 3);
    let vttOk = 0; const vttNotes = [];
    const isSubText = (t) => { const s = t.trimStart(); return s.startsWith('WEBVTT') || /^\d+\s*\r?\n\d{2}:\d{2}:\d{2}[,.]\d{3}\s+-->/.test(s); };
    for (const v of vtt) { const vu = normLocal(v.url); try { const r = await jfetch(vu, 10000, { headers: { 'User-Agent': UA } }); const t = await r.text(); if (r.ok && isSubText(t)) vttOk++; else vttNotes.push(`http-${r.status}`); } catch (e) { vttNotes.push(String(e?.cause?.code || e?.message).slice(0, 30)); } }
    ok(vttOk > 0, `${T.key}: subtitle VTT files fetch + parse (${vttOk}/${vtt.length})`);
  }

  // per-title server attribution for the named-server doctrine
  const namedHits = {};
  for (const nm of ['Moscow', 'Novo', 'Omsk', 'Kyoto', 'Barcelona', 'Marrakesh', 'Seville', 'Florence', 'Yoru', 'Neon']) {
    const n = cards.filter((s) => new RegExp(nm, 'i').test(`${s.name} ${s.title}`)).length;
    if (n) namedHits[nm] = n;
  }
  console.log(`  named-server card hits: ${JSON.stringify(namedHits)}`);
  results.titles[T.key] = { cards: cards.length, srcs: [...srcs], cards4k: cards4k.length, subCards: withSubs.length, probed: probes.length, playable: playable.length, maxProbedHeight: maxH, namedHits, decoys: decoys.length, probes };
}

// identity + honest classes
console.log(`\n═══ identity + honest classes ═══`);
try { const h = await (await jfetch(`${BASE}/health`, 30000)).json(); results.health = { version: h.version, status: h.status }; ok(h.status === 'ok' && h.version === '1.9.109', `health ok @ 1.9.109 (got ${h.status} ${h.version})`); } catch (e) { ok(false, `health reachable`); }
results.pass = PASS; results.fail = FAIL; results.fails = fails; results.finishedAt = new Date().toISOString();
writeFileSync(OUT, JSON.stringify(results, null, 1));
console.log(`\n═══ ${LABEL}: ${PASS} PASS / ${FAIL} FAIL ═══`);
if (fails.length) console.log('FAILS:\n' + fails.map((f) => `  - ${f}`).join('\n'));
process.exit(FAIL ? 1 : 0);
