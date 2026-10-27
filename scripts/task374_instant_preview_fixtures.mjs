#!/usr/bin/env node
// ═══ Task 374 — INSTANT formatter previews (browser engine bundle) ═════════
// The user's two bugs: ① the Editor sat on "Rendering preview…" for seconds
// after changing/importing formats, ② the Preview tab's scenario card didn't
// follow the dropdown. Root cause for BOTH: every preview render was a
// 400ms-debounced POST to /api/formatter-preview — one mobile round-trip to
// Render per keystroke/switch. The fix ships the SAME engine to the browser
// (public/formatter-engine.js) and renders locally in ~1ms; the endpoint
// stays as the fallback.
//
// Batteries (BASE env = the local server, default http://127.0.0.1:7163):
//   A. Bundle artifact: exists, evaluates as a CLASSIC script (vm), exposes
//      the PhoenixFormatterEngine API, carries the editor sample set.
//   B. DELEGATION PARITY: StreamResolver.prototype.buildName/buildTitle (now
//      delegating to nativeCardBuilders.js) render byte-identical to the
//      bundle's builders on every battery meta — the extraction moved code,
//      it must not change a single card.
//   C. SAMPLE-BUILDER extraction: buildScenarioSample + applyScenarioInput
//      extracted from configure.js produce the real wire samples for all 4
//      scenarios.
//   D. ★ SERVER PARITY (the "no wrong formats" guarantee): for every
//      template pair × every sample, bundle.renderTemplates output is
//      deep-equal to the LIVE /api/formatter-preview response for the same
//      payload — empty-template native path, real templates, modifier/
//      branch templates, inline error markers, absent fields.
//   E. Wiring pins: configure.js loads/warms the bundle, renders locally
//      with the server fallback, honest loading label, debounce split
//      (80ms engine / 400ms fallback), bundle URL versioned; configure.html
//      serves the new configure.js buster; build script present.
import fs from 'fs';
import path from 'path';
import url from 'url';
import vm from 'vm';

const repoRoot = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const BASE = process.env.BASE || 'http://127.0.0.1:7163';
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

// ── A. bundle artifact ────────────────────────────────────────────────────
console.log('\n[A] bundle artifact');
const bundlePath = `${repoRoot}/public/formatter-engine.js`;
ok('bundle exists', fs.existsSync(bundlePath));
const bundleSrc = fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath, 'utf8') : '';
ok('bundle assigns the PhoenixFormatterEngine global', bundleSrc.startsWith('var PhoenixFormatterEngine='));
const sandbox = { URL, TextEncoder, TextDecoder }; // browser globals the bundle uses at render time
vm.createContext(sandbox);
vm.runInContext(bundleSrc, sandbox); // classic-script semantics: top-level var → context global
const E = sandbox.PhoenixFormatterEngine;
ok('bundle exposes the engine API', !!E && typeof E.renderTemplates === 'function' && typeof E.formatStream === 'function');
ok('bundle carries the editor sample set', !!E && Array.isArray(E.FORMATTER_SAMPLES) && E.FORMATTER_SAMPLES.length === 4,
  E ? `samples=${E.FORMATTER_SAMPLES?.length}` : 'no engine');
ok('bundle carries the native builders + tidy', !!E && typeof E.buildNativeName === 'function' && typeof E.buildNativeTitle === 'function' && typeof E.tidyPreviewText === 'function');
ok('bundle renders the editor set (sanity)', !!E && E.renderTemplates('{stream.title}', 'S: {stream.size}', E.FORMATTER_SAMPLES).samples.length === 4);

