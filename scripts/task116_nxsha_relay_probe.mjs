// Task 116 — probe candidate mirror rungs for nxsha from PROD egress.
// What matters per candidate: (hop1) prod → relay reachable, (hop2) relay egress → nxsha.space NOT CF-blocked.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com/debug/rawfetch?url=';
const TARGET = 'https://nxsha.space/';

const CANDIDATES = [
  ['cfworker-test-cors', 'https://test.cors.workers.dev/?https://nxsha.space/'],
  ['cors-lol', 'https://api.cors.lol/?url=' + encodeURIComponent(TARGET)],
  ['corsfix', 'https://proxy.corsfix.com/?' + TARGET],
  ['cors-eu', 'https://cors.eu.org/' + TARGET],
  ['thingproxy', 'https://thingproxy.freeboard.io/fetch/' + TARGET],
  ['yacdn', 'https://yacdn.org/proxy/' + TARGET],
  ['allorigins-json', 'https://api.allorigins.win/raw?url=' + encodeURIComponent(TARGET)],
  ['jina-reader', 'https://r.jina.ai/' + TARGET],
];

for (const [name, relayUrl] of CANDIDATES) {
  try {
    const t0 = Date.now();
    const res = await fetch(PROD + encodeURIComponent(relayUrl), { signal: AbortSignal.timeout(45000) });
    const ms = Date.now() - t0;
    const j = await res.json().catch(() => ({}));
    const body = String(j.head || '');
    const isCFBlock = /Just a moment|attention required|cf-error|Checking your browser/i.test(body);
    const head = body.slice(0, 80).replace(/\s+/g, ' ');
    console.log(`${name.padEnd(18)} status=${j.status} ${j.durationMs}ms bytes=${j.bytes} cfblock=${isCFBlock ? 'YES' : 'no'} ${j.error ? 'err=' + String(j.error).slice(0, 40) : ''} | ${head}`);
  } catch (e) {
    console.log(`${name.padEnd(18)} ERR ${String(e.message).slice(0, 80)}`);
  }
}
