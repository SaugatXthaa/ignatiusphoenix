// Task 138 prod verify — live Render checks for the token-preview fix and
// the bigger Name/Description boxes.
//  S1. v=128 assets serve (Task 138 marker strings present in configure.js)
//  S2. built-in editor samples carry the real-metadata fields (preview via
//      /api/formatter-preview with NO samples key → FORMATTER_SAMPLES path)
//  S3. size/duration bitrate fallback works on the live engine
//  S4. health / manifest / configure page all 200
import { setTimeout as sleep } from 'node:timers/promises';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const t = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${String(extra).slice(0, 300)}`); }
};

const j = async (path, opts) => (await fetch(BASE + path, opts)).json();
const txt = async (path) => (await fetch(BASE + path)).text();

console.log('S1. v=128 assets');
const js = await txt('/public/configure.js?v=128');
t('configure.js v=128 serves', js.length > 50000, js.length);
t('Task 138 sample enrichment present', js.includes("bitDepth: '10-bit', specialTags: 'IMAX'") || js.includes('Task 138'), js.length);
t('scenario movie facts present', js.includes('specialTags: "PROPER"') && js.includes('subSource: "HubCloud"'));
t('Stream-tab new inputs present', js.includes('"Bit depth"') && js.includes('"Special tags"') && js.includes('"Resolution label"') && js.includes('"Sub-source"'));
t('name textarea rows=8', /rows: 8, spellCheck: false, placeholder: "Enter a template for the stream name"/.test(js));
t('description textarea rows=10', /rows: 10, spellCheck: false, placeholder: "Enter a template for the stream description"/.test(js));
const html = await txt('/configure');
// Task 136: version-agnostic — assert the HTML references SOME versioned
// bundle and that exact bundle serves (pinned numbers go stale every bump).
const ref = html.match(/configure\.js\?v=(\d+)/)?.[1];
const bundleOk = ref ? (await fetch(`${BASE}/public/configure.js?v=${ref}`)).ok : false;
t(`configure.html references a serving versioned bundle (v=${ref})`, !!ref && bundleOk, html.match(/configure\.js\?v=\d+/)?.[0]);

console.log('S2. editor samples render the new tokens (built-in samples path)');
const ed = await j('/api/formatter-preview', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'N {stream.bitDepth}|{stream.specialTags}|{stream.resolutionLabel}|{stream.subSource}|{stream.bitrateMbps}',
    description: '{stream.title}',
  }),
});
t('editor preview ok with 4 samples', ed?.ok === true && ed.samples?.length === 4, JSON.stringify(ed).slice(0, 120));
const remux = ed.samples?.find((s) => s.label === '4K Remux');
t('4K Remux renders 10-bit|IMAX|UHD|10Gbps|20.4', remux?.name?.includes('10-bit') && remux?.name?.includes('IMAX') && remux?.name?.includes('UHD') && remux?.name?.includes('10Gbps') && remux?.name?.includes('20.4'), remux?.name);
const batman = ed.samples?.find((s) => s.label === '1080p Web-DL');
t('1080p renders 8-bit|FHD, no specialTags', batman?.name?.includes('8-bit') && batman?.name?.includes('FHD') && !/IMAX|PROPER/.test(batman?.name || ''), batman?.name);

console.log('S3. size/duration fallback on live engine');
const dv = await j('/api/formatter-preview', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'D {stream.bitrateMbps}', description: 'x',
    samples: [{ label: 'Derived', meta: { height: 1080, title: 'D', sourceLabel: 'X', bytes: 3_600_000_000, duration: 7_200_000 }, stream: { name: '', title: '' }, url: 'https://cdn.example/d.mkv', requestType: 'movie', requestId: 'tt1', addonName: 'P', service: null, addon: {}, metadata: { type: 'movie' } }],
  }),
});
t('derived 4 Mb/s from 3.6GB/2h', (dv.samples?.[0]?.name || '').includes('4'), dv.samples?.[0]?.name);

console.log('S4. endpoints');
const health = await j('/health');
t('health ok', health?.status === 'ok', JSON.stringify(health).slice(0, 80));
const manifest = await fetch(`${BASE}/contactz%2Fdev%2Fnull/manifest.json`);
t('manifest route responds (200/30x)', [200, 302, 307].includes(manifest.status), manifest.status);
const page = await fetch(`${BASE}/configure`);
t('configure page 200', page.status === 200, page.status);

console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
