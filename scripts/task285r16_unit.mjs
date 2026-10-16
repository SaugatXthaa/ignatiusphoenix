#!/usr/bin/env node
// Task 285 r16 unit suite — the "no random subtitle strings in players"
// polish (img_5161 picker-blob root cause) + release-identity pins.
// Run: node scripts/task285r16_unit.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const TESTS = [];
function t(name, fn) { TESTS.push({ name, fn }); }
async function run() {
  for (const { name, fn } of TESTS) {
    try { await fn(); pass++; console.log(`  ok  ${name}`); }
    catch (e) { fail++; console.log(`FAIL  ${name}\n      ${e?.message || e}`); }
  }
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}

const SP = await import('../src/utils/subtitleProviders.js');
const { decodeTrackRef } = SP;

// ─── label cleanup (img_5161: release-name garbage in the picker) ────────

function wyzieFetcher(rows) {
  return { async fetchWithTimeout(_c, url) { return { status: 200, headers: {}, data: JSON.stringify(rows) }; } };
}

const CLEAN_BASE = {
  imdbId: 'tt13186582', type: 'series', hostUrl: 'https://addon.test', syncId: 'unit285r16a',
  primaryLangs: ['en'], secondaryLangs: [], keys: { wyzie_api_key: 'k' },
};

t('single-track labels are clean "Language (provider)" — no release fragment', async () => {
  const rows = [{
    url: 'https://sub.wyzie.io/c/1?format=srt&tok=a', language: 'en', display: 'English',
    release: 'Frieren.S01E01.1080p.WEB-DL.DDP5.1.H.264-NOSR', isHearingImpaired: false,
  }];
  const r = await SP.fetchProviderSubtitles(wyzieFetcher(rows), {}, { ...CLEAN_BASE, syncId: 'unit285r16-single' });
  assert.equal(r.tracks.length, 1);
  const label = r.tracks[0].label;
  assert.match(label, /^English \(wyzie\)$/);
  // The exact random-string class the user saw in the player picker (img_5161):
  assert.ok(!/\.(s01e01|1080p)/i.test(label), `label must not carry release garbage: ${label}`);
  assert.ok(!/·/.test(label), `label must not carry the release separator: ${label}`);
  assert.ok(!/WEB-DL/i.test(label), `label must not carry release tokens: ${label}`);
});

t('same-language alternates get plain ordinals (#2, #3), still clean', async () => {
  const rows = [
    { url: 'https://sub.wyzie.io/c/1?format=srt&tok=a', language: 'en', release: 'Frieren.S01E01.1080p.NF', isHearingImpaired: false },
    { url: 'https://sub.wyzie.io/c/2?format=srt&tok=b', language: 'en', release: 'Frieren.S01E01.720p.AMZN', isHearingImpaired: false },
    { url: 'https://sub.wyzie.io/c/3?format=srt&tok=c', language: 'en', release: 'Frieren.S01E01.1080p.HULU', isHearingImpaired: false },
  ];
  const r = await SP.fetchProviderSubtitles(wyzieFetcher(rows), {}, { ...CLEAN_BASE, syncId: 'unit285r16-alt' });
  assert.equal(r.tracks.length, 3);
  assert.equal(r.tracks[0].label, 'English (wyzie)');
  assert.equal(r.tracks[1].label, 'English (wyzie) #2');
  assert.equal(r.tracks[2].label, 'English (wyzie) #3');
  for (const tr of r.tracks) assert.ok(!/720p|1080p|NF|AMZN|HULU/i.test(tr.label), `clean label required: ${tr.label}`);
});

t('dual labels stay repo-verbatim while singles are clean', async () => {
  const rows = [
    { url: 'https://sub.wyzie.io/c/1?format=srt&tok=a', language: 'en', release: 'Frieren.S01E01.1080p.NF', isHearingImpaired: false },
    { url: 'https://sub.wyzie.io/c/2?format=srt&tok=b', language: 'tr', release: 'Frieren.S01E01.TR.1080p', isHearingImpaired: false },
  ];
  const r = await SP.fetchProviderSubtitles(wyzieFetcher(rows), {}, { ...CLEAN_BASE, syncId: 'unit285r16-dual', secondaryLangs: ['tr'], dual: true });
  const dual = r.tracks.find((x) => x.dual);
  assert.ok(dual, 'dual track expected');
  assert.equal(dual.label, 'Dual (ENG+TUR) - English + Turkish');
  const singles = r.tracks.filter((x) => !x.dual);
  assert.equal(singles[0].label, 'English (wyzie)');
  assert.equal(singles[1].label, 'Turkish (wyzie)');
});

