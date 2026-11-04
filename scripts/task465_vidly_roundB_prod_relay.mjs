#!/usr/bin/env node
// Task 465 Round B — measure vidly.pro + relay candidates FROM Render egress.
// Uses the prod /debug/rawfetch oracle (guarded, capped). Also sandbox relay
// baselines for comparison.
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';

async function rawfetch(url, extra = '') {
  const u = `${PROD}/debug/rawfetch?url=${encodeURIComponent(url)}&maxbytes=65536${extra}`;
  const t0 = Date.now();
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(40000) });
    const j = await r.json();
    return { ms: Date.now() - t0, status: j.status, url: j.url, len: j.length ?? j.bodyLength, head: String(j.body || '').slice(0, 160).replace(/\s+/g, ' '), server: j.headers && (j.headers['server'] || j.headers['cf-ray'] || ''), ct: j.headers && j.headers['content-type'] };
  } catch (e) { return { ms: Date.now() - t0, err: String(e.message || e).slice(0, 100) }; }
}

const rows = [];
function row(name, v) { const s = JSON.stringify(v); rows.push(`${name.padEnd(52)} ${s}`); console.log(`${name.padEnd(52)} ${s}`); }

const EMBED = 'https://vidly.pro/movie/27205';

// B1: direct embed from Render (expect the 403; capture its exact shape)
row('B1 prod rawfetch vidly.pro embed', await rawfetch(EMBED));
// B2: direct API surface from Render (no token — edge answer still discriminates 403-lock vs app-404)
row('B2 prod rawfetch vidly.pro/api', await rawfetch('https://vidly.pro/api/sources?kind=movie&provider=edge&t=x&tmdb=27205'));
// B3: root
row('B3 prod rawfetch vidly.pro root', await rawfetch('https://vidly.pro/'));

// B4: relays FROM Render (each should ride the relay's own egress IP)
const relays = [
  ['allorigins', (t) => `https://api.allorigins.win/raw?url=${encodeURIComponent(t)}`],
  ['codetabs', (t) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(t)}`],
  ['corsproxy.io', (t) => `https://api.corsproxy.io/?url=${encodeURIComponent(t)}`],
  ['cors.workers.dev', (t) => `https://test.cors.workers.dev/?${t}`],
];
for (const [name, mk] of relays) {
  row(`B4 ${name} → vidly embed FROM PROD`, await rawfetch(mk(EMBED)));
}

// B5: sandbox relay baselines (payload survives the relay body?)
console.log('\n-- sandbox relay baselines --');
for (const [name, mk] of relays) {
  const t0 = Date.now();
  try {
    const r = await fetch(mk(EMBED), { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' }, signal: AbortSignal.timeout(25000) });
    const txt = await r.text();
    const hasFlight = txt.includes('__next_f');
    const hasSealed = /v1\.[A-Za-z0-9_\-]{20,}/.test(txt);
    row(`B5 ${name} sandbox`, { ms: Date.now() - t0, status: r.status, bytes: txt.length, flight: hasFlight, sealed: hasSealed });
  } catch (e) { row(`B5 ${name} sandbox`, { ms: Date.now() - t0, err: String(e.message || e).slice(0, 90) }); }
}
console.log('\nDONE Round B');
