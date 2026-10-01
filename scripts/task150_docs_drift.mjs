// Task 150 — LIVE docs drift check: every {…} token documented on the
// official AIOStreams v2 custom-formatter page (re-fetched NOW, not from
// Task 142's snapshot) must render through our engine without an
// unknown-token inline marker. Data-dependent markers (unrenderable_list,
// coercion, etc.) are fine — they mean the token was RECOGNIZED but the
// fixture lacks that data. Only unknown_variableType / unknown_propertyName
// / unknown_*_modifier mean the engine genuinely doesn't know the token.
//
// Run: node scripts/task150_docs_drift.mjs   (needs /tmp/task150_docs_live.html
// or re-fetches it)
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { formatStream } = require('../src/utils/formatter.cjs');

// ── 1. get live docs html ──
const LIVE = '/tmp/task150_docs_live.html';
if (!existsSync(LIVE)) {
  const res = await fetch('https://docs.aiostreams.viren070.me/reference/custom-formatter', { redirect: 'follow', signal: AbortSignal.timeout(40000) });
  const buf = Buffer.from(await res.arrayBuffer());
  readFileSync; // noop
  (await import('node:fs')).writeFileSync(LIVE, buf);
}
const html = readFileSync(LIVE, 'utf8');

// ── 2. extract every {ns.x…} token the docs mention ──
const tokenRe = /\{((?:stream|addon|config|user|service|metadata|debug|tools|source)\.[A-Za-z0-9_]+(?:\(\))?)\}/g;
const tokens = new Set();
let m;
while ((m = tokenRe.exec(html))) tokens.add(m[1]);
console.log(`live docs tokens found: ${tokens.size}`);

// ── 3. render each with the conformance fixture (BASE from task143) ──
const BASE_META = {
  height: 2160, bytes: 62500000000, bandwidth: 20000000, sourceType: 'BluRay',
  filename: 'Movie (2024) 1080p WEB-DL.mkv - www.UIndex.org',
  title: 'Movie (2024) 1080p WEB-DL.mkv - www.UIndex.org', site: 'www.UIndex.org',
  date: '2023-07-04', duration: 5025000, age: '30d', streamType: 'debrid',
  countryCodes: ['en', 'fr', 'de'], subtitles: [{ lang: 'en' }, { lang: 'fr' }],
  audioTracks: [{ lang: 'English', tag: 'TrueHD', channels: '7.1', default: true }],
  subtitleTracks: [{ lang: 'English', title: 'SDH', hearingImpaired: true }],
};
const BASE = {
  meta: BASE_META,
  stream: { name: 'Native name', title: 'Native title' },
  addonName: 'My AIOStreams',
  url: 'https://cdn.example.com/Movie.2023.2160p.mkv',
  requestType: 'movie', requestId: 'tt0000001',
  service: { id: 'realdebrid', cached: true },
  addon: { presetId: 'custom', manifestUrl: 'https://example.com/manifest.json' },
  metadata: { type: 'movie', title: 'Sample Movie', year: 2024 },
  user: { languages: ['English'], subtitles: ['English'], audioTags: ['Atmos'], resolutions: ['2160p'] },
  inlineErrors: true,
};

const UNKNOWN = /unknown_variableType|unknown_propertyName|unknown_[a-z]+_modifier/;
let ok = 0; const gaps = []; const dataMissing = [];
for (const tok of [...tokens].sort()) {
  const { name } = formatStream({ ...BASE, nameTemplate: tok, descriptionTemplate: '' });
  if (UNKNOWN.test(name)) gaps.push(`${tok} → ${name.slice(0, 90)}`);
  else if (/\{(?:stream|addon|source|service|metadata|user|config|debug|tools)\.|invalid_expression|unrenderable_list|unable_to_compare|cannot_coerce/.test(name)) dataMissing.push(`${tok} → ${name.slice(0, 60)}`);
  else ok++;
}
console.log(`recognized & rendered clean: ${ok}`);
console.log(`recognized but fixture-lacks-data (markers inline, NOT engine gaps): ${dataMissing.length}`);
for (const d of dataMissing.slice(0, 12)) console.log('   data-missing:', d);
console.log(`GENUINE ENGINE GAPS (unknown-token markers): ${gaps.length}`);
for (const g of gaps) console.log('   GAP:', g);
console.log(gaps.length ? '\nDRIFT DETECTED — engine missing tokens the live docs document' : '\nNO DRIFT: every token on the live docs page is recognized by the engine');
process.exit(gaps.length ? 1 : 0);