t('label ordinals reset per language (en #2 ≠ tr #2 namespace collision)', async () => {
  const rows = [
    { url: 'https://sub.wyzie.io/c/1?format=srt&tok=a', language: 'en', release: 'A.1080p', isHearingImpaired: false },
    { url: 'https://sub.wyzie.io/c/2?format=srt&tok=b', language: 'en', release: 'B.1080p', isHearingImpaired: false },
    { url: 'https://sub.wyzie.io/c/3?format=srt&tok=c', language: 'tr', release: 'C.1080p', isHearingImpaired: false },
    { url: 'https://sub.wyzie.io/c/4?format=srt&tok=d', language: 'tr', release: 'D.1080p', isHearingImpaired: false },
  ];
  const r = await SP.fetchProviderSubtitles(wyzieFetcher(rows), {}, { ...CLEAN_BASE, syncId: 'unit285r16-ordinals', secondaryLangs: ['tr'] });
  const en = r.tracks.filter((x) => x.lang === 'en');
  const tr = r.tracks.filter((x) => x.lang === 'tr');
  assert.deepEqual(en.map((x) => x.label), ['English (wyzie)', 'English (wyzie) #2']);
  assert.deepEqual(tr.map((x) => x.label), ['Turkish (wyzie)', 'Turkish (wyzie) #2']);
});

// ─── release identity: candidates still carry release for ranking ────────

t('release still drives ranking (releaseMatch += 100) — cleanup was label-only', async () => {
  // Two same-language rows where the second matches the requested releaseName
  // better: the releaseMatch row must rank FIRST even though its release
  // string never reaches the label anymore.
  const rows = [
    { url: 'https://sub.wyzie.io/c/1?format=srt&tok=a', language: 'en', release: 'Totally.Different.720p', isHearingImpaired: false },
    { url: 'https://sub.wyzie.io/c/2?format=srt&tok=b', language: 'en', release: 'Frieren.S01E01.1080p.WEB-DL', isHearingImpaired: false },
  ];
  const r = await SP.fetchProviderSubtitles(wyzieFetcher(rows), {}, { ...CLEAN_BASE, syncId: 'unit285r16-rank', releaseName: 'Frieren.S01E01.1080p.WEB-DL' });
  assert.equal(r.tracks.length, 2);
  assert.equal(r.tracks[0].label, 'English (wyzie)');
  assert.equal(r.tracks[1].label, 'English (wyzie) #2');
  // The ranked-first track is the releaseMatch one — verify via the decoded
  // /subtitle-file ref payload (the outer URL is an encoded ref, not the
  // provider URL): tracks[0]'s ref.u must be candidate #2's token 'b'.
  const refOfTrack = (t) => decodeTrackRef(/\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/.exec(t.url)[1]);
  assert.ok(/tok=b/.test(refOfTrack(r.tracks[0]).u || ''), 'releaseMatch candidate must rank first');
  assert.ok(/tok=a/.test(refOfTrack(r.tracks[1]).u || ''), 'non-matching candidate ranks second');
});

// ─── P0: streamGate.verdict scope fix (the "0 streams since 1.9.44" bug) ──