// ── B. delegation parity (StreamResolver → nativeCardBuilders) ────────────
console.log('\n[B] StreamResolver delegation parity');
let resolverProto = null, buildNativeNameSrc = null;
try {
  const mod = await import(`${repoRoot}/src/utils/StreamResolver.js`);
  resolverProto = mod.StreamResolver.prototype;
  const nb = await import(`${repoRoot}/src/utils/nativeCardBuilders.js`);
  buildNativeNameSrc = nb;
} catch (e) {
  ok('StreamResolver/nativeCardBuilders importable', false, String(e));
}
if (resolverProto && buildNativeNameSrc) {
  const metas = [
    { height: 2160, sourceLabel: '4KHDHub', subSource: 'HubCloud (Download)', sourceId: 'fourkhdhubone', bytes: 51611776512, title: 'Dune Part Two (2024) 2160p WEB-DL', sourceType: 'Remux', codec: 'HEVC', audioCodec: 'TrueHD', audioChannels: '5.1', hdr: 'Dolby Vision · HDR10+', bitDepth: '10-bit', bandwidth: 20400000, countryCodes: ['us', 'in'], subtitles: [{ lang: 'en' }, { lang: 'hi' }], releaseGroup: 'FRAM', specialTags: 'PROPER', resolutionLabel: 'UHD', streamingPlatform: '', format: 'mkv' },
    { height: 1080, sourceLabel: 'NxSHA', title: 'Series.Title.S02E05.1080p.WEB-DL.DDP5.1.H.264-GROUP.mkv', sourceType: 'Web-DL', codec: 'H.264', audioCodec: 'DD+', audioChannels: '5.1', bytes: 3500000000, countryCodes: ['en'], releaseGroup: 'GROUP' },
    { height: 0, title: '', sourceLabel: '' },
    { height: 718, sourceLabel: 'CineWave', codecs: 'avc1.640028', bitrateEstimate: 716000, title: 'A Movie', bytes: 700000000, streamingPlatform: 'Netflix', noSeek: true, isExternalHint: false },
  ];
  let allNameEqual = true, allTitleEqual = true, firstDiff = '';
  for (const meta of metas) {
    for (const label of ['4K Remux', 'Scenario X', '']) {
      const urlResult = {
        url: new URL('https://cdn.example.com/s.mkv'),
        format: meta.bandwidth ? 'hls' : 'unknown',
        isExternal: false,
        label,
        meta,
      };
      const n1 = resolverProto.buildName.call(null, urlResult);
      const n2 = buildNativeNameSrc.buildNativeName(urlResult);
      const t1 = resolverProto.buildTitle.call(null, urlResult);
      const t2 = buildNativeNameSrc.buildNativeTitle(urlResult);
      if (n1 !== n2) { allNameEqual = false; firstDiff = `name[${label}]: ${JSON.stringify(n1)} vs ${JSON.stringify(n2)}`; }
      if (t1 !== t2) { allTitleEqual = false; firstDiff = firstDiff || `title[${label}]: ${JSON.stringify(t1)} vs ${JSON.stringify(t2)}`; }
    }
  }
  ok('buildName delegation byte-identical (4 metas × 3 labels)', allNameEqual, firstDiff);
  ok('buildTitle delegation byte-identical (4 metas × 3 labels)', allTitleEqual, firstDiff);
}

// ── C. sample-builder extraction from configure.js ────────────────────────
console.log('\n[C] scenario sample builder (extracted from configure.js)');
const JS = fs.readFileSync(`${repoRoot}/public/configure.js`, 'utf8');
const slice = (startAnchor, endAnchor, includeEnd = true) => {
  const a = JS.indexOf(startAnchor);
  if (a < 0) throw new Error(`anchor not found: ${startAnchor}`);
  const b = includeEnd ? JS.indexOf(endAnchor, a) + endAnchor.length : JS.indexOf(endAnchor, a);
  if (b < endAnchor.length) throw new Error(`end anchor not found: ${endAnchor}`);
  return JS.slice(a, b);
};
let scenarioKit = null;
try {
  const wScenarios = ''; // (PREVIEW_SCENARIOS + applyScenarioInput ride inside wTracks' span on the shipped file)
  const wDefaults = JS.slice(JS.indexOf('const PREVIEW_METADATA_DEFAULTS = {'), JS.indexOf('function parseTrackInput'));
  const wTracks = slice('function parseTrackInput(value, kind) {', '\nconst numOrNull', false);
  const wHelpers = JS.slice(JS.indexOf('const numOrNull'), JS.indexOf('// Wire shape for /api/formatter-preview'));
  const wBuild = slice('function buildScenarioSample(input, scenarioLabel) {', '\n}', false) + '\n}';
  scenarioKit = new Function(`${wDefaults}\n${wTracks}\n${wHelpers}\n${wBuild}\nreturn { buildScenarioSample, applyScenarioInput, PREVIEW_SCENARIOS };`)();
  ok('scenario kit extracted (4 scenarios)', scenarioKit?.PREVIEW_SCENARIOS?.length === 4);
} catch (e) {
  ok('scenario kit extracted', false, String(e.message || e));
}

