// Task 117 — local mangle matrix v2: hex segments must survive case
// normalization; z segments still decode (legacy installs); trailing slash
// tolerated; /stream end-to-end formatted through the h-segment.
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';

const BASE = 'http://localhost:7100';
let pass = 0, fail = 0;
function check(label, cond, extra = '') {
  if (cond) { pass++; console.log(`  PASS  ${label}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL  ${label}${extra ? ' — ' + extra : ''}`); }
}

function buildConfig() {
  const config = {};
  for (const id of ['vidlink2', 'videasy']) config[`source_${id}`] = 'on';
  for (const r of [2160, 1080]) config[`res_${r}`] = 'on';
  config.formatter_name = 'ZTEST·{stream.source}';
  config.formatter_description = 'ZDESC|{stream.title}';
  return config;
}
const json = JSON.stringify(buildConfig());
const expectedFp = createHash('sha1').update(json).digest('hex').slice(0, 6);

const deflated = zlib.deflateRawSync(Buffer.from(json, 'utf8'));
const hex = 'h' + deflated.toString('hex');
const zSeg = 'z' + deflated.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
console.log(`h-segment len=${hex.length} (z was ${zSeg.length}), fp=${expectedFp}\n`);

async function manifestDesc(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    return String(j.description || '');
  } catch (e) { return `ERR:${String(e.message).slice(0, 50)}`; }
}

const fpIn = (d) => d.includes(expectedFp);

check('h-segment intact decodes', fpIn(await manifestDesc(`${BASE}/${hex}/manifest.json`)));
check('h-segment LOWERCASED decodes', fpIn(await manifestDesc(`${BASE}/${hex.toLowerCase()}/manifest.json`)));
check('h-segment UPPERCASED decodes', fpIn(await manifestDesc(`${BASE}/${hex.toUpperCase()}/manifest.json`)));
check('h-segment with trailing slash decodes', fpIn(await manifestDesc(`${BASE}/${hex}/manifest.json/`)));
check('z legacy segment still decodes', fpIn(await manifestDesc(`${BASE}/${zSeg}/manifest.json`)));
check('plain JSON segment still decodes', fpIn(await manifestDesc(`${BASE}/${encodeURIComponent(json)}/manifest.json`)));

// /stream end-to-end through the h-segment (case-damaged too)
async function streamNames(segStr) {
  const r = await fetch(`${BASE}/${segStr}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(70000) });
  const j = await r.json().catch(() => ({ streams: [] }));
  return j.streams || [];
}
const s = await streamNames(hex);
check('h-segment /stream returns cards', s.length > 0, `${s.length} cards`);
check('h-segment /stream cards formatted', s.length > 0 && s.every(x => String(x.name).includes('ZTEST')));
const sLc = await streamNames(hex.toLowerCase());
check('LOWERCASED h-segment /stream formatted (case damage neutralized)', sLc.length > 0 && sLc.every(x => String(x.name).includes('ZTEST')), `${sLc.length} cards`);

console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