t('P0: verdict() reads host at FUNCTION scope (r14 block-scope ReferenceError gone)', () => {
  const gate = readFileSync(new URL('../src/utils/streamGate.cjs', import.meta.url), 'utf8');
  // The hoisted shape exists:
  assert.match(gate, /function verdict\(url\) \{\n(?:[^\n]*\n)*?  const host = gateHostOf\(url\);/);
  // The old block-scoped declaration is gone (it starved the r14 fileLevel line):
  assert.ok(!gate.match(/let v = verdicts\.get\(url\);\n  if \(!v\) \{\n    const host = gateHostOf/),
    'block-scoped host declaration must stay gone');
  // The r14 fileLevel TTL line still exists and still guards alive re-probes:
  assert.match(gate, /const fileLevel = host && isFileLevelHost\(host\);/);
  assert.match(gate, /VERDICT_TTL_ALIVE_FILE_MS/);
});

// Direct behavioral proof against the real module (cache hit must not throw):
t('P0 behavioral: verdict() on a populated cache returns state, does not throw', async () => {
  const gate = await import('../src/utils/streamGate.cjs');
  const url = 'https://cdn.pixeldrain.com/api/file/abc123/video.mp4';
  // First consult (cold cache) — the old code survived this path:
  assert.equal(gate.verdict(url), 'unknown');
  // Populate the cache through the real probe pipeline (kicked, not awaited):
  gate.kick(url);
  // Wait briefly for the probe promise to land a verdict (any state).
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (gate.verdict(url) !== 'unknown') break;
  }
  // The exact old-crash shape: a cache HIT must return a state, never throw.
  const state = gate.verdict(url);
  assert.ok(['alive', 'dead', 'unknown'].includes(state));
});

// ─── embedded card-sub labels: truncated 'zh-'/'pt-' codes named ──────────

t('P0-adjacent: mergeCardSubs names truncated codes (zh-/pt-), keeps free text + dual pairs', async () => {
  const { mergeCardSubs } = await import('../src/utils/StreamResolver.js');
  const ctx = { hostUrl: new URL('https://addon.test/') };
  const own = [
    { id: 'a', url: 'https://dexter.pw/s1.vtt', lang: 'zh-', label: 'zh-' },
    { id: 'b', url: 'https://dexter.pw/s2.vtt', lang: 'pt-', label: 'pt-' },
    { id: 'c', url: 'https://dexter.pw/s3.vtt', lang: 'Chinese - Hong-Kong' },
    { id: 'd', url: 'https://dexter.pw/s4.vtt', lang: 'en', label: 'English' },
  ];
  const provider = [
    { id: 'p1', url: 'https://addon.test/subtitle-file/x.vtt', lang: 'en+tr', label: 'Dual (ENG+TUR) - English + Turkish' },
  ];
  const out = mergeCardSubs(own, provider, ctx);
  assert.deepEqual(out.map((t) => t.label),
    ['Chinese', 'Portuguese', 'Chinese - Hong-Kong', 'English', 'Dual (ENG+TUR) - English + Turkish']);
  // The shipped lang carries the STRIPPED code; dual pair untouched.
  assert.equal(out[0].lang, 'zh');
  assert.equal(out[1].lang, 'pt');
  assert.equal(out[4].lang, 'en+tr');
  // No picker label may look like a bare/truncated code anymore.
  for (const t of out) assert.ok(!/^[a-z]{2,3}[+-]?$/i.test(t.label || ''), `clean label required: ${t.label}`);
});

// ─── version / buster pins ────────────────────────────────────────────────

t('VERSION 1.9.x present (version-agnostic, r21); client busters present', () => {
  const idx = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(idx, /const VERSION = '1\.9\.\d+';/);
  const html = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');
  assert.match(html, /configure\.js\?v=\d+/); // version-agnostic (r21)
  assert.match(html, /configure\.css\?v=\d+/);
});

t('r16 diff scope: subtitleProviders labels + streamGate P0 + index stack log + resolver sub names', async () => {
  const sp = readFileSync(new URL('../src/utils/subtitleProviders.js', import.meta.url), 'utf8');
  // The old garbage-label shape is gone:
  assert.ok(!sp.includes('c.release.slice(0, 26)'), 'release fragment must not appear in labels anymore');
  // Release still parsed/used for ranking + candidate identity:
  assert.match(sp, /releaseMatch/);
  assert.match(sp, /release: String\(row\.release \|\| ''\)/);
  // The ordinal disambiguation exists:
  assert.match(sp, /labelCount\[base\] > 1/);
  // The streamGate P0 fix + the index.js stack-log diagnostic are in scope:
  const gate = readFileSync(new URL('../src/utils/streamGate.cjs', import.meta.url), 'utf8');
  assert.match(gate, /Task 285 r16 P0 FIX/);
  const idx = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(idx, /Stream error: \$\{err\.message\}\\n\$\{err\.stack/);
  // The truncated-code class fix lives in StreamResolver.mergeCardSubs:
  const resolver = readFileSync(new URL('../src/utils/StreamResolver.js', import.meta.url), 'utf8');
  assert.match(resolver, /\[\+\-\]\?\$\/i;/);           // extended BARE_CODE
  assert.ok(resolver.includes("const codeKey = code.replace(/[+-]+$/, '').toLowerCase();"));
});

run();
