// Task 414 — Task-410-style source health sweep: every registered source probed
// through the REAL /debug/source chain (same vantage, same config resolution),
// class-matched probe titles, alternate-class re-probe for every zero, honest
// verdicts from the source's own logs. Results → scripts/task414_source_sweep_results.json
// Usage: node scripts/task414_source_sweep.mjs [BASE=http://127.0.0.1:7333]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const BASE = process.argv[2] || 'http://127.0.0.1:7333';
const CONC = Number(process.env.SWEEP_CONC || 6);
const TIMEOUT_MS = Number(process.env.SWEEP_TIMEOUT || 90000);

const TAGS = JSON.parse(fs.readFileSync('/tmp/source_tags.json', 'utf8'));
// roster from the server itself (the 404 body lists every available id)
const bad = await fetch(`${BASE}/debug/source/zzz-roster-probe`).then(r => r.json()).catch(() => null);
if (!bad?.error) { console.error('roster probe failed'); process.exit(1); }
const roster = bad.error.replace(/^Source '.*' not found\. Available: /, '').trim().split(', ').filter(Boolean);
console.log(`roster: ${roster.length} sources`);

// class-matched probe titles (Task-410 doctrine: probe what the source SERVES)
// movie = Inception · series = Breaking Bad S1E1 · anime = Demon Slayer S1E1
const PROBES = {
  movie:  { type: 'movie',  id: 'tt1375666' },
  series: { type: 'series', id: 'tt0944947:1:1' },
  anime:  { type: 'series', id: 'tmdb:85937:1:1' },
};
function probeFor(id) {
  const tg = TAGS[id] || [];
  if (tg.includes('Anime')) return { tag: 'anime', probeId: PROBES.anime.id, type: PROBES.anime.type };
  if (tg.includes('Series')) return { tag: 'series', probeId: PROBES.series.id, type: PROBES.series.type };
  return { tag: 'movie', probeId: PROBES.movie.id, type: PROBES.movie.type };
}

async function probe(sourceId, { type, probeId }, extra = '') {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`${BASE}/debug/source/${encodeURIComponent(sourceId)}?type=${type}&id=${encodeURIComponent(probeId)}${extra}`, { signal: ctl.signal });
    clearTimeout(timer);
    const b = await r.json().catch(() => null);
    return { http: r.status, body: b, wallMs: Date.now() - t0 };
  } catch (e) {
    clearTimeout(timer);
    return { http: 0, body: null, wallMs: Date.now() - t0, err: String(e?.cause?.code || e?.name || e) };
  }
}

function classify(res) {
  if (!res.body) return { v: 'CRASH', why: res.err || `http ${res.http}` };
  if (res.http === 404) return { v: 'MISSING', why: 'not registered' };
  if (res.http === 429) return { v: 'THROTTLED', why: 'sweep semaphore' };
  if (res.http !== 200) return { v: 'CRASH', why: `http ${res.http}` };
  const count = Number(res.body.count) || 0;
  const logs = res.body.logs || [];
  const joined = logs.join(' | ');
  let why = '';
  if (count > 0) return { v: 'OK', why: `${count} cards` };
  for (const [re, label] of [
    [/403|cloudflare|turnstile|just a moment|captcha/i, 'upstream wall (403/captcha-class)'],
    [/timeout|ETIMEDOUT|ECONNRESET|ENOTFOUND|ECONNREFUSED|fetch failed|DNS/i, 'upstream unreachable'],
    [/503|502|500 upstream|bad gateway/i, 'upstream 5xx'],
    [/no (?:episodes?|markers?|results?|matches?|links?)/i, 'no results parsed'],
    [/not (?:found|available)|no search/i, 'no results parsed'],
  ]) { if (re.test(joined)) { why = label; break; } }
  return { v: 'EMPTY', why: why || (joined ? 'zero cards — see logs' : 'zero cards, silent') };
}

// ── round 1: class-matched probe for every source ──
const rows = [];
const queue = roster.map(id => ({ id, ...probeFor(id) }));
const inflight = new Set();
async function runAll(items) {
  const out = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const item = items[i++];
      const res = await probe(item.id, item, '&wait=2');
      out.push({ ...item, res });
      const c = classify(res);
      process.stdout.write(`  ${item.id.padEnd(16)} [${item.tag}] ${c.v} ${c.why} (${Math.round(res.wallMs / 100) / 10}s)\n`);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  return out;
}
console.log('── round 1: class-matched probes ──');
const r1 = await runAll(queue);

// ── round 2: every non-OK gets the alternate classes before a verdict ──
// PACED: the /debug tier is 90 req/min per client (task252) and full resolves
// share the sweep semaphore (429 'busy') — probe slowly, back off on 429.
const GAP_MS = Number(process.env.SWEEP_GAP || 2500);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function probePaced(sourceId, p) {
  for (let tries = 0; tries < 3; tries++) {
    const res = await probe(sourceId, p);
    if (res.http !== 429) return res;
    await sleep(6000);
  }
  return { http: 429, body: null, wallMs: 0 };
}
console.log('── round 2: alternate-class re-probes for non-OK (paced) ──');
let firstAlt = true;
for (const row of r1) {
  const c = classify(row.res);
  if (c.v === 'OK' || c.v === 'MISSING') { row.verdict = c; continue; }
  const alts = Object.entries(PROBES).filter(([k]) => k !== row.tag);
  let best = c;
  for (const [k, p] of alts) {
    if (!firstAlt) await sleep(GAP_MS);
    firstAlt = false;
    const res = await probePaced(row.id, { type: p.type, probeId: p.id });
    const cc = classify(res);
    process.stdout.write(`  ${row.id.padEnd(16)} alt[${k}] ${cc.v} ${cc.why} (${Math.round(res.wallMs / 100) / 10}s)\n`);
    if (cc.v === 'OK') { best = { ...cc, via: `alt ${k} ${p.id}` }; row.res = res; break; }
    if (cc.v === 'EMPTY' && (best.v === 'CRASH' || best.v === 'THROTTLED')) best = cc;
  }
  row.verdict = best;
}

// ── report ──
const by = {};
for (const row of r1) { by[row.verdict.v] = (by[row.verdict.v] || 0) + 1; }
console.log('── verdict summary ──');
for (const [v, n] of Object.entries(by).sort((a, b) => b[1] - a[1])) console.log(`  ${v}: ${n}`);

const report = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  probes: PROBES,
  probeFor: 'Anime→Demon Slayer S1E1 · Series→Breaking Bad S1E1 · else→Inception',
  summary: by,
  rows: r1.map(r => ({
    source: r.id, class: r.tag,
    probe: `${r.type}:${r.probeId}`,
    verdict: r.verdict.v, why: r.verdict.why, via: r.verdict.via || null,
    wallMs: r.res?.wallMs, http: r.res?.http, probeMs: r.res?.body?.durationMs,
    count: r.res?.body?.count ?? null,
    logs: (r.res?.body?.logs || []).slice(0, 8),
  })),
};
const outPath = path.join(ROOT, 'scripts', 'task414_source_sweep_results.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(`written: ${outPath}`);
