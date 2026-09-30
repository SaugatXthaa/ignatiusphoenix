#!/usr/bin/env node
// Task 148 — UPSTREAM LIVENESS AUDIT of all registered sources.
// User request: "check first all the sources using got scraping and curl and
// other methods and check each sources and list all the dead sources."
//
// Per source (probe target = the source's own `this.baseUrl`, i.e. exactly the
// upstream its scraper hits at search time):
//   L1  got-scraping  (Chrome desktop headers, HTTP/2, real TLS fingerprint)
//   L2  curl          (different TLS/HTTP2 fingerprint — passes gates that
//                      node's handshake fails; Task 112 evidence) — run for
//                      every non-clean L1 result
//   L3  DNS resolve   (hard proof for DNS-dead verdicts)
//   plus body inspection for parked-domain / CF-challenge markers.
//
// Verdicts: UP · UP_API (root 404/405 on an API host) · GATED_CF / GATED_403
//           (egress-blocked but domain alive) · DEGRADED_5XX · PARKED
//           DEAD_DNS · DEAD_REFUSED · DEAD_TLS · DEAD_TIMEOUT · DEAD_GONE(410)
//
// The stream-delivery dimension is measured separately against prod by
// task143_source_audit.mjs and merged in task148_deadlist_merge.mjs.
//
// Usage: node scripts/task148_source_liveness.mjs [concurrency]

import { gotScraping } from 'got-scraping';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { promisify } from 'util';
import dns from 'dns/promises';
import fs from 'fs';

const run = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONC = Math.max(1, parseInt(process.argv[2], 10) || 6);
const T = 25_000;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = {
  'user-agent': UA,
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
  'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'upgrade-insecure-requests': '1',
};

// ── target extraction (instantiate the real registry) ──────────────────────
const { createSources } = await import(path.join(__dirname, '..', 'src', 'source', 'index.js'));
const mockFetcher = { json: async () => ({}), text: async () => '', head: async () => { throw new Error('mock'); }, get: async () => ({}) };
const sources = createSources(mockFetcher);

const targets = [];
for (const s of sources) {
  let base = null;
  try { base = s.baseUrl ? String(s.baseUrl) : null; } catch { /* noop */ }
  targets.push({
    id: s.id, label: s.label || s.id, contentTypes: s.contentTypes || [],
    baseUrl: base, gatedHosts: s.gatedHosts || [],
  });
}
console.log(`== Task 148 liveness — ${targets.length} sources — got-scraping + curl + DNS ==\n`);

// ── probes ──────────────────────────────────────────────────────────────────
function cfMarkers(resp) {
  const h = resp?.headers || {};
  const server = String(h['server'] || '');
  const body = String(resp?.body || '').slice(0, 4000);
  return /cloudflare/i.test(server)
    || !!h['cf-ray'] && resp.statusCode >= 400
    || /just a moment|challenge-platform|__cf_chl|cf-browser-verification|enable javascript and cookies/i.test(body);
}
function parkedMarkers(resp) {
  const body = String(resp?.body || '').slice(0, 6000).toLowerCase();
  return /domain is for sale|buy this domain|this domain is parked|sedoparking|afternic|dan\.com/.test(body);
}

