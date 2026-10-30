// Task 255 — local E2E through the FIXED module (resolveGofile, real chain).
const path = require('node:path');
const kat = require(path.join(process.cwd(), 'src/nuvio/katdrama.cjs'));
const fs = require('node:fs');
const CODE = fs.readFileSync('/home/z/my-project/scripts/task255_out/e2e_code.txt', 'utf8').trim();
(async () => {
  for (let i = 1; i <= 3; i++) {
    const t0 = Date.now();
    const link = await kat.resolveGofile(CODE).catch((e) => { console.log('resolve threw:', e.message); return null; });
    console.log(`[attempt ${i}] ${((Date.now() - t0) / 1000).toFixed(1)}s → link: ${link ? String(link).slice(0, 110) : '(null)'}`);
    if (link) {
      console.log('SUCCESS — resolving works through the fixed module');
      // HEAD the link to prove playability (content-type + size)
      break;
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  console.log('--- transport log (last 12):');
  for (const l of kat.getTransportLog().slice(-12)) console.log('  ', l);
})().catch((e) => { console.error('crash', e); process.exit(1); });
