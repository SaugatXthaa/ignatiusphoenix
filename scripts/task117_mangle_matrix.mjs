// Task 117 — which client-side URL mangling classes silently kill the
// configured install (decode fails → native cards → "formats not showing")?
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';

function buildConfig() {
  const config = {};
  for (const id of ['nxsha', 'moviesdrivev2', 'videasy', 'vidlink2']) config[`source_${id}`] = 'on';
  for (const r of [2160, 1080, 720]) config[`res_${r}`] = 'on';
  config.formatter_name = 'ZTEST·{stream.source}';
  config.formatter_description = 'ZDESC|{stream.title}';
  return config;
}
function zSegment(json) {
  const d = zlib.deflateRawSync(Buffer.from(json, 'utf8'));
  return 'z' + d.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const json = JSON.stringify(buildConfig());
const seg = zSegment(json);
const expectedFp = createHash('sha1').update(json).digest('hex').slice(0, 6);
console.log(`segment len=${seg.length}, expected fingerprint=${expectedFp}\n`);

async function probe(label, url) {
  try {
    const r = await fetch(`${url}`, { signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => ({}));
    const desc = String(j.description || '');
    const ok = desc.includes(expectedFp);
    console.log(`${ok ? 'SURVIVES ' : 'KILLED   '} ${label}`);
    if (!ok) console.log(`         desc=${desc.slice(0, 90)}`);
  } catch (e) {
    console.log(`ERROR     ${label} — ${String(e.message).slice(0, 60)}`);
  }
}

// 1. intact
await probe('intact z-segment', `${BASE}/${seg}/manifest.json`);
// 2. lowercased segment (iOS paste / URL normalization class)
await probe('LOWERCASED segment', `${BASE}/${seg.toLowerCase()}/manifest.json`);
// 3. uppercased segment
await probe('UPPERCASED segment', `${BASE}/${seg.toUpperCase()}/manifest.json`);
// 4. percent-encoded z (client double-encodes the segment)
await probe('percent-encoded segment', `${BASE}/${encodeURIComponent(seg)}/manifest.json`);
// 5. '+' style base64 leftover (if a client converts -_ back to +/)
const alt = seg.slice(1).replace(/-/g, '+').replace(/_/g, '/');
await probe('base64 +/ chars restored', `${BASE}/z${encodeURIComponent(alt)}/manifest.json`);
// 6. trailing slash
await probe('trailing slash', `${BASE}/${seg}/manifest.json/`);
// 7. plain JSON segment (fallback path) — lowercased
const plain = encodeURIComponent(json);
await probe('plain segment LOWERCASED', `${BASE}/${plain.toLowerCase()}/manifest.json`);
// 8. plain JSON segment intact
await probe('plain segment intact', `${BASE}/${plain}/manifest.json`);
