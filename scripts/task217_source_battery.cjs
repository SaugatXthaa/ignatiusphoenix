#!/usr/bin/env node
// Task 217 part 2 — SOURCE AUDIT battery.
// Probes EVERY source on prod across 5 titles (2 movies / 2 series / 1 anime)
// and records: count, duration, logs, per-stream 4K markers, DNS/dead markers.
// Resumable: skips combos already present in the results file.
'use strict';
const fs = require('fs');
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task217_source_audit.json';
const CONCURRENCY = 4;
const TIMEOUT_MS = 75_000;

const sources = JSON.parse(fs.readFileSync('/tmp/sources.json', 'utf8'));
const list = Array.isArray(sources) ? sources : (sources.sources || Object.values(sources));
const ids = list.map((x) => (typeof x === 'string' ? x : x.id)).filter(Boolean);

const TITLES = [
  { key: 'inception', type: 'movie', id: 'tmdb:27205', label: 'Inception 2010 (movie)' },
  { key: 'dune2', type: 'movie', id: 'tmdb:693134', label: 'Dune Part Two 2024 (movie)' },
  { key: 'bbad', type: 'series', id: 'tmdb:1396:1:1', label: 'Breaking Bad S1E1 (series)' },
  { key: 'heist', type: 'series', id: 'tmdb:71446:2:1', label: 'Money Heist S2E1 (series)' },
  { key: 'frieren', type: 'series', id: 'tmdb:209867:1:1', label: 'Frieren S1E1 (anime)' },
];

const results = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const save = () => fs.writeFileSync(OUT, JSON.stringify(results, null, 1));

function classifyStream4k(r) {
  const t = `${r?.meta?.title || ''} ${r?.meta?.name || ''}`;
  if (Number(r?.meta?.height) >= 2160) return true;
  if (/2160p?|\b4k\b|\buhd\b/i.test(t)) return true;
  return false;
}

async function probe(sourceId, t) {
  const url = `${BASE}/debug/source/${sourceId}?type=${t.type}&id=${encodeURIComponent(t.id)}`;
  const started = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('client timeout')), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    const body = await res.json().catch(() => null);
    clearTimeout(timer);
    const resultsArr = Array.isArray(body?.results) ? body.results : [];
    const fourK = resultsArr.filter(classifyStream4k).length;
    const logText = Array.isArray(body?.logs) ? body.logs.join(' | ').slice(0, 4000) : '';
    const dnsDead = /ENOTFOUND|EAI_AGAIN|getaddrinfo|dns error|dial tcp/i.test(logText);
    return {
      ok: res.ok,
      status: res.status,
      count: body?.count ?? null,
      durationMs: body?.durationMs ?? (Date.now() - started),
      fourK,
      http4k: resultsArr.length ? Math.round((fourK / resultsArr.length) * 100) / 100 : 0,
      logsHead: logText.slice(0, 700),
      dnsDead,
      streams: resultsArr.slice(0, 3).map((r) => ({ h: r?.meta?.height ?? null, label: r?.meta?.sourceLabel || r?.meta?.serverName || '', t: String(r?.meta?.title || '').slice(0, 70) })),
    };
  } catch (e) {
    clearTimeout(timer);
    return { ok: false, status: 0, count: null, durationMs: Date.now() - started, fourK: 0, http4k: 0, logsHead: String(e && e.message || e).slice(0, 200), dnsDead: /ENOTFOUND|EAI_AGAIN/i.test(String(e)), streams: [] };
  }
}

async function pool(items, worker, n) {
  let i = 0;
  const runners = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

(async () => {
  const combos = [];
  for (const id of ids) for (const t of TITLES) {
    if (!results[`${id}::${t.key}`]) combos.push([id, t]);
  }
  console.log(`sources=${ids.length} total-combos=${ids.length * TITLES.length} to-probe=${combos.length}`);
  let done = 0;
  await pool(combos, async ([id, t]) => {
    let r = await probe(id, t);
    if (!r.ok && (r.status >= 500 || r.status === 0)) {
      // one retry for transient 5xx / network
      await new Promise((s) => setTimeout(s, 1500));
      const r2 = await probe(id, t);
      if (r2.ok || r2.count != null) r = { ...r2, retried: true };
    }
    results[`${id}::${t.key}`] = r;
    done++;
    if (done % 10 === 0 || done === combos.length) {
      save();
      console.log(`[${done}/${combos.length}] last=${id}::${t.key} count=${r.count} 4k=${r.fourK} ${r.dnsDead ? 'DNS-DEAD' : ''}`);
    }
  }, CONCURRENCY);
  save();
  console.log('DONE');
})();
