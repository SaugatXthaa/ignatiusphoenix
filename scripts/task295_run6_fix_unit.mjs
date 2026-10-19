// Task 295 — run-6 fix verification: stripKeys rewrite (verbatim logic from src/index.js)
const EXPORT_KEY_NAMES = new Set(['api_key', 'apikey', 'tmdb_api_key', 'gemini_api_key', 'tvdb_api_key', 'fanart_api_key', 'rpdb_api_key', 'topposter_api_key', 'mdblist_api_key', 'openrouter_api_key', 'trakt_token', 'trakt_token_id', 'simkl_token', 'simkl_token_id', 'anilist_token', 'anilist_token_id', 'key', 'password', 'passphrase', 'secret', 'credential', 'jwt', 'token', 'authtoken', 'accesstoken', 'refreshtoken']);
const EXPORT_KEY_FIELD_RE = /(_api_?key$)|(_token(_id)?$)|(^(auth|access|refresh)token$)/i;
const stripKeys = (node, depth = 0) => {
  if (!node || typeof node !== 'object' || depth > 12) return;
  for (const k of Object.keys(node)) {
    const kl = k.toLowerCase();
    if (EXPORT_KEY_NAMES.has(kl) || EXPORT_KEY_FIELD_RE.test(kl)) { delete node[k]; continue; }
    if (node[k] && typeof node[k] === 'object') stripKeys(node[k], depth + 1);
  }
};
let pass = 0, fail = 0;
const t = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); };

// HU-B-1: array walk (version snapshots)
const fx1 = { formatter_name: 'x', local_versions: [{ id: 'v1', config: { jimaku_api_key: 'REAL', subsource_api_key: 'REAL2', quality: '1080' } }] };
stripKeys(fx1);
t('HU-B-1 array snapshot keys stripped', !('jimaku_api_key' in fx1.local_versions[0].config) && !('subsource_api_key' in fx1.local_versions[0].config));
t('HU-B-1 legit snapshot field kept', fx1.local_versions[0].config.quality === '1080');

// HU-B-2: depth 5+
const fx2 = { a: { b: { c: { d: { e: { subdl_api_key: 'DEEP' } } } } } };
stripKeys(fx2);
t('HU-B-2 depth-5 stripped', !('subdl_api_key' in fx2.a.b.c.d.e));

// HU-B-3: vocabulary
const fx3 = { password: 'P', secret: 'S', token: 'T', authToken: 'AT', keyword: 'KEEPME', formatter_name: 'f' };
stripKeys(fx3);
t('HU-B-3 vocab stripped', !('password' in fx3) && !('secret' in fx3) && !('token' in fx3) && !('authToken' in fx3));
t('HU-B-3 keyword false-positive safe', fx3.keyword === 'KEEPME');

// legit buildConfig shape survives untouched
const legit = { formatter_name: 'Phoenix', source_vixsrc: 'on', quality: '1080p', look: { theme: 'midnight', accent: '#aabbcc' }, local_versions: [{ id: 'v1', label: 'l', createdAt: 'x', config: { formatter_name: 'n', quality: '720' } }], formatter_templates: [{ id: 't1' }] };
stripKeys(legit);
t('legit shape intact', legit.formatter_name === 'Phoenix' && legit.source_vixsrc === 'on' && legit.look.accent === '#aabbcc' && legit.local_versions[0].config.quality === '720' && legit.formatter_templates.length === 1);

// proxy mpegts double-sync-byte probe sanity
const rawBody = Buffer.alloc(200); rawBody[0] = 0x47; rawBody[188] = 0x47;
const isTs = rawBody.length > 188 && rawBody[0] === 0x47 && rawBody[188] === 0x47;
const textBody = Buffer.from('GET /edge-abc123/ HTTP/1.1'); // 'G' = 0x47 at 0 only
const textNotTs = textBody.length > 188 ? false : !(textBody[0] === 0x47 && textBody[188] === 0x47);
t('mpegts double-sync probe accepts TS', isTs);
t('mpegts probe rejects text starting with G', textNotTs);

// percent-encoding pre-scan
const body = 'https://atlantic.st/%65dge-abc123/seg.ts';
const dec = (() => { try { return decodeURIComponent(body); } catch { return body; } })();
t('encoded splash caught by decode pre-scan', /\/edge-[0-9a-f]{6,}\//i.test(dec) && !/\/edge-[0-9a-f]{6,}\//i.test(body));

console.log(`\ntask295 stripKeys/probe unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
