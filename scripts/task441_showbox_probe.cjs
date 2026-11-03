#!/usr/bin/env node
// Task 441: probe showbox.filmu.in Videasy scrape with the module's own key.
// The key constant is read from filmu.cjs and used SILENTLY (never printed).
const fs = require('fs');
const src = fs.readFileSync('/home/z/my-project/phoenix-analysis/src/nuvio/filmu.cjs', 'utf8');
// find likely base64-ish key constants near "x-api-key" mention
const cands = (src.match(/['"]([A-Za-z0-9+/=]{32,90})['"]/g) || []).map(s => s.slice(1, -1));
const uniq = [...new Set(cands)];
console.log('candidate key constants in module:', uniq.length);
(async () => {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const url = 'https://showbox.filmu.in/scrape/Videasy/movie/tt4154796';
  let i = 0;
  for (const key of uniq.slice(0, 4)) {
    i++;
    try {
      const r = await fetch(url, { headers: { 'x-api-key': key, 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      const t = await r.text();
      console.log(`try${i}: status=${r.status} len=${t.length} head=${t.slice(0, 140).replace(/\s+/g, ' ')}`);
      if (r.status === 200 && t.length > 200) { console.log(`try${i}: KEY WORKS (index ${i - 1})`); break; }
    } catch (e) { console.log(`try${i}: ERR ${e.message}`); }
  }
  // Also probe filmu embed singularity endpoints (module's other pool)
  for (const u of ['https://embed.filmu.in/api/singularity-movie?id=4154796']) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA, Referer: 'https://embed.filmu.in/', Origin: 'https://embed.filmu.in' }, signal: AbortSignal.timeout(15000) });
      const t = await r.text();
      console.log(`embed: status=${r.status} len=${t.length} head=${t.slice(0, 120).replace(/\s+/g, ' ')}`);
    } catch (e) { console.log(`embed: ERR ${e.message}`); }
  }
})();
