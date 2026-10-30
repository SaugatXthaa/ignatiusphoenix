#!/usr/bin/env node
// Task 190r — full-chunk hunt for the nxsha API helper (the code that builds
// api/servers requests and decrypts _hash). Site is Next.js now.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const fs = require('fs');

(async () => {
  const home = await (await fetch('https://nxsha.space/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })).text();
  const scripts = [...home.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
  console.log(`${scripts.length} scripts on home`);
  let found = [];
  for (const src of scripts) {
    const url = src.startsWith('http') ? src : `https://nxsha.space${src.startsWith('/') ? src : '/' + src}`;
    try {
      const rr = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (rr.status !== 200) continue;
      const js = await rr.text();
      fs.writeFileSync('/tmp/nxsha_' + require('path').basename(url).replace(/[^a-z0-9._-]/gi, '_'), js);
      const marks = [];
      for (const pat of ['_hash', 'api/servers', 'api/subtitles', 'api/sources', 'AES', 'CryptoJS', 'decrypt', 'api/init', 'snatchToken', 'loadSVs']) {
        if (js.includes(pat)) marks.push(pat);
      }
      if (marks.length) { found.push([url, js.length, marks]); console.log(`${require('path').basename(url)} ${js.length}B → ${marks.join(', ')}`); }
      // Next.js build manifest trick: chunk list is also in the HTML
    } catch (e) { console.log(`${src}: ERR ${e?.message}`); }
  }
  if (!found.length) {
    console.log('\nno API helper in home chunks — pulling build manifest');
    const m = home.match(/\/_next\/static\/[^"']+\/_buildManifest\.js/);
    if (m) {
      const js = await (await fetch('https://nxsha.space' + m[0], { headers: { 'User-Agent': UA } })).text();
      const more = [...new Set([...js.matchAll(/\/_next\/static\/chunks\/[a-z0-9_]+\.js/g)].map(x => x[0]))];
      console.log(`${more.length} additional chunks in manifest`);
      for (const path of more.slice(0, 60)) {
        try {
          const rr = await fetch('https://nxsha.space' + path, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
          if (rr.status !== 200) continue;
          const js2 = await rr.text();
          const marks = [];
          for (const pat of ['_hash', 'api/servers', 'api/subtitles', 'AES', 'CryptoJS', 'decrypt']) if (js2.includes(pat)) marks.push(pat);
          if (marks.length) { fs.writeFileSync('/tmp/nxsha_' + require('path').basename(path), js2); console.log(`${path} ${js2.length}B → ${marks.join(', ')}`); }
        } catch {}
      }
    }
  }
  process.exit(0);
})();
