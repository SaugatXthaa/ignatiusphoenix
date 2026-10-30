#!/usr/bin/env node
// Task 254 — DOMAIN-MOVE SWEEP of all registered sources + embedded API hosts.
// User request: bollyflix moved .free → .photo (fixed separately); "Check if
// any of the other 74 sources has changed its domains and APIs."
//
// What this does (probe-first, conservative — nothing is edited by this script):
//   1. Instantiate the real registry → every source's this.baseUrl.
//   2. Grep all src/nuvio/*.cjs + src/source/*.js + src/extractor/*.js for
//      hardcoded https:// hosts (the API domains inside scrapers).
//   3. Probe every unique host with got-scraping followRedirect:false:
//        - DNS hard check first (NXDOMAIN → DEAD_DNS, decisive)
//        - 301/302 → capture Location; if the target's registrable domain
//          differs → MOVED (candidate code change)
//        - 200/403/5xx → alive (403/CF = egress-class, NOT a domain move)
//   4. Cross-check phisher98/TVVVV domains.json (the community tracker several
//      scrapers already consult) against our hosts.
//   5. Emit scripts/task254_domain_sweep.json + a verdict table.
//
// KNOWN-GUARD (do NOT "fix" from this sweep's output alone):
//   api.framextv.tech — the framextv SITE moved to .xyz but the API host
//   deliberately stays .tech (Task 251; api.framextv.xyz does not resolve;
//   the .xyz site's own bundle still calls api.framextv.tech). Same for the
//   streamxtv family. The guard comments live in src/nuvio/framextv.cjs and
//   src/nuvio/streamxtv.cjs.
//
// Usage: node scripts/task254_domain_sweep.mjs [concurrency]

import { gotScraping } from 'got-scraping';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import dns from 'dns/promises';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(__dirname, '..');
const CONC = Math.max(1, parseInt(process.argv[2], 10) || 6);
const T = 25_000;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── host extraction ─────────────────────────────────────────────────────────
const { createSources } = await import(path.join(REPO, 'src', 'source', 'index.js'));
const mockFetcher = { json: async () => ({}), text: async () => '', head: async () => { throw new Error('mock'); }, get: async () => ({}) };
const sources = createSources(mockFetcher);

const hostOwners = new Map(); // host -> Set of owner labels
function own(host, owner) {
  if (!host) return;
  if (!hostOwners.has(host)) hostOwners.set(host, new Set());
  hostOwners.get(host).add(owner);
}

for (const s of sources) {
  try {
    if (s.baseUrl) own(new URL(String(s.baseUrl)).hostname, s.id);
  } catch { /* skip malformed */ }
}

// Hardcoded hosts inside scraper/extractor code (the "APIs" dimension).
const srcDirs = ['src/nuvio', 'src/source', 'src/extractor', 'src/utils'];
const urlRe = /https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/g;
for (const dir of srcDirs) {
  const abs = path.join(REPO, dir);
  if (!fs.existsSync(abs)) continue;
  for (const f of fs.readdirSync(abs)) {
    if (!/\.(cjs|mjs|js)$/.test(f)) continue;
    const text = fs.readFileSync(path.join(abs, f), 'utf8');
    for (const m of text.matchAll(urlRe)) {
      try {
        const h = new URL(m[0]).hostname;
        // skip non-upstream infrastructure
        if (/(themoviedb|githubusercontent|github\.com|opensubtitles|api\.tmux|ani\.zip|consumet|workers\.dev|vercel\.app|onrender\.com|w3\.org|localhost|127\.0\.0\.1)/i.test(h)) continue;
        own(h, `code:${f}`);
      } catch { /* skip */ }
    }
  }
}

const hosts = [...hostOwners.keys()].sort();
console.log(`== Task 254 domain sweep — ${sources.length} sources, ${hosts.length} unique hosts ==\n`);

// ── helpers ─────────────────────────────────────────────────────────────────
function baseDomain(host) {
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  // crude two-label base; the known families here are all .tld two-label
  return parts.slice(-2).join('.');
}

async function dnsCheck(host) {
  try {
    const a = await dns.resolve4(host);
    return { ok: a.length > 0, addrs: a };
  } catch (e) {
    return { ok: false, code: e.code || 'FAILED' };
  }
}

async function probe(url) {
  try {
    const r = await gotScraping({
      url,
      followRedirect: false,           // observe the 301/302 itself (Task 251 lesson)
      headers: {
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
      },
      timeout: { request: T },
      throwHttpErrors: false,
      https: { rejectUnauthorized: false },
    });
    return { status: r.statusCode, location: r.headers['location'] || null, server: String(r.headers['server'] || ''), len: (r.body || '').length };
  } catch (e) {
    return { error: e.code || e.message };
  }
}

