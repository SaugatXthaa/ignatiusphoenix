// Task 150 — prod evidence batch (single sequential pass, Render-friendly):
//   (1) manifest version
//   (2) Inception /stream pool → QUALITY-ORDER audit (2160p-first invariant)
//   (3) Atlantic isolated (full=1) + magic-byte sniff of raw URLs
//   (4) shipped Atlantic card URLs from (2) → sniff the exact player path
//   (5) MoviesDriveV2 isolated (Inception) — zero-stream diagnosis
//   (6) MoviesDriveV2 isolated (Toy Story 5 tmdb:1084244)
//   (7) Toy Story 5 whole-pool /stream (legitimacy check for brand-new title)
//   (8) WAF-class survivors: verhdlink / videasyto / persianstremio
// Output: scripts/task150_prod_probe.json + console summary.

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const OUT = new URL('./task150_prod_probe.json', import.meta.url).pathname;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function jget(path, timeoutMs = 60000) {
  const r = await fetch(BASE + path, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  try { return { status: r.status, json: JSON.parse(text) }; }
  catch { return { status: r.status, raw: text.slice(0, 400) }; }
}

// Read ONLY the first body chunk of a GET, then cancel (Range-safe sniffing).
async function sniff(url, extraHeaders = {}) {
  const t0 = Date.now();
  try {
    const ac = new AbortController();
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, ...(extraHeaders || {}) },
      redirect: 'follow',
      signal: ac.signal,
    });
    const ct = r.headers.get('content-type') || '';
    const cl = r.headers.get('content-length') || '';
    let magic = '';
    let n = 0;
    if (r.body) {
      const reader = r.body.getReader();
      try {
        const { value } = await reader.read();
        if (value) {
          n = value.length;
          const head = Buffer.from(value.slice(0, 200)).toString('latin1');
          if (head.startsWith('#EXTM3U')) magic = 'M3U8';
          else if (/^\s*(<html|<!doctype|<\?xml)/i.test(head)) magic = 'HTML';
          else if (head.startsWith('ftyp') || head.slice(4, 8) === 'ftyp' || head.slice(4, 8) === 'styp') magic = 'MP4-BOX';
          else if (value[0] === 0x1a && value[1] === 0x45 && value[2] === 0xdf && value[3] === 0xa3) magic = 'EBML(MKV)';
          else if (value[0] === 0x47) magic = 'MPEGTS';
          else if (head.startsWith('{') || head.startsWith('[')) magic = 'JSON';
          else magic = 'other:' + JSON.stringify(head.slice(0, 32));
        }
      } finally {
        try { await reader.cancel(); } catch { /* already closed */ }
      }
    }
    ac.abort();
    return { status: r.status, ct, cl, bytes: n, magic, ms: Date.now() - t0, finalUrl: r.url !== url ? r.url.slice(0, 180) : undefined };
  } catch (e) {
    return { error: (e?.message || String(e)).slice(0, 120), ms: Date.now() - t0 };
  }
}

const QUAL_TOKENS = [['4K', 2160], ['1440p', 1440], ['1080p', 1080], ['720p', 720], ['480p', 480]];
function qualityRankOf(stream) {
  const name = String(stream?.name || '');
  const parts = name.split('·').map(s => s.trim());
  for (const p of parts.slice(1, 5)) {           // skip the "PhoeniX" brand part
    for (const [tok, rank] of QUAL_TOKENS) {
      if (p === tok) return rank;
      if (rank !== 2160 && p === tok) return rank;
    }
  }
  // fallback: first occurrence anywhere in the name
  for (const [tok, rank] of QUAL_TOKENS) if (name.includes(tok)) return rank;
  return 0; // unknown height
}
function sourceOf(stream) {
  const name = String(stream?.name || '');
  const parts = name.split('·').map(s => s.trim());
  return parts[2] || parts[1] || '?';
}

const report = { at: new Date().toISOString(), base: BASE, steps: {} };
const log = (...a) => console.log(...a);

