#!/usr/bin/env node
// Task 190q — nxsha key-drift diagnosis: the _hash no longer decrypts with the
// Task 112 static key. Pull the site's own bundle and locate the CURRENT key.
const CryptoJS = require('crypto-js');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const OLD_KEY = String.fromCharCode(83, 56, 120, 33, 74, 107, 52, 90, 80, 49, 117, 71, 56, 36, 109, 121);

function b64url(x) { let s = String(x).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return s; }
function tryKey(key, hash) {
  try {
    const pt = CryptoJS.AES.decrypt(b64url(hash), key).toString(CryptoJS.enc.Utf8);
    return pt || null;
  } catch { return null; }
}

(async () => {
  // 1. get a fresh _hash
  const { encodeData } = require('../src/nuvio/nxsha.cjs');
  const q = encodeURIComponent(encodeData({ tmdbId: '27205', imdb_id: '', type: 'movie', season: '', episode: '' }));
  const r = await fetch(`https://nxsha.space/api/servers?q=${q}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  const hash = j?._hash || '';
  console.log(`payload: HTTP ${r.status} _hash ${hash.length}B head=${hash.slice(0, 24)}`);
  console.log('old key decrypts:', tryKey(OLD_KEY, hash) ? 'YES' : 'null');

  // 2. pull the site's own JS and hunt for AES.newKey patterns
  const html = await (await fetch('https://nxsha.space/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })).text();
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
  console.log('scripts:', scripts.join(' | ').slice(0, 300));
  for (const src of scripts) {
    const url = src.startsWith('http') ? src : `https://nxsha.space${src.startsWith('/') ? src : '/' + src}`;
    try {
      const rr = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      if (rr.status !== 200) continue;
      const js = await rr.text();
      // common patterns: AES.encrypt(x, 'KEY') / newKey / secret strings
      const hits = [];
      for (const m of js.matchAll(/AES\.encrypt\([^,]+,\s*['"]([^'"]{8,32})['"]\)/g)) hits.push(m[1]);
      for (const m of js.matchAll(/AES\.decrypt\([^,]+,\s*['"]([^'"]{8,32})['"]\)/g)) hits.push(m[1]);
      // also bare 16-char string literals (typical key length)
      const bare = [...new Set([...js.matchAll(/['"]([A-Za-z0-9!@#$%^&*]{16})['"]/g)].map(m => m[1]))];
      console.log(`\n${src}: ${js.length}B, AES keys: ${[...new Set(hits)].join(', ') || 'none'}`);
      if (bare.length) console.log('  16-char literals:', bare.slice(0, 12).join(' | '));
      if (hits.length) {
        for (const k of [...new Set(hits)]) {
          const pt = tryKey(k, hash);
          console.log(`  try '${k}':`, pt ? 'DECRYPTS → ' + pt.slice(0, 120) : 'null');
        }
      }
    } catch (e) { console.log(`${src}: ERR ${e?.message}`); }
  }
  process.exit(0);
})();
