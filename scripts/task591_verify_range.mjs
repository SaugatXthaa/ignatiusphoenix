#!/usr/bin/env node
// Task 591 — live /range-proxy verification battery (assumes a server on :7331).
// Proves: (A) Range-path byte parity vs direct fetch, (B) no-Range parity on a
// Content-Length target, (C) THE FIX — no-Range against a size-less/chunked
// upstream now delivers the full body (the old clamp delivered an empty 200).
const BASE = process.argv[2] || 'http://127.0.0.1:7331';
const { createHash } = await import('node:crypto');
const sha = (b) => createHash('sha256').update(b).digest('hex');

async function direct(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  return { status: r.status, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) };
}
async function viaProxy(url, range) {
  const headers = range ? { Range: range } : {};
  const r = await fetch(`${BASE}/range-proxy?url=${encodeURIComponent(url)}`, { headers, signal: AbortSignal.timeout(45000) });
  return { status: r.status, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) };
}

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// ── TEST A/B: Content-Length target (parity — must be unchanged by the fix) ──
console.log('── A/B: Content-Length target (parity) ──');
const CL_URL = 'https://speed.cloudflare.com/__down?bytes=200000';
const d = await direct(CL_URL);
check('direct target reachable', d.status === 200 && d.body.length === 200000, `${d.status}, ${d.body.length}B, sha ${sha(d.body).slice(0, 12)}…`);
{
  const p = await viaProxy(CL_URL, 'bytes=0-999');
  check('A1 range 0-999 → 206', p.status === 206, `got ${p.status}`);
  check('A1 1000 bytes = direct slice', p.body.length === 1000 && p.body.equals(d.body.subarray(0, 1000)));
  check('A1 Content-Range present', /bytes 0-999\/200000/.test(String(p.headers.get('content-range') || '')), String(p.headers.get('content-range')));
}
{
  const p = await viaProxy(CL_URL, 'bytes=1000-1999');
  check('A2 range 1000-1999 → 206 + slice', p.status === 206 && p.body.equals(d.body.subarray(1000, 2000)), `${p.body.length}B`);
}
{
  const p = await viaProxy(CL_URL, null);
  check('B no-Range → 200 full-body parity', p.status === 200 && p.body.equals(d.body), `${p.status}, ${p.body.length}B`);
}

// ── TEST C: THE FIX — chunked/size-less upstream, no Range ──
// postman-echo /stream/N streams N chunks WITHOUT Content-Length, but the
// chunks ECHO the request's own headers — so the byte content differs per
// client (node-fetch direct vs the addon's got-scraping proxied) and equality
// is unassertable. The honest fix assertion: the proxied answer is 200 with a
// NON-EMPTY body (the old clamp delivered an empty 200 — the unit suite pins
// that old shape verbatim; new shape delivers everything).
console.log('── C: chunked/size-less upstream, no Range (the Task-591 fix) ──');
const CHUNK_URLS = [
  ['postman-echo-stream', 'https://postman-echo.com/stream/3'],
];
for (const [label, url] of CHUNK_URLS) {
  const dr = await direct(url);
  const noCl = !dr.headers.get('content-length');
  check(`${label}: direct target is size-less`, noCl && dr.status === 200, `status ${dr.status}, ${dr.body.length}B, CL=${dr.headers.get('content-length')}`);
  const p = await viaProxy(url, null);
  // postman-echo streams N PRETTY-PRINTED JSON objects CONCATENATED ({...}{...}) —
  // not JSON-lines. Real-content proof: starts/ends as JSON objects, carries the
  // echo structure ("args"/"headers"), one per streamed chunk.
  const txt = p.body.toString('utf8');
  const nChunks = (txt.match(/"url"/g) || []).length;
  check(`${label}: proxied no-Range delivers a NON-EMPTY streamed body (old code: empty 200)`,
    p.status === 200 && p.body.length > 0,
    `${p.status}, ${p.body.length}B`);
  check(`${label}: delivered body is the real upstream content (echo structure)`,
    txt.trim().startsWith('{') && txt.includes('"args"') && txt.includes('"headers"') && nChunks === 3,
    `${nChunks} streamed object(s)`);
}

console.log(`\nRANGE VERIFY: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
