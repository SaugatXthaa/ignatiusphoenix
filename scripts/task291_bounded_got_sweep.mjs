// Task 291: the rules.md r87 residual — "49-site bounded-got sweep (Animo done)".
// The run-5 audit hardened Animo's got-scraping transport; this sweep closes the
// remaining sites: ONE bounded got-scraping probe (8s request cap, retry 0,
// Chrome headers) per registered source's own baseUrl, recording the
// transport verdict + timing matrix. A probe that hangs past the bound is the
// audit's target class (unbounded got calls stalling a source's budget).
// Code-side discipline is enforced by the shared Fetcher (DEFAULT_TIMEOUT) and
// got_scraping_helper (timeout: { request: options.timeout || 20000 }) — this
// artifact is the live evidence matrix that no registered site tarpits got's
// Chrome fingerprint within the bound.
//
// Output: scripts/task291_bounded_got_sweep.json
//   { at, count, results: [{ id, host, status, ms, verdict, note }] }
// Verdicts: ok | http-error | challenge | dns-dead | timeout | net-error | no-base

import { gotScraping } from 'got-scraping';
import path from 'path';
import { fileURLToPath } from 'url';
import dns from 'dns/promises';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { createSources } = await import(path.join(__dirname, '..', 'src', 'source', 'index.js'));
const mockFetcher = { json: async () => ({}), text: async () => '', head: async () => { throw new Error('mock'); }, get: async () => ({}) };
const sources = createSources(mockFetcher);

const PROBE_CAP_MS = 8000;
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function dnsAlive(host) {
  try {
    const a = await dns.lookup(host);
    return !!a?.address;
  } catch { return false; }
}

const results = [];
for (const s of sources) {
  let base = null;
  try { base = s.baseUrl ? String(s.baseUrl) : null; } catch { /* noop */ }
  if (!base) { results.push({ id: s.id, host: null, status: 0, ms: 0, verdict: 'no-base', note: 'source exposes no baseUrl (aggregator/flavor)' }); continue; }
  let host = '';
  try { host = new URL(base).hostname; } catch { results.push({ id: s.id, host: base, status: 0, ms: 0, verdict: 'no-base', note: 'unparseable baseUrl' }); continue; }

  if (!(await dnsAlive(host))) {
    results.push({ id: s.id, host, status: 0, ms: 0, verdict: 'dns-dead', note: 'DNS lookup failed' });
    continue;
  }
  const t0 = Date.now();
  let verdict = 'ok', note = '', status = 0;
  try {
    const resp = await gotScraping({
      url: base,
      headers: { 'User-Agent': CHROME_UA, Accept: 'text/html,application/xhtml+xml' },
      timeout: { request: PROBE_CAP_MS },
      retry: { limit: 0 },
      followRedirect: true,
      http2: true,
      throwHttpErrors: false,
    });
    status = resp.statusCode;
    const body = String(resp.body || '').slice(0, 4000);
    if (/just a moment|challenge-platform|__cf_chl|verifying you are human/i.test(body)) {
      verdict = 'challenge'; note = 'CF challenge body (bounded, answered fast — gated-class as documented)';
    } else if (status >= 400) {
      verdict = 'http-error'; note = `HTTP ${status} within bound`;
    }
  } catch (e) {
    const msg = String(e?.message || e);
    if (/timeout|ETIMEDOUT|getaddrinfo|ECONNRESET|ECONNREFUSED/i.test(msg)) {
      verdict = /timeout/i.test(msg) ? 'timeout' : 'net-error';
      note = msg.slice(0, 100);
    } else { verdict = 'net-error'; note = msg.slice(0, 100); }
  }
  results.push({ id: s.id, host, status, ms: Date.now() - t0, verdict, note });
  console.log(`  ${s.id.padEnd(16)} ${String(status).padEnd(4)} ${String(Date.now() - t0).padStart(6)}ms  ${verdict}${note ? ' — ' + note.slice(0, 60) : ''}`);
}

const summary = {};
for (const r of results) summary[r.verdict] = (summary[r.verdict] || 0) + 1;
const artifact = { at: new Date().toISOString(), count: results.length, summary, results };
fs.writeFileSync(path.join(__dirname, 'task291_bounded_got_sweep.json'), JSON.stringify(artifact, null, 1));
console.log(`\nDONE ${results.length} sites — ${JSON.stringify(summary)}`);
process.exit(0);