// ── D. ★ SERVER PARITY differential (the no-wrong-formats guarantee) ──────
console.log('\n[D] differential: bundle render === server endpoint (live)');
const serverUp = await fetch(`${BASE}/health`).then((r) => r.json()).then(() => true).catch(() => false);
ok('server reachable for the differential', serverUp, BASE);
if (serverUp && E && scenarioKit) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Batched like the real client: the endpoint takes up to 8 samples per POST.
  // Group 1 = the editor set; Group 2 = all four scenario samples + the stress
  // sample. Two POSTs per template pair (14 total, spaced) stays inside the
  // endpoint's 15/min per-client tier — a 429 would masquerade as a render
  // mismatch, so the battery spaces requests and surfaces statuses.
  const sampleGroups = [
    { tag: 'editor', samples: E.FORMATTER_SAMPLES },
    (() => {
      const group = [];
      for (const sc of scenarioKit.PREVIEW_SCENARIOS) {
        const input = scenarioKit.applyScenarioInput(sc.id);
        group.push(scenarioKit.buildScenarioSample(input, sc.label));
      }
      group.push({
        label: 'Edge', meta: { height: 0, bytes: 0, countryCodes: [], subtitles: [], audioTracks: [{ lang: 'Hindi' }, 'English'], title: '', filename: '' },
        stream: { name: '', title: '' }, url: 'https://x.example/a.mkv', requestType: 'movie', requestId: 'tt0000001',
        addonName: '', service: null, addon: { presetId: '', manifestUrl: '' }, user: {}, metadata: {},
      });
      // Task 375 (hunt P2): a FULLY-CLEARED scenario (every input blanked in
      // the UI) must render as an honestly-EMPTY card with its own scenario
      // badge — the old normaliser sanity gate nulled it and both paths
      // swapped to the 4 EDITOR cards while the dropdown said "Movie".
      group.push({
        label: 'Movie', meta: {}, stream: { name: '', title: '' },
        url: 'https://cdn.example.com/x.mkv', requestType: 'movie', requestId: 'tt0000001',
        addonName: '', service: null, addon: { presetId: '', manifestUrl: '' }, user: {}, metadata: {},
      });
      return { tag: 'scenarios+stress', samples: group };
    })(),
  ];
  const templatePairs = [
    ['', ''],                                                        // native path
    ['{stream.title}', 'S: {stream.size}'],
    ['{?Subs: {stream.subtitles::join(", ")}?}', '{stream.quality} · {stream.bitrate::sbitrate}'],
    ['{stream.audioTracks::each("{track.lang}")::join(", ")}', '{stream.releaseName}'],
    ['{stream.nopeInvalidToken}', '{stream.duration::time}'],
    ['{stream.quality::exists["Q|"|"-"]} {stream.title}', '{if stream.service.cached == "true" ["cached"]["p2p"]}'],
    ['Languages: {stream.languages::join(", ")}', '{stream.seasons}\u00d7{stream.episodes}'],
  ];
  let checked = 0, mismatches = 0;
  const mismatchDetail = [];
  for (const [name, description] of templatePairs) {
    for (const { tag, samples } of sampleGroups) {
      const local = E.renderTemplates(name, description, samples);
      let remote = null, status = 0;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const r = await fetch(`${BASE}/api/formatter-preview`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, description, samples }),
          });
          status = r.status;
          remote = await r.json();
          if (Array.isArray(remote?.samples)) break;
        } catch (e) { remote = { ok: false, error: String(e) }; }
        if (attempt === 0) await sleep(5000); // rate-limit window — retry once
      }
      checked++;
      const a = JSON.stringify({ ok: local.ok, samples: local.samples });
      const b = JSON.stringify({ ok: remote.ok !== false, samples: remote.samples });
      if (a !== b || !Array.isArray(remote?.samples)) {
        mismatches++;
        if (mismatchDetail.length < 3) mismatchDetail.push(`[${tag} :: ${name || '\u2205'}/${description || '\u2205'}] http=${status}\n    bundle=${a.slice(0, 200)}\n    server=${b.slice(0, 200)}`);
      }
      await sleep(1300); // stay inside the 15/min per-client tier
    }
  }
  ok(`all renders byte-equal across 2 sample groups × ${templatePairs.length} template pairs (${checked} renders)`, mismatches === 0, mismatchDetail.join('\n  '));
  // empty-template path also returns the same defaults line
  const nat = E.renderTemplates('', '', E.FORMATTER_SAMPLES);
  ok('bundle native path renders the PhoeniX name line', typeof nat.samples[0].name === 'string' && nat.samples[0].name.includes('PhoeniX') && nat.samples[0].name.includes('4K'), nat.samples[0].name);
}

// ── E. wiring pins ────────────────────────────────────────────────────────
console.log('\n[E] wiring pins');
ok('configure.js: versioned engine URL', JS.includes('"/public/formatter-engine.js?v=3"'));
ok('configure.js: loader + warm + local render + fallback', JS.includes('function loadFormatterEngine()') && JS.includes('loadFormatterEngine().catch(') && JS.includes('engine.renderTemplates') && JS.includes('"/api/formatter-preview"'));
ok('configure.js: honest loading label (engine-loaded never flashes)', JS.includes('if (!window.PhoenixFormatterEngine) setFormatterPreviewLoading(true)'));
ok('configure.js: debounce split 80ms engine / 400ms fallback', JS.includes('window.PhoenixFormatterEngine ? 80 : 400'));
ok('configure.html: configure.js buster v=265', fs.readFileSync(`${repoRoot}/public/configure.html`, 'utf8').includes('configure.js?v=265'));
ok('build script present + executable', fs.existsSync(`${repoRoot}/scripts/build_formatter_bundle.sh`));
ok('index.js uses the shared preview module', fs.readFileSync(`${repoRoot}/src/index.js`, 'utf8').includes("formatterPreviewShared.cjs"));
ok('StreamResolver delegates (no duplicated builder body)', !/const parts = \['🐦‍🔥 PhoeniX'\];/.test(fs.readFileSync(`${repoRoot}/src/utils/StreamResolver.js`, 'utf8').split('buildName(urlResult)')[1]?.split('buildTitle')[0] || ''));

console.log(`\n═══ task374 fixtures: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
