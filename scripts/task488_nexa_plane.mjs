// Task 488: run the VENDORED nexa runtime from the SANDBOX ip — plan Iron Man,
// POST envelopes to providers.nexa.mov/v1/playlist, open() the answers.
// Answers the decisive question: does nexa serve the "nexa-banned" placeholder
// to every client (stale runtime/envelope problem) or only to Render's ip?
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('.', import.meta.url).pathname.replace(/scripts\/$/, '');
const mod = await import(pathToFileURL(root + 'src/vendor/nexa/sources.mjs').href);
const wasm = fs.readFileSync(root + 'src/vendor/nexa/sources.9f518ad2.wasm');
const inst = await mod.default({ wasmBinary: wasm });
console.log('vendored configVersion:', inst.configVersion?.());

const q = { platform: 'tmdb', id: '1726', title: 'Iron Man (2008)' };
let entries;
try { entries = inst.plan(q); } catch (e) { console.log('plan() threw:', e.message); process.exit(0); }
console.log('planned servers:', entries.map((e) => e.codename).join(', '));

const HEADER_SETS = {
  bare: { 'content-type': 'application/octet-stream' },
  browser: {
    'content-type': 'application/octet-stream',
    'origin': 'https://nexa.mov',
    'referer': 'https://nexa.mov/',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'accept': '*/*',
  },
};

for (const [label, headers] of Object.entries(HEADER_SETS)) {
  console.log(`\n--- header variant: ${label} ---`);
  for (const e of entries) {
    try {
      const t0 = Date.now();
      const res = await fetch('https://providers.nexa.mov/v1/playlist', {
        method: 'POST', headers, body: e.envelope, signal: AbortSignal.timeout(9000),
      });
      const ms = Date.now() - t0;
      if (res.status !== 200) { console.log(`  ${e.codename}: HTTP ${res.status} (${ms}ms)`); continue; }
      const buf = new Uint8Array(await res.arrayBuffer());
      let out = null;
      try { out = inst.open(e.codename, buf); } catch (err) { console.log(`  ${e.codename}: 200 but open() threw: ${err.message}`); continue; }
      const u = out?.url || '';
      const banned = /nexa-banned/.test(u);
      console.log(`  ${e.codename}: 200 (${ms}ms) format=${out?.format || '?'} banned=${banned} url=${u.slice(0, 100)}`);
    } catch (err) {
      console.log(`  ${e.codename}: ERR ${err.message}`);
    }
  }
}
