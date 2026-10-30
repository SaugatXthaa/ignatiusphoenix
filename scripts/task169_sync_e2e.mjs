// Task 169 E2E: "Save modified" must sync WITHOUT reinstalling the addon.
//
// Chain under test (exactly what the configure page does when the user edits
// an applied saved format — every keystroke autosyncs):
//   1. POST /api/config/<sync_id>  ← the page's debounced autosync POST,
//      carrying the MODIFIED formatter_name / formatter_description.
//   2. GET /<segment>/stream/movie/<id>.json with the SAME sync_id embedded
//      in the segment ← what the ALREADY-INSTALLED addon requests.
//      Config-sync middleware: store HIT → the snapshot REPLACES the config
//      (Task 133) → the modified formatter renders every stream name.
//   3. GET /api/config/<sync_id> round-trips the stored snapshot.
//
// Pass = every stream name carries the marker template output.

import zlib from 'zlib';

const BASE = process.env.BASE || 'http://127.0.0.1:7000';
const SYNC_ID = 'task169sync001';
const MOVIE = 'tt1375666'; // Inception

const config = {
  sync_id: SYNC_ID,
  source_cinewave: 'on',
  res_2160: 'on', res_1440: 'on', res_1080: 'on', res_720: 'on', res_480: 'on',
  max_timeout: '15',
  // MODIFIED formatter templates — distinctive markers, real placeholders.
  formatter_name: 'TASK169 {stream.resolution}',
  formatter_description: 'SYNC169 · {stream.title}',
};

const seg = 'z' + zlib.deflateRawSync(Buffer.from(JSON.stringify(config)))
  .toString('base64').replace(/\+/g, '-').replace(/\//g, '_');

let pass = 0, fail = 0;
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

// 1. autosync POST
const post = await fetch(`${BASE}/api/config/${SYNC_ID}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(config),
});
check('autosync POST accepted', post.ok, `HTTP ${post.status}`);

// 2. store round-trip
const got = await (await fetch(`${BASE}/api/config/${SYNC_ID}`)).json().catch(() => null);
const stored = got?.config || got;
check('store round-trips the modified formatter', !!stored && stored.formatter_name === config.formatter_name && stored.formatter_description === config.formatter_description, JSON.stringify(stored?.formatter_name || got).slice(0, 80));

// 3. the installed addon's next stream request — store hit applies the snapshot
const url = `${BASE}/${encodeURIComponent(seg)}/stream/movie/${MOVIE}.json`;
console.log(`probing configured install (Inception, store-hit path)...`);
const t0 = Date.now();
const r = await fetch(url, { headers: { accept: 'application/json' } });
const j = await r.json().catch(() => null);
const dt = ((Date.now() - t0) / 1000).toFixed(1);
const streams = Array.isArray(j?.streams) ? j.streams : [];
check(`stream response arrived (HTTP ${r.status}, ${streams.length} cards, ${dt}s)`, r.ok && streams.length > 0);
const names = streams.map((s) => String(s?.name || s?.title || ''));
const marked = names.filter((n) => n.includes('TASK169'));
check(`modified name template rendered on ALL cards (${marked.length}/${names.length})`, streams.length > 0 && marked.length === names.length, marked.length ? `e.g. ${marked[0].slice(0, 70)}` : 'no marked names');
const descs = streams.map((s) => String(s?.title ?? s?.description ?? '')); // Stremio protocol: the description line rides `title`
const markedDesc = descs.filter((d) => d.includes('SYNC169'));
check(`modified description template rendered (${markedDesc.length}/${descs.length})`, streams.length > 0 && markedDesc.length === descs.length);
const withRes = names.filter((n) => /\d{3,4}p/.test(n));
check(`{stream.resolution} placeholder rendered (not literal)`, withRes.length === names.length, `e.g. ${names[0]?.slice(0, 60)}`);
const one = streams[0] ? { name: streams[0].name, title: streams[0].title } : null;
console.log('  sample card:', JSON.stringify(one)?.slice(0, 220));

// 4. control — the SAME install requested WITHOUT the store entry's formatter
//    must NOT be used here (snapshot REPLACE semantics): a no-config request
//    renders native cards (no marker).
const bare = await fetch(`${BASE}/stream/movie/${MOVIE}.json?source_cinewave=on`, { headers: { accept: 'application/json' } }).then((x) => x.json()).catch(() => null);
const bareNames = (Array.isArray(bare?.streams) ? bare.streams : []).map((s) => String(s?.name || ''));
check('no-config request stays native (marker absent) — REPLACE semantics hold', bareNames.length > 0 && bareNames.every((n) => !n.includes('TASK169')), `${bareNames.length} native cards`);

console.log(`\n=== RESULT: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