async function gotProbe(url) {
  const t0 = Date.now();
  try {
    const resp = await gotScraping({
      url, method: 'GET', headers: HEADERS, http2: true,
      timeout: { request: T }, retry: { limit: 0 }, throwHttpErrors: false,
      maxRedirects: 6, followRedirect: true, responseType: 'text',
    });
    const ms = Date.now() - t0;
    const status = resp.statusCode;
    if (status >= 200 && status < 400) {
      if (parkedMarkers(resp)) return { kind: 'PARKED', status, ms };
      return { kind: 'UP', status, ms, finalUrl: resp.url };
    }
    if (status === 404 || status === 405) return { kind: 'UP_API', status, ms };
    if (status === 410) return { kind: 'DEAD_GONE', status, ms };
    if (status === 429) return { kind: 'RATELIMIT', status, ms };
    if (status === 401) return { kind: 'GATED_401', status, ms };
    if (status === 403) return { kind: cfMarkers(resp) ? 'GATED_CF' : 'GATED_403', status, ms };
    if (status >= 500) return { kind: 'DEGRADED_5XX', status, ms };
    return { kind: 'HTTP_' + status, status, ms };
  } catch (e) {
    const ms = Date.now() - t0;
    const code = e?.code || '';
    const msg = String(e?.message || e);
    if (/ENOTFOUND|EAI_AGAIN/.test(code + msg)) return { kind: 'DEAD_DNS', error: code || msg.slice(0, 60), ms };
    if (/ECONNREFUSED/.test(code + msg)) return { kind: 'DEAD_REFUSED', error: code || msg.slice(0, 60), ms };
    if (/CERT|EPROTO|SSL|TLS|ERR_TLS|UNABLE_TO_VERIFY|DEPTH_ZERO/.test(code + msg)) return { kind: 'DEAD_TLS', error: (code || msg).slice(0, 60), ms };
    if (/ECONNRESET|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|Timeout/i.test(code + msg)) return { kind: 'TIMEOUT_CLASS', error: code || msg.slice(0, 60), ms };
    return { kind: 'ERR', error: (code + ' ' + msg).slice(0, 80), ms };
  }
}

async function curlProbe(url) {
  const args = ['-sS', '-o', '/dev/null', '-L', '--max-time', '25', '--http2',
    '-A', UA, '-H', 'Accept: text/html,application/xhtml+xml,*/*;q=0.8',
    '-H', 'Accept-Language: en-US,en;q=0.9',
    '-w', '%{http_code}|%{exitcode}|%{time_total}|%{url_effective}', url];
  try {
    const { stdout } = await run('curl', args, { timeout: 30_000 });
    const [code, exitt, tt, eff] = stdout.trim().split('|');
    return { status: parseInt(code, 10) || 0, curlExit: parseInt(exitt, 10) ?? -1, ms: Math.round(parseFloat(tt) * 1000), finalUrl: eff };
  } catch (e) {
    // curl writes -w even on failure; try stderr for exit info
    const m = /(\d{3})\|/.exec(String(e?.stdout || ''));
    if (m) return { status: parseInt(m[1], 10), curlExit: e.code ?? -1, ms: -1, finalUrl: '' };
    return { status: 0, curlExit: e.code ?? -1, ms: -1, finalUrl: '', err: String(e?.message || e).slice(0, 80) };
  }
}

function verdictFrom(got, curl, dnsOk) {
  const upish = (k) => ['UP', 'UP_API', 'RATELIMIT'].includes(k);
  if (upish(got.kind)) return got.kind;
  if (got.kind === 'PARKED') return 'PARKED';
  if (got.kind === 'DEAD_GONE') return 'DEAD_GONE';
  // curl rescue ladder — curl's fingerprint passes gates node fails (Task 112)
  if (curl && curl.status >= 200 && curl.status < 400) return 'UP_VIA_CURL';
  if (curl && (curl.status === 404 || curl.status === 405)) return 'UP_API_VIA_CURL';
  if (got.kind === 'GATED_CF' || got.kind === 'GATED_403' || got.kind === 'GATED_401') {
    if (curl && curl.status === 403) return got.kind; // both blocked = egress gate, domain alive
    return got.kind;
  }
  if (got.kind === 'DEGRADED_5XX') return (curl && curl.status >= 200 && curl.status < 500) ? 'UP_VIA_CURL' : 'DEGRADED_5XX';
  // hard-fail classes — confirm with DNS before declaring dead
  if (got.kind === 'DEAD_DNS') return dnsOk ? 'DNS_WILD?:' + got.kind : 'DEAD_DNS';
  if (got.kind === 'DEAD_REFUSED') return 'DEAD_REFUSED';
  if (got.kind === 'DEAD_TLS') return (curl && curl.status > 0) ? 'UP_VIA_CURL' : 'DEAD_TLS';
  if (got.kind === 'TIMEOUT_CLASS' || got.kind === 'ERR') {
    if (curl && curl.status >= 200 && curl.status < 500) return 'UP_VIA_CURL';
    if (!dnsOk) return 'DEAD_DNS';
    return 'DEAD_TIMEOUT';
  }
  return got.kind;
}

