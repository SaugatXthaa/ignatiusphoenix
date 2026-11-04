#!/usr/bin/env node
// Task 465 Round D — cors.lol relay end-to-end validation + rate-limit shape.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const RELAY = (t) => `https://api.cors.lol/?url=${encodeURIComponent(t)}`;
const rows = [];
function row(n, v) { const s = typeof v === 'string' ? v : JSON.stringify(v); rows.push(`${n.padEnd(52)} ${s}`); console.log(`${n.padEnd(52)} ${s}`); }

async function relayGet(target, { headers = {}, timeout = 25000 } = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(RELAY(target), { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeout) });
    const t = await r.text();
    return { ms: Date.now() - t0, status: r.status, bytes: t.length, t };
  } catch (e) { return { ms: Date.now() - t0, err: String(e.message || e).slice(0, 80) }; }
}

// D1: prod vantage via rawfetch (rawfetch sends a browser UA itself)
try {
  const r = await fetch(`${PROD}/debug/rawfetch?url=${encodeURIComponent(RELAY('https://vidly.pro/movie/27205'))}&maxbytes=65536`, { signal: AbortSignal.timeout(40000) });
  const j = await r.json();
  const b = String(j.body || '');
  row('D1 prod→cors.lol→vidly embed', { status: j.status, bytes: j.length, next_f: b.includes('__next_f'), sealed: /v1\.[A-Za-z0-9_\-]{20,}/.test(b) });
} catch (e) { row('D1 prod→cors.lol→vidly embed', { err: String(e.message || e).slice(0, 90) }); }

// D2: prod vantage — relay the API shape (no token; an APP-level answer (400/404/anything-not-403-empty) proves the path is open)
try {
  const r = await fetch(`${PROD}/debug/rawfetch?url=${encodeURIComponent(RELAY('https://vidly.pro/api/sources?kind=movie&provider=edge&t=x&tmdb=27205'))}&maxbytes=2048`, { signal: AbortSignal.timeout(40000) });
  const j = await r.json();
  row('D2 prod→cors.lol→vidly api (no token)', { status: j.status, head: String(j.body || '').slice(0, 60).replace(/\s+/g, ' ') });
} catch (e) { row('D2 prod→cors.lol→vidly api (no token)', { err: String(e.message || e).slice(0, 90) }); }

// D3: sandbox FULL relay-only round: page → token → api/sources sealed payload
const page = await relayGet('https://vidly.pro/movie/27205');
const tok = page.t && page.t.match(/\\?"token\\?":\\?"([^"\\]+)\\?"/);
row('D3 relay page', { ms: page.ms, status: page.status, bytes: page.bytes, token: tok ? tok[1].slice(0, 12) + '…' : 'none' });
if (tok) {
  for (const provider of ['edge', 'prism']) {
    const api = await relayGet(`https://vidly.pro/api/sources?kind=movie&provider=${provider}&t=${encodeURIComponent(tok[1])}&tmdb=27205`, { headers: { 'Referer': 'https://vidly.pro/', 'Accept': '*/*' } });
    const t = (api.t || '').trim();
    row(`D3 relay api ${provider}`, { ms: api.ms, status: api.status, bytes: api.bytes, startsV1: t.startsWith('v1.'), head: t.slice(0, 40) });
    if (t.startsWith('v1.')) {
      // prove the unseal works on the relayed payload using the repo engine
      const { unseal } = await import('/home/z/my-project/phoenix-analysis/src/nuvio/vidly.cjs');
      try {
        const payload = unseal(t);
        row(`D3b relay api ${provider} unseal`, { provider: payload.provider, streams: Array.isArray(payload.streams) ? payload.streams.length : 0, firstQ: payload.streams && payload.streams[0] && payload.streams[0].quality });
      } catch (e) { row(`D3b relay api ${provider} unseal`, { err: String(e.message || e).slice(0, 90) }); }
    }
  }
}

// D4: rate-limit shape — 8 sequential fast dials (the fan-out pattern), count outcomes
const outcomes = [];
for (let i = 0; i < 8; i++) {
  const r = await relayGet('https://vidly.pro/tv/1399/1/1', { timeout: 15000 });
  outcomes.push(`${r.status || 'ERR'}:${r.ms}`);
  if (r.status !== 200) { const b = (r.t || '').slice(0, 60).replace(/\s+/g, ' '); outcomes.push(`(${b})`); }
}
row('D4 8x sequential dial outcomes', outcomes.join(' | '));

// D5: backup relay candidates quick probe (ladder depth for the relay rung)
for (const [nm, mk] of [
  ['corsfix', (t) => `https://proxy.corsfix.com/?${t}`],
  ['codetabs retry', (t) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(t)}`],
  ['allorigins raw retry', (t) => `https://api.allorigins.win/raw?url=${encodeURIComponent(t)}`],
  ['thingproxy', (t) => `https://thingproxy.freeboard.io/fetch/${t}`],
]) {
  const t0 = Date.now();
  try {
    const r = await fetch(mk('https://vidly.pro/movie/27205'), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    const t = await r.text();
    row(`D5 ${nm}`, { ms: Date.now() - t0, status: r.status, bytes: t.length, sealed: /v1\.[A-Za-z0-9_\-]{20,}/.test(t) });
  } catch (e) { row(`D5 ${nm}`, { err: String(e.message || e).slice(0, 80) }); }
}
console.log('\nDONE Round D');