const KNOWN_GUARDS = new Set(['api.framextv.tech']); // Task 251 — see header note

// ── main sweep ──────────────────────────────────────────────────────────────
const results = [];
let idx = 0;
async function worker() {
  while (idx < hosts.length) {
    const host = hosts[idx++];
    const owners = [...(hostOwners.get(host) || [])].join(',');
    const rec = { host, owners, guard: KNOWN_GUARDS.has(host) };

    const dns0 = await dnsCheck(host);
    rec.dns = dns0.ok ? 'OK' : `DEAD(${dns0.code})`;
    if (!dns0.ok) {
      rec.verdict = 'DEAD_DNS';
      results.push(rec);
      process.stdout.write(`- ${host} → ${rec.verdict}\n`);
      continue;
    }

    const p = await probe(`https://${host}/`);
    rec.status = p.status || null;
    rec.err = p.error || null;
    if (p.error) {
      rec.verdict = /TIMEOUT|ETIMEDOUT/.test(p.error) ? 'DEAD_TIMEOUT'
        : /ECONNREFUSED/.test(p.error) ? 'DEAD_REFUSED'
        : /CERT|TLS/.test(p.error) ? 'DEAD_TLS' : `ERR(${p.error})`;
    } else if ([301, 302, 307, 308].includes(p.status)) {
      let target = null;
      try { target = p.location ? new URL(p.location, `https://${host}/`) : null; } catch { /* noop */ }
      rec.redirect = target ? target.origin + (target.pathname === '/' ? '/' : target.pathname) : (p.location || '?');
      const movedHost = target ? target.hostname : null;
      rec.moved = movedHost && baseDomain(movedHost) !== baseDomain(host) ? `${baseDomain(host)} → ${baseDomain(movedHost)}` : null;
      // follow one hop to see if the target is alive
      if (target) {
        const p2 = await probe(target.origin + '/');
        rec.targetStatus = p2.status || null;
        rec.targetErr = p2.error || null;
      }
      rec.verdict = rec.moved ? `MOVED → ${baseDomain(rec.moved.split('→')[1].trim())}` : 'REDIRECT_SAME_FAMILY';
    } else if (p.status === 403) {
      rec.verdict = 'ALIVE_GATED_403';
    } else if (p.status && p.status < 400) {
      rec.verdict = 'UP';
    } else if (p.status === 404 || p.status === 405) {
      rec.verdict = 'UP_API';
    } else if (p.status >= 500) {
      rec.verdict = `DEGRADED_${p.status}`;
    } else {
      rec.verdict = `HTTP_${p.status || '??'}`;
    }
    results.push(rec);
    process.stdout.write(`- ${host} → ${rec.verdict}${rec.moved ? ` (${rec.moved})` : ''}\n`);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));

// ── domains.json cross-check ────────────────────────────────────────────────
let tracker = {};
try {
  const r = await fetch('https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json', { signal: AbortSignal.timeout(15000) });
  tracker = await r.json();
} catch { /* optional */ }
const trackerRows = [];
for (const [site, url] of Object.entries(tracker)) {
  try {
    const tHost = new URL(url).hostname;
    // find our hosts in the same family
    const tBase = baseDomain(tHost);
    const ourHosts = hosts.filter(h => baseDomain(h) === tBase);
    trackerRows.push({ site, trackerUrl: url, trackerHost: tHost, ourHosts });
  } catch { /* skip */ }
}

const out = { at: new Date().toISOString(), sourceCount: sources.length, hostCount: hosts.length, results, tracker, trackerRows };
fs.writeFileSync(path.join(__dirname, 'task254_domain_sweep.json'), JSON.stringify(out, null, 2));

// verdict table (attention-first)
const attention = results.filter(r => r.verdict.startsWith('MOVED') || r.verdict.startsWith('DEAD') || r.verdict.startsWith('ERR') || r.verdict.startsWith('DEGRADED'));
console.log(`\n== ATTENTION (${attention.length}) ==`);
for (const r of attention) console.log(`${r.verdict.padEnd(28)} ${r.host}  [${r.owners}]`);
const up = results.filter(r => !attention.includes(r));
console.log(`\n== OK/GATED (${up.length}) ==`);
for (const r of up) console.log(`${r.verdict.padEnd(28)} ${r.host}`);
console.log(`\nArtifact: scripts/task254_domain_sweep.json`);
