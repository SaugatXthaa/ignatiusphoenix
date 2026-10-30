#!/usr/bin/env node
// Task 399 — LIVE STREAM-ROUND MEASUREMENT on production 1.9.194
// (user: "start on the live stream-round measurement measuring the Obsession
// 3-source convergence + Spider-Man 45s behavior over live /stream rounds").
// Method: a throwaway probe account with a fail-open all-sources config at
// max_timeout=45 (the user's shape), then timed /stream rounds per title:
//   R1 cold (fresh account + fresh titles) → R2 → R3 → R4 warm ladder — the
// source-count climb IS the tail-convergence curve. Spider-Man rounds also
// report wall-time vs the configured 45s budget.

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe399!live';
const TITLES = [
  { label: 'Obsession 2026', id: 'tt37287335', type: 'movie' },
  { label: 'Spider-Man (2002)', id: 'tt0145487', type: 'movie' },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jfetch(url, opts, timeoutMs = 180000) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, body: {}, ms: Date.now() - t0, err: String(e?.message || e).slice(0, 80) };
  } finally { clearTimeout(to); }
}

const summarize = (body) => {
  const streams = Array.isArray(body?.streams) ? body.streams : [];
  const sources = new Set(streams.map((s) => s?.behaviorsHints?.indexer || s?.indexer || s?.name?.split('•')[0]?.trim() || '?'));
  return { count: streams.length, sources: sources.size, names: [...sources].slice(0, 12) };
};

// ── probe account: minimal config = server fail-open ALL sources + 45s ──
const cr = await jfetch(`${BASE}/api/user`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: { max_timeout: 45 } }),
}, 60000);
if (!cr.body?.uuid) {
  console.log('ACCOUNT CREATE FAILED:', cr.status, JSON.stringify(cr.body).slice(0, 200));
  process.exit(1);
}
const uuid = cr.body.uuid;
console.log(`probe account: ${uuid} (all-sources fail-open, max_timeout=45)`);

// publish the config into the sync store (Save = update route)
const up = await jfetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: { max_timeout: 45 } }),
}, 90000);
console.log(`config publish: HTTP ${up.status}`);

const results = [];
for (const title of TITLES) {
  console.log(`\n=== ${title.label} (${title.id}) — 4-round convergence ladder ===`);
  const rounds = [];
  for (let r = 1; r <= 4; r++) {
    const res = await jfetch(`${BASE}/stremio/${uuid}/stream/${title.type}/${title.id}.json`);
    const s = summarize(res.body);
    rounds.push({ r, ms: res.ms, ...s });
    console.log(`  R${r}: ${res.ms}ms wall | ${s.count} streams | ${s.sources} distinct sources | [${s.names.slice(0, 8).join(', ')}]`);
    await sleep(3000);
  }
  results.push({ title: title.label, id: title.id, rounds });
}

// cleanup
await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log('\nprobe account deleted.');

console.log('\n=== VERDICT LINES ===');
for (const { title, rounds } of results) {
  const c = rounds[0], w = rounds[rounds.length - 1];
  const over = rounds.filter((r) => r.ms > 47000).length;
  console.log(`${title}: cold ${c.count} streams/${c.sources} src @${(c.ms / 1000).toFixed(1)}s → warm ${w.count} streams/${w.sources} src @${(w.ms / 1000).toFixed(1)}s | rounds over 47s: ${over}/4 ${over === 0 ? '(budget respected)' : '(budget overshoot — Task-391 post-race law violated)'}`);
  console.log(`  curve: ${rounds.map((r) => `R${r.r}=${r.sources}src/${(r.ms / 1000).toFixed(0)}s`).join(' → ')}`);
}
