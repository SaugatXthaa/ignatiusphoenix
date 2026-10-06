#!/usr/bin/env node
// Task 190p — raw nxsha API payload dump: apiGet('/api/servers') returns a
// payload without a servers array. Decrypt + inspect the actual shape.
const path = require('path');
const mod = require('../src/nuvio/nxsha.cjs');

(async () => {
  // internals for encode/decode
  const keys = Object.keys(mod);
  console.log('exports:', keys.join(', '));
  const { encodeData, decodeData } = mod;

  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  for (const [label, q] of [
    ['servers(Frieren)', { tmdbId: '209867', imdb_id: '', type: 'tv', season: '1', episode: '1' }],
    ['servers(Inception)', { tmdbId: '27205', imdb_id: '', type: 'movie', season: '', episode: '' }],
  ]) {
    try {
      const enc = encodeData(q);
      const url = `https://nxsha.space/api/servers?q=${encodeURIComponent(enc)}`;
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      const text = await r.text();
      console.log(`\n[${label}] HTTP ${r.status} ${text.length}B`);
      let j = null;
      try { j = JSON.parse(text); } catch { console.log('non-JSON:', text.slice(0, 150)); continue; }
      const dec = decodeData(j?._hash);
      console.log('decrypted:', JSON.stringify(dec)?.slice(0, 500));
      if (dec?.servers) console.log('servers:', dec.servers.length, 'first:', JSON.stringify(dec.servers[0]).slice(0, 200));
    } catch (e) { console.log(`[${label}] ERR`, e?.message); }
  }
  process.exit(0);
})();
