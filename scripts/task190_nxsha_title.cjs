#!/usr/bin/env node
// Task 190s — scan a TITLE detail page's chunks (the watch UI lives there and
// calls api/servers). Extract every chunk, find the decrypt + key.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function b64url(x) { let s = String(x).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return s; }

(async () => {
  const seen = new Set();
  const queue = ['https://nxsha.space/movie/1084244'];
  const chunks = [];
  for (const page of queue) {
    const html = await (await fetch(page, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) })).text();
    for (const m of html.matchAll(/\/_next\/static\/chunks\/[a-z0-9_]+\.js/g)) {
      const u = 'https://nxsha.space' + m[0];
      if (!seen.has(u)) { seen.add(u); chunks.push(u); }
    }
  }
  console.log(`${chunks.length} unique chunks`);
  for (const u of chunks) {
    try {
      const rr = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (rr.status !== 200) continue;
      const js = await rr.text();
      const marks = [];
      for (const pat of ['api/servers', 'api/subtitles', 'api/sources', '_hash', 'CryptoJS', 'AES', 'GkBdE', 'decrypt']) if (js.includes(pat)) marks.push(pat);
      if (marks.length) {
        fs.writeFileSync('/tmp/nxs_' + path.basename(u), js);
        console.log(`${path.basename(u)} ${js.length}B → ${marks.join(', ')}`);
      }
    } catch {}
  }
  process.exit(0);
})();