async function probeOne(t) {
  if (!t.baseUrl) return { ...t, got: { kind: 'NO_BASEURL' }, verdict: 'NO_BASEURL' };
  let url = t.baseUrl;
  if (!/^https?:\/\//.test(url)) url = 'https://' + url;
  const got = await gotProbe(url);
  const needsCurl = !['UP', 'UP_API', 'RATELIMIT', 'PARKED', 'DEAD_GONE'].includes(got.kind);
  const curl = needsCurl ? await curlProbe(url) : null;
  let dnsOk = null;
  if (['DEAD_DNS', 'TIMEOUT_CLASS', 'ERR'].includes(got.kind) || (curl && curl.status === 0)) {
    try { const host = new URL(url).hostname; await dns.resolve4(host); dnsOk = true; }
    catch { dnsOk = false; }
  }
  const verdict = verdictFrom(got, curl, dnsOk);
  return { ...t, got, curl, dnsOk, verdict };
}

// ── run queue ───────────────────────────────────────────────────────────────
const queue = [...targets];
const results = [];
let n = 0;
async function worker() {
  while (queue.length) {
    const t = queue.shift();
    const r = await probeOne(t);
    results.push(r);
    n++;
    const g = r.got || {};
    const c = r.curl ? `curl=${r.curl.status}(exit ${r.curl.curlExit})` : '';
    console.log(`[${String(n).padStart(2)}/${targets.length}] ${r.id.padEnd(15)} ${String(r.verdict).padEnd(14)} got=${g.kind || '-'}${g.status ? ':' + g.status : ''} ${g.ms ? g.ms + 'ms' : ''} ${c} ${g.error || r.curl?.err || ''}`);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));

// ── report ──────────────────────────────────────────────────────────────────
const ORDER = ['UP', 'UP_API', 'RATELIMIT', 'UP_VIA_CURL', 'UP_API_VIA_CURL', 'GATED_CF', 'GATED_403', 'GATED_401', 'DEGRADED_5XX', 'PARKED', 'DEAD_DNS', 'DEAD_REFUSED', 'DEAD_TLS', 'DEAD_TIMEOUT', 'DEAD_GONE', 'NO_BASEURL'];
const buckets = new Map();
for (const r of results) {
  if (!buckets.has(r.verdict)) buckets.set(r.verdict, []);
  buckets.get(r.verdict).push(r.id);
}
console.log('\n== LIVENESS VERDICTS ==');
for (const k of ORDER) {
  const ids = buckets.get(k);
  if (!ids) continue;
  console.log(`\n${k} (${ids.length}):`);
  console.log('  ' + ids.join(', '));
}
const deadish = results.filter(r => /DEAD|PARKED|DEGRADED/.test(r.verdict));
console.log(`\nDEAD-CLASS TOTAL: ${deadish.length}`);
for (const r of deadish) console.log(`  ${r.id.padEnd(15)} ${r.verdict.padEnd(14)} base=${r.baseUrl} got=${JSON.stringify(r.got)} curl=${JSON.stringify(r.curl)}`);

fs.writeFileSync(path.join(__dirname, 'task148_liveness_results.json'),
  JSON.stringify({ at: new Date().toISOString(), egress: 'sandbox', results }, null, 1));
console.log('\nresults → scripts/task148_liveness_results.json');
