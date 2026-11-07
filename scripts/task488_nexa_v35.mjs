// Task 488: fetch nexa runtime v35 from the site, instantiate it in the
// SANDBOX, plan Iron Man, POST envelopes bare AND browser-shaped, open().
// Decides: is the nexa-banned placeholder ip-based (sandbox gets real urls)
// or request-shape-based (sandbox also gets the placeholder)?
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const dir = '/tmp/nexa-v35';
fs.mkdirSync(dir, { recursive: true });
const H = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' };
const cfg = await (await fetch('https://providers.nexa.mov/v1/runtime.json', { headers: H })).json();
console.log('runtime.json:', JSON.stringify(cfg));
const [mjs, wasm] = await Promise.all([
  fetch('https://providers.nexa.mov' + cfg.moduleUrl, { headers: H }).then((r) => r.text()),
  fetch('https://providers.nexa.mov' + cfg.wasmUrl, { headers: H }).then((r) => r.arrayBuffer()),
]);
fs.writeFileSync(`${dir}/sources-${cfg.configVersion}.mjs`, mjs);
fs.writeFileSync(`${dir}/sources-${cfg.configVersion}.wasm`, Buffer.from(wasm));
const mod = await import(pathToFileURL(`${dir}/sources-${cfg.configVersion}.mjs`).href);
const inst = await mod.default({ wasmBinary: new Uint8Array(wasm) });
console.log('instantiated configVersion:', inst.configVersion?.());

const q = { platform: 'tmdb', id: '1726', title: 'Iron Man (2008)' };
const entries = inst.plan(q);
console.log('planned:', entries.map((e) => e.codename).join(', '));

const SETS = {
  bare: { 'content-type': 'application/octet-stream' },
  browser: {
    'content-type': 'application/octet-stream',
    'origin': 'https://nexa.mov',
    'referer': 'https://nexa.mov/',
    'user-agent': H['user-agent'],
    'accept': '*/*',
  },
};
for (const [label, headers] of Object.entries(SETS)) {
  console.log(`\n--- ${label} ---`);
  for (const e of entries) {
    try {
      const t0 = Date.now();
      const res = await fetch('https://providers.nexa.mov/v1/playlist', {
        method: 'POST', headers, body: e.envelope, signal: AbortSignal.timeout(9000),
      });
      const ms = Date.now() - t0;
      if (res.status !== 200) { console.log(`  ${e.codename}: HTTP ${res.status} (${ms}ms)`); continue; }
      const buf = new Uint8Array(await res.arrayBuffer());
      let out;
      try { out = inst.open(e.codename, buf); } catch (err) { console.log(`  ${e.codename}: open() threw: ${err.message}`); continue; }
      const u = out?.url || '';
      console.log(`  ${e.codename}: 200 (${ms}ms) format=${out?.format || '?'} banned=${/nexa-banned/.test(u)} url=${u.slice(0, 110)}`);
    } catch (err) { console.log(`  ${e.codename}: ERR ${err.message}`); }
  }
}
