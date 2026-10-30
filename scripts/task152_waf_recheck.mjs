#!/usr/bin/env node
// Task 152 — WAF-class edge re-check (user: "re-check the four WAF-class
// sources to see if their edges recovered").
//
// The four currently-registered sources whose upstream gates are WAF/CF-edge
// class (Task 148 matrix verdicts + Task 78 classification lineage):
//   vidsrcsbs  GATED_CF        vidsrc.sbs — CF gate, was DELIVERING through it
//   vixsrc     GATED_CF        vixsrc.to — CF-blocks datacenter IPs; cards ship
//                              DIRECT w/ proxyHeaders so validation is advisory
//   verhdlink  DEGRADED        verhdlink.cam — CF challenge flapping 000/200@19.5s
//   videasyto  UPSTREAM_DOWN   shared api.speedracelight.com 5xx edge + the
//                              videasy.to WAF/device-IP class
// Same pass covers the rest of the speedracelight edge family (cineby,
// videasy) since their recovery language is literally "when the edge heals".
//
// Two vantages per gate:
//   A. sandbox edge probe — got-scraping (Chrome desktop headers, HTTP/2, real
//      TLS fingerprint) + challenge-body sniffing
//   B. prod delivery probe — /debug/source (Render egress = the vantage that
//      actually matters for server-side validation), Inception + BB S1E1
// Prod probes strictly sequential with 4s stagger (free-tier contention
// false-zeros — Task 143/151 rule). Results: scripts/task152_waf_recheck.json

import { gotScraping } from 'got-scraping';
import { writeFileSync } from 'fs';

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};
const T = 25_000;

const CHALLENGE_MARKERS = [
  'just a moment', 'attention required', 'cf-browser-verification',
  'challenge-platform', 'turnstile', 'anubis', 'within.website',
  'checking your browser', 'ddos protection', 'under maintenance',
  'enable javascript and cookies',
];

function sniff(body) {
  const b = String(body || '').slice(0, 4000).toLowerCase();
  for (const m of CHALLENGE_MARKERS) if (b.includes(m)) return m;
  return null;
}

async function edgeProbe(name, url, extraHeaders = {}) {
  const t0 = Date.now();
  try {
    const resp = await gotScraping({
      url, method: 'GET', headers: { ...HEADERS, ...extraHeaders },
      http2: true, timeout: { request: T }, retry: { limit: 0 },
      throwHttpErrors: false, maxRedirects: 5, responseType: 'text',
    });
    const ms = Date.now() - t0;
    const marker = sniff(resp.body);
    const kind = resp.statusCode >= 200 && resp.statusCode < 400
      ? (marker ? `CHALLENGE(${marker})` : 'OPEN')
      : resp.statusCode === 403 || resp.statusCode === 503
        ? (marker ? `GATED(${marker})` : `HTTP_${resp.statusCode}`)
        : `HTTP_${resp.statusCode}`;
    return { name, url, status: resp.statusCode, ms, kind, marker };
  } catch (e) {
    return { name, url, status: 0, ms: Date.now() - t0, kind: `ERR_${e.name || 'E'}`, marker: String(e?.message || '').slice(0, 80) };
  }
}

async function prodProbe(id, type, rawId) {
  const t0 = Date.now();
  try {
    const res = await fetch(
      `${PROD}/debug/source/${encodeURIComponent(id)}?type=${type}&id=${rawId}`,
      { headers: { 'x-request-id': `task152-${id}-${type}` }, signal: AbortSignal.timeout(60_000) },
    );
    if (!res.ok) return { id, type, http: res.status, count: 0, ms: Date.now() - t0, note: `HTTP_${res.status}` };
    const j = await res.json();
    const logs = Array.isArray(j.logs) ? j.logs.slice(-4) : undefined;
    return { id, type, http: 200, count: j.count, ms: j.durationMs ?? Date.now() - t0, timedOut: !!j.timedOut, logs };
  } catch (e) {
    return { id, type, http: 0, count: 0, ms: Date.now() - t0, note: String(e?.name || e) };
  }
}

// ── A. edge probes (parallel — sandbox-side, no Render contention risk) ──
console.log('== A. EDGE PROBES (sandbox got-scraping, Chrome/H2) ==\n');
const edgeTargets = [
  ['vidsrc.sbs page', 'https://vidsrc.sbs/', {}],
  ['vixsrc.to page', 'https://vixsrc.to/', {}],
  ['vixsrc.to playlist(Incept)', 'https://vixsrc.to/api/playlist/27205?token=', { Referer: 'https://vixsrc.to/' }],
  ['verhdlink.cam root', 'https://verhdlink.cam/', {}],
  ['verhdlink.cam movie page', 'https://verhdlink.cam/movie/tt1375666', {}],
  ['videasy.to page', 'https://videasy.to/', {}],
  ['srl seed endpoint', 'https://api.speedracelight.com/seed?mediaId=27205', {}],
];
const edge = await Promise.all(edgeTargets.map(([n, u, h]) => edgeProbe(n, u, h)));
for (const e of edge) {
  console.log(`  ${e.kind.padEnd(26)} ${String(e.status).padStart(3)}  ${String(e.ms).padStart(6)}ms  ${e.name}${e.marker && e.kind.startsWith('ERR') ? ` — ${e.marker}` : ''}`);
}

// ── B. prod delivery probes (sequential + stagger) ──
console.log('\n== B. PROD DELIVERY (Render egress, device perspective) ==\n');
const SOURCES = ['vidsrcsbs', 'vixsrc', 'verhdlink', 'videasyto', 'cineby', 'videasy'];
const PROBES = [
  ['movie', 'tt1375666'],   // Inception
  ['series', 'tt0903747:1:1'], // Breaking Bad S1E1
];
const delivery = [];
for (const id of SOURCES) {
  for (const [type, rawId] of PROBES) {
    const r = await prodProbe(id, type, rawId);
    delivery.push(r);
    const icon = r.count > 0 ? '✓' : '✗';
    console.log(`  ${icon} ${id.padEnd(11)} ${type.padEnd(7)} count=${String(r.count ?? '-').padStart(3)}  ${((r.ms || 0) / 1000).toFixed(1)}s${r.timedOut ? ' TIMEDOUT' : ''}${r.note ? ` ${r.note}` : ''}`);
    await new Promise((s) => setTimeout(s, 4_000));
  }
}

const out = { at: new Date().toISOString(), edge, delivery };
writeFileSync(new URL('./task152_waf_recheck.json', import.meta.url), JSON.stringify(out, null, 1));
console.log('\nsaved scripts/task152_waf_recheck.json');