// ── 1. manifest ──────────────────────────────────────────────────────────────
try {
  const m = await jget('/manifest.json', 20000);
  report.steps.manifest = { status: m.status, version: m.json?.version, sources: m.json?.sources ? m.json.sources.length : undefined };
  log(`[1] manifest v=${m.json?.version} sources=${m.json?.sources?.length ?? '?'}`);
} catch (e) { report.steps.manifest = { error: e.message }; log(`[1] manifest FAIL ${e.message}`); }
await sleep(800);

// ── 2. Inception pool → quality-order audit ─────────────────────────────────
let atlanticShipped = [], mdShipped = [];
try {
  const t0 = Date.now();
  const s = await jget('/stream/movie/tt1375666.json', 90000);
  const streams = s.json?.streams || [];
  const ranks = streams.map(qualityRankOf);
  let firstViolation = -1;
  for (let i = 1; i < ranks.length; i++) {
    if (ranks[i] > ranks[i - 1]) { firstViolation = i; break; }
  }
  const byRank = {};
  for (const r of ranks) byRank[r] = (byRank[r] || 0) + 1;
  report.steps.inceptionPool = {
    status: s.status, count: streams.length, ms: Date.now() - t0,
    rankHistogram: byRank, firstViolation,
    violationContext: firstViolation >= 0 ? streams.slice(Math.max(0, firstViolation - 2), firstViolation + 3).map(x => ({ name: x.name, title: (x.title || '').slice(0, 90) })) : null,
    head12: streams.slice(0, 12).map(x => ({ name: x.name, title: (x.title || '').slice(0, 70) })),
  };
  log(`[2] Inception pool: ${streams.length} cards @${((Date.now() - t0) / 1000).toFixed(1)}s | histogram=${JSON.stringify(byRank)} | firstOrderViolation=${firstViolation}`);
  atlanticShipped = streams.filter(x => /atlantic/i.test(x.name || ''));
  mdShipped = streams.filter(x => /moviesdrive/i.test(x.name || ''));
  log(`    shipped: atlantic=${atlanticShipped.length} moviesdrivev2=${mdShipped.length}`);
} catch (e) { report.steps.inceptionPool = { error: e.message }; log(`[2] Inception FAIL ${e.message}`); }
await sleep(1200);

// ── 3. Atlantic isolated + raw-URL sniff ─────────────────────────────────────
let atlRawUrls = [];
try {
  const d = await jget('/debug/source/atlantic?type=movie&id=tt1375666&full=1', 60000);
  const res = d.json?.results || [];
  atlRawUrls = res.map(r => r.url).filter(Boolean);
  report.steps.atlanticDebug = {
    status: d.status, count: d.json?.count, timedOut: d.json?.timedOut, ms: d.json?.durationMs,
    logs: (d.json?.logs || []).slice(0, 25),
    urls: atlRawUrls.map(u => u.slice(0, 160)),
    metas: res.map(r => ({ height: r.meta?.height, serverName: r.meta?.serverName, format: r.format })),
  };
  log(`[3] atlantic debug: count=${d.json?.count} @${((d.json?.durationMs) / 1000).toFixed(1)}s urls=${atlRawUrls.length}`);
  for (const l of (d.json?.logs || []).slice(0, 12)) log(`    | ${l.slice(0, 150)}`);
} catch (e) { report.steps.atlanticDebug = { error: e.message }; log(`[3] atlantic debug FAIL ${e.message}`); }
await sleep(600);

// sniff raw atlantic urls (player would fetch the shipped card, but the raw URL
// tells us what the upstream actually serves right now)
report.steps.atlanticRawSniff = [];
for (const u of atlRawUrls.slice(0, 3)) {
  const sn = await sniff(u);
  report.steps.atlanticRawSniff.push({ url: u.slice(0, 140), ...sn });
  log(`[3s] raw sniff: ${JSON.stringify(sn).slice(0, 200)}`);
  await sleep(400);
}
// sniff the SHIPPED card urls (exact player path)
report.steps.atlanticShippedSniff = [];
for (const card of atlanticShipped.slice(0, 3)) {
  const sn = await sniff(card.url);
  report.steps.atlanticShippedSniff.push({ card: card.name, url: card.url.slice(0, 140), ...sn });
  log(`[3s] shipped sniff: ${JSON.stringify(sn).slice(0, 200)}`);
  await sleep(400);
}

