#!/usr/bin/env node
// Task 217 — source audit classifier.
// Rules (user contract):
//   DEAD        = 0 streams on every applicable title (animeOnly judged on
//                 anime/series titles), or DNS-dead markers everywhere.
//   1-STREAM    = count===1 on EVERY title it answers (multi-title verified),
//                 UNLESS the single stream is playable 4K (exempt).
//   Everything else = alive.
'use strict';
const fs = require('fs');
const audit = JSON.parse(fs.readFileSync('/home/z/my-project/phoenix-analysis/scripts/task217_source_audit.json', 'utf8'));
const srcList = (Array.isArray(require('/tmp/sources.json')) ? require('/tmp/sources.json') : (require('/tmp/sources.json').sources || Object.values(require('/tmp/sources.json'))));
const meta = Object.fromEntries(srcList.map((s) => [s.id, s]));
const KEYS = ['inception', 'dune2', 'bbad', 'heist', 'frieren'];
const LABELS = { inception: 'Inception(m)', dune2: 'Dune2(m)', bbad: 'BrBad(s)', heist: 'HeistS2E1(s)', frieren: 'Frieren(a)' };

const bySource = {};
for (const id of srcList.map((s) => s.id)) {
  bySource[id] = { id, label: meta[id]?.label, animeOnly: !!meta[id]?.animeOnly, perTitle: {} };
  for (const k of KEYS) {
    const r = audit[`${id}::${k}`];
    bySource[id].perTitle[k] = r
      ? { count: r.count, fourK: r.fourK, status: r.status, dnsDead: r.dnsDead, logs: r.logsHead }
      : null;
  }
}

const rows = [];
for (const s of Object.values(bySource)) {
  const applicable = KEYS.filter((k) => {
    const p = s.perTitle[k];
    if (!p) return false;
    if (s.animeOnly) return k === 'frieren' || k === 'heist' || k === 'bbad'; // anime-ish titles
    return true;
  });
  // animeOnly sources: judge primarily on frieren; other series are bonus
  const counts = applicable.map((k) => ({ k, ...s.perTitle[k] }));
  const answered = counts.filter((c) => c.count != null && c.count > 0);
  const zeros = counts.filter((c) => c.count === 0).length;
  const nulls = counts.filter((c) => c.count == null).length;
  const allOne = answered.length > 0 && answered.every((c) => c.count === 1);
  const any4k = counts.some((c) => (c.fourK || 0) > 0);
  const fourkOnOne = answered.length > 0 && answered.every((c) => c.count === 1 ? c.fourK > 0 : true) && allOne && any4k;
  const dnsDeadAll = counts.length > 0 && counts.every((c) => c.dnsDead);
  let verdict = 'ALIVE';
  if (answered.length === 0) verdict = dnsDeadAll ? 'DEAD(dns)' : (nulls === counts.length ? 'PROBE-FAIL' : 'DEAD(0)');
  else if (allOne && !any4k) verdict = '1-STREAM-ONLY';
  else if (allOne && any4k) verdict = '1-STREAM-4K-EXEMPT';
  else if (zeros >= 3 && answered.length && answered.every((c) => c.count <= 2) && !any4k) verdict = 'DEGRADED(nearly-dead)';
  rows.push({ id: s.id, label: s.label, animeOnly: s.animeOnly, verdict, counts: counts.map((c) => `${LABELS[c.k]}=${c.count}${c.fourK ? '*' : ''}${c.dnsDead ? 'D' : ''}${c.count == null ? '(null)' : ''}`).join(' '), totalStreams: answered.reduce((a, c) => a + c.count, 0) });
}

const order = { 'DEAD(dns)': 0, 'DEAD(0)': 0, 'PROBE-FAIL': 1, '1-STREAM-ONLY': 2, 'DEGRADED(nearly-dead)': 3, '1-STREAM-4K-EXEMPT': 4, ALIVE: 5 };
rows.sort((a, b) => order[a.verdict] - order[b.verdict] || a.id.localeCompare(b.id));
console.log('═'.repeat(110));
for (const r of rows.filter((x) => x.verdict !== 'ALIVE')) {
  console.log(`${r.verdict.padEnd(22)} ${r.id.padEnd(16)} ${r.animeOnly ? 'A' : ' '} ${r.counts}`);
}
console.log('═'.repeat(110));
const alive = rows.filter((x) => x.verdict === 'ALIVE');
console.log(`ALIVE: ${alive.length} — ${alive.map((r) => r.id).join(', ')}`);
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task217_verdicts.json', JSON.stringify(rows, null, 1));
// log samples for dead ones for evidence
for (const r of rows.filter((x) => x.verdict.startsWith('DEAD') || x.verdict === 'PROBE-FAIL')) {
  const s = bySource[r.id];
  const log = KEYS.map((k) => s.perTitle[k]?.logs).find((l) => l && l.length);
  console.log(`\n--- ${r.id} (${r.verdict}) log sample: ${String(log).slice(0, 260)}`);
}
