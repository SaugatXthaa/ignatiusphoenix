// Task 288e — POST-capable relay probes for the mapple.fun API
const BASE = 'https://mapple.fun';

const relays = [
  { name: 'cors.workers.dev', wrap: (u) => `https://test.cors.workers.dev/?${u}` },
  { name: 'cors.lol', wrap: (u) => `https://api.cors.lol/?url=${encodeURIComponent(u)}` },
  { name: 'corsfix', wrap: (u) => `https://proxy.corsfix.com/?${u}` },
  { name: 'whateverorigin', wrap: (u) => `http://www.whateverorigin.org/get?url=${encodeURIComponent(u)}` },
];

for (const relay of relays) {
  try {
    const t0 = Date.now();
    const r = await fetch(relay.wrap(`${BASE}/api/request-token`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Origin': BASE, 'Referer': `${BASE}/movie/27205` },
      body: '', signal: AbortSignal.timeout(15000),
    });
    const body = (await r.text()).slice(0, 200).replace(/\s+/g, ' ');
    const isChallenge = /just a moment|attention required/i.test(body);
    console.log(`${relay.name}: ${r.status} in ${Date.now() - t0}ms challenge=${isChallenge} body=${body.slice(0, 120)}`);
  } catch (e) {
    console.log(`${relay.name}: ERR ${e.message.slice(0, 100)}`);
  }
}

// Render rawfetch with the exact headers the API needs (status-level check of the challenge type)
const r2 = await fetch('https://ignatiusphoenix-r82q.onrender.com/debug/rawfetch?url=' + encodeURIComponent(`${BASE}/api/request-token`) + '&maxbytes=512', { signal: AbortSignal.timeout(60000) }).catch(e => null);
if (r2) {
  const j = await r2.json().catch(() => null);
  console.log(`\nrender rawfetch request-token: ${j ? j.status : '?'}`);
  if (j?.head) console.log(`  head: ${j.head.slice(0, 150).replace(/\s+/g, ' ')}`);
}
