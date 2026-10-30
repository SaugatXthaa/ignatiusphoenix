// Task 286 follow-up — decode track refs from the account-segment /subtitles
// response and count per provider. Answers: with the user's REAL SubDL key
// saved on an account, does SubDL actually contribute tracks?
import { createRequire } from 'node:module';
const require_ = createRequire(import.meta.url);
// Pull the decoder straight out of the deployed module graph via the repo's
// own build (server source of truth).
const BASE = process.argv[2] || 'https://ignatiusphoenix-r82q.onrender.com';
const UUID = process.argv[3];
if (!UUID) { console.error('usage: node task286_key_flow_probe2.mjs [base] <uuid>'); process.exit(1); }

const res = await fetch(`${BASE}/${UUID}/subtitles/movie/tt1375666.json`);
const subs = await res.json().catch(() => null);
const dbg = res.headers.get('x-phoenix-subs-debug') || '';
console.log(`HTTP ${res.status}; debug: ${dbg}`);
const tracks = Array.isArray(subs?.subtitles) ? subs.subtitles : [];
console.log(`tracks: ${tracks.length}`);

// Decode the b64url ref embedded in each /subtitle-file/<ref>.vtt URL.
function decodeRef(url) {
  try {
    const m = String(url).match(/\/subtitle-file\/([^/?#]+?)(?:\.vtt)?(?:[?#].*)?$/);
    if (!m) return null;
    let b = m[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    return JSON.parse(Buffer.from(b, 'base64url').toString('utf8'));
  } catch { return null; }
}
const byProvider = {};
const keyedDetail = [];
for (const t of tracks) {
  const ref = decodeRef(t.url);
  const p = ref?.p || 'unknown';
  byProvider[p] = (byProvider[p] || 0) + 1;
  if (['subsource', 'subdl', 'wyzie', 'jimaku'].includes(p)) {
    keyedDetail.push({ p, lang: t.lang, langName: t.langName, label: t.label, dual: t.dual, ref: { ...ref, k: ref?.k ? '<tok>' : undefined } });
  }
}
console.log('byProvider:', JSON.stringify(byProvider));
console.log('keyed tracks:', keyedDetail.length);
for (const d of keyedDetail.slice(0, 12)) console.log('  ', JSON.stringify(d));
// Languages breakdown for keyed providers
const keyedLangs = {};
for (const d of keyedDetail) keyedLangs[`${d.p}:${d.lang}`] = (keyedLangs[`${d.p}:${d.lang}`] || 0) + 1;
console.log('keyed lang map:', JSON.stringify(keyedLangs));