// ── 4+5. MoviesDriveV2 isolated (Inception) ──────────────────────────────────
try {
  const d = await jget('/debug/source/moviesdrivev2?type=movie&id=tt1375666&full=1', 60000);
  report.steps.mdv2Inception = {
    status: d.status, count: d.json?.count, timedOut: d.json?.timedOut, ms: d.json?.durationMs,
    error: d.json?.error, logs: (d.json?.logs || []).slice(0, 30),
    urls: (d.json?.results || []).map(r => ({ url: (r.url || '').slice(0, 150), height: r.meta?.height, bytes: r.meta?.bytes })),
  };
  log(`[4] moviesdrivev2 Inception: count=${d.json?.count} @${((d.json?.durationMs) / 1000).toFixed(1)}s err=${d.json?.error || '-'}`);
  for (const l of (d.json?.logs || []).slice(0, 15)) log(`    | ${l.slice(0, 150)}`);
} catch (e) { report.steps.mdv2Inception = { error: e.message }; log(`[4] mdv2 Inception FAIL ${e.message}`); }
await sleep(1000);

// ── 6. MoviesDriveV2 isolated (Toy Story 5) ──────────────────────────────────
try {
  const d = await jget('/debug/source/moviesdrivev2?type=movie&id=tmdb:1084244&full=1', 60000);
  report.steps.mdv2ToyStory5 = {
    status: d.status, count: d.json?.count, timedOut: d.json?.timedOut, ms: d.json?.durationMs,
    error: d.json?.error, logs: (d.json?.logs || []).slice(0, 30),
    urls: (d.json?.results || []).map(r => ({ url: (r.url || '').slice(0, 150), height: r.meta?.height, bytes: r.meta?.bytes })),
  };
  log(`[6] moviesdrivev2 ToyStory5: count=${d.json?.count} @${((d.json?.durationMs) / 1000).toFixed(1)}s err=${d.json?.error || '-'}`);
  for (const l of (d.json?.logs || []).slice(0, 15)) log(`    | ${l.slice(0, 150)}`);
} catch (e) { report.steps.mdv2ToyStory5 = { error: e.message }; log(`[6] mdv2 ToyStory5 FAIL ${e.message}`); }
await sleep(1000);

// ── 7. Toy Story 5 whole pool ────────────────────────────────────────────────
try {
  const t0 = Date.now();
  const s = await jget('/stream/movie/tmdb:1084244.json', 90000);
  const streams = s.json?.streams || [];
  const perSource = {};
  for (const x of streams) { const src = sourceOf(x); perSource[src] = (perSource[src] || 0) + 1; }
  report.steps.toyStory5Pool = { status: s.status, count: streams.length, ms: Date.now() - t0, perSource, sample: streams.slice(0, 8).map(x => ({ name: x.name, title: (x.title || '').slice(0, 80) })) };
  log(`[7] ToyStory5 pool: ${streams.length} cards @${((Date.now() - t0) / 1000).toFixed(1)}s perSource=${JSON.stringify(perSource)}`);
} catch (e) { report.steps.toyStory5Pool = { error: e.message }; log(`[7] ToyStory5 FAIL ${e.message}`); }
await sleep(1000);

// ── 8. WAF-class survivors ───────────────────────────────────────────────────
report.steps.wafSurvivors = {};
for (const id of ['verhdlink', 'videasyto', 'persianstremio']) {
  try {
    const d = await jget(`/debug/source/${id}?type=movie&id=tt1375666&full=1`, 60000);
    report.steps.wafSurvivors[id] = {
      count: d.json?.count, timedOut: d.json?.timedOut, ms: d.json?.durationMs, error: d.json?.error,
      logs: (d.json?.logs || []).slice(0, 8),
    };
    log(`[8] ${id}: count=${d.json?.count} @${((d.json?.durationMs) / 1000).toFixed(1)}s err=${d.json?.error || '-'}`);
  } catch (e) { report.steps.wafSurvivors[id] = { error: e.message }; log(`[8] ${id} FAIL ${e.message}`); }
  await sleep(900);
}

const fs = await import('node:fs');
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
log(`\nsaved → ${OUT}`);
