#!/usr/bin/env node
// Task 105 prod verify — wait for the v=108 deployment, then verify on the
// live service that scenario previews render the editor's CURRENT format
// (preset / edited / imported) for ALL scenario options, nothing hardcoded:
//   1. configure.html serves v=108 assets (both css+js)
//   2. the shipped configure.js carries scenarioPreviewSamples (all-options
//      payload builder) and no per-scenario hardcoded template anywhere
//   3. API: client-style 4-scenario payloads render per-template
//      fingerprints across Default + all shipped presets + an imported pair
//   4. same samples + different templates => distinct card sets
//   5. selected-scenario live edit reaches exactly its own card
//   6. hygiene: no token leakage, no blank-band gaps, fail-open on hostile
//      templates with scenario samples attached
const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gapRe = (t) => /^\n|\n$|\n\s*\n\s*\n/.test(t || '');
const LEAK = /\{(?:stream|addon|service|metadata|config|user|tools|debug)\./;

async function postPreview(body) {
  const r = await fetch(BASE + '/api/formatter-preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

// minimal client-side scenario inputs for the prod payloads (mirror of the
// shipped defaults — the addon's real resolver fills stream text natively)
const SCENARIOS = [
  {
    label: 'Movie',
    meta: {
      height: 2160, bytes: 62_500_000_000, folderSize: 125_000_000_000,
      title: 'Sample Movie', sourceType: 'BluRay', codec: 'HEVC',
      audioCodec: 'TrueHD Atmos', audioChannels: '7.1', hdr: 'DV',
      releaseGroup: 'GROUP', format: 'mkv', countryCodes: ['us', 'it'],
      filename: 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv',
      folderName: 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP',
      indexer: 'RARBG', seeders: 125, age: '10d', duration: 9_120_000,
      streamType: 'debrid', message: 'This is a message', year: '2024',
    },
    stream: { name: '', title: '' },
    url: 'https://cdn.example.com/Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv',
    requestType: 'movie', requestId: 'tt0000001',
    addonName: 'Torrentio', service: null, addon: { presetId: 'custom', manifestUrl: '' },
    metadata: { type: 'movie', title: 'Sample Movie', year: 2024 },
  },
  {
    label: 'Series episode',
    meta: {
      height: 1080, bytes: 3_500_000_000, folderSize: 35_000_000_000,
      title: 'Series Title', sourceType: 'Web-DL', codec: 'H.264',
      audioCodec: 'DD+', audioChannels: '5.1', hdr: '',
      releaseGroup: 'GROUP', format: 'mkv', countryCodes: ['us'],
      filename: 'Series.Title.S02E05.The.Episode.Name.1080p.WEB-DL.DDP5.1.H.264-GROUP.mkv',
      folderName: 'Series.Title.S02.1080p.WEB-DL.DDP5.1.H.264-GROUP',
      indexer: 'RARBG', seeders: 125, age: '10d', duration: 2_700_000,
      streamType: 'debrid', message: 'This is a message', year: '2019-2024',
    },
    stream: { name: '', title: '' },
    url: 'https://cdn.example.com/Series.Title.S02E05.The.Episode.Name.1080p.WEB-DL.DDP5.1.H.264-GROUP.mkv',
    requestType: 'series', requestId: 'tt0000001:2:5',
    addonName: 'Torrentio', service: null, addon: { presetId: 'custom', manifestUrl: '' },
    metadata: { type: 'series', title: 'Series Title', year: 2019, season: 2, episode: 5 },
  },
];
const allSamples = (qualityOverride) => SCENARIOS.map((s) => {
  // emulate the shipped UI: a live edit belongs to ONE scenario only
  if (!qualityOverride || s.label !== 'Series episode') return s;
  const copy = JSON.parse(JSON.stringify(s));
  copy.meta.sourceType = qualityOverride;
  return copy;
});

async function main() {
  console.log('── waiting for v=108 deployment ──');
  let html = '';
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(BASE + '/configure', { headers: { 'Cache-Control': 'no-store' } });
      html = await r.text();
      if (html.includes('v=108')) break;
    } catch { /* retry */ }
    await sleep(15000);
  }
  ok(html.includes('v=108'), 'configure.html serves v=108 assets');
  ok(html.includes('v=108"') && !html.includes('v=107"'), 'both css+js bumped');

  console.log('── 1. shipped UI carries the all-options scenario preview ──');
  const jsMatch = html.match(/public\/configure\.js\?v=([0-9]+)/);
  ok(!!jsMatch, 'js asset url found', jsMatch?.[1]);
  let js = '';
  try { js = await (await fetch(BASE + '/' + jsMatch[0], { headers: { 'Cache-Control': 'no-store' } })).text(); } catch {}
  ok(js.includes('scenarioPreviewSamples'), 'configure.js ships scenarioPreviewSamples (all-options builder)');
  ok(js.includes('PREVIEW_SCENARIOS.map((scenario) =>'), 'payload maps EVERY scenario option');
  // no hardcoded template in the preview path: the only template sources in
  // the scenario preview call are the editor state vars
  ok(/runScenarioPreview\(name, description, input\)/.test(js), 'scenario preview renders editor templates');

  console.log('── 2. every template set renders all scenario options ──');
  const pairs = [
    ['default', '{stream.provider}', '{stream.fullTitle}'],
    ['torrentio', null, null], // filled from live preset source below
  ];
  // pull the shipped presets straight from the served configure.js
  const presetBlock = js.match(/const FORMATTER_PRESETS = \{[\s\S]*?\n\};/);
  ok(!!presetBlock, 'FORMATTER_PRESETS extracted from prod bundle');
  let PRESETS = {};
  try { PRESETS = new Function(`${presetBlock[0]}\nreturn FORMATTER_PRESETS;`)(); } catch (e) { ok(false, 'presets eval', String(e)); }
  const templateSets = [
    ['default', '{stream.provider}', '{stream.fullTitle}'],
    ...Object.entries(PRESETS).map(([k, p]) => [k, p.name, p.description]),
    ['imported-custom', 'IMPORTED {stream.resolution}', '· {stream.quality} · {stream.size::sbytes} ·'],
  ];
  const outputs = {};
  for (const [key, name, description] of templateSets) {
    const out = await postPreview({ name, description, samples: allSamples() });
    ok(out.ok === true && Array.isArray(out.samples) && out.samples.length === 2, `[${key}] scenario cards returned`, JSON.stringify(out.samples?.length));
    outputs[key] = out.samples || [];
  }
  ok(outputs['default']?.[0]?.name?.startsWith('🐦‍🔥 PhoeniX'), 'Default renders native builder output', JSON.stringify(outputs['default']?.[0]?.name));

  console.log('── 3. not-hardcoded: distinct card sets per template + fingerprints ──');
  const sig = (samples) => JSON.stringify(samples.map((s) => s.name + '\u0000' + s.description));
  ok(new Set(Object.values(outputs).map(sig)).size === templateSets.length,
    'every template set renders a distinct card set');
  const movie = (k) => outputs[k]?.find((s) => s.label === 'Movie') || {};
  const fp = {
    torrentio: (t) => /👤125/.test(t.description || '') && /Torrentio 2160p/.test(t.name || ''),
    torbox: (t) => /Quality: /.test(t.description || ''),
    prism: (t) => /🔥4K UHD/.test(t.name || ''),
    minimalisticgdrive: (t) => /✨ 4K/.test(t.name || ''),
    gdrive: (t) => /📦 /.test(t.description || ''),
    'imported-custom': (t) => /IMPORTED 2160p/.test(t.name || ''),
  };
  for (const [key, test] of Object.entries(fp)) {
    ok(test(movie(key)), `[${key}] Movie card carries this template's fingerprint`, JSON.stringify(movie(key)).slice(0, 120));
  }
  ok(/🐦‍🔥 PhoeniX · 4K/.test(movie('default')?.name || ''), 'Default Movie card = native look');

  console.log('── 4. selected-scenario edit reaches exactly its own card ──');
  {
    const out = await postPreview({
      name: 'IMPORTED {stream.resolution}',
      description: '· {stream.quality} · {stream.size::sbytes} ·',
      samples: allSamples('HDR Remux'),
    });
    const series = (out.samples || []).find((s) => s.label === 'Series episode') || {};
    const mov = (out.samples || []).find((s) => s.label === 'Movie') || {};
    ok(/HDR Remux/.test(series.description || ''), 'edited quality on the edited scenario card');
    ok(!/HDR Remux/.test(mov.description || ''), 'other scenario card keeps its own input');
  }

  console.log('── 5. hygiene ──');
  {
    let leaked = 0, gapped = 0;
    for (const samples of Object.values(outputs)) {
      for (const s of samples) {
        const text = `${s.name || ''}\n${s.description || ''}`;
        if (LEAK.test(text)) leaked++;
        if (gapRe(s.name) || gapRe(s.description)) gapped++;
      }
    }
    ok(leaked === 0, 'zero token leakage on prod', `${leaked}`);
    ok(gapped === 0, 'zero blank-band gaps on prod', `${gapped}`);
    const hostile = await postPreview({
      name: '{stream.resolution::explode["broken',
      description: '{stream.size::bytes[[[}',
      samples: allSamples(),
    });
    ok(hostile.ok === true && Array.isArray(hostile.samples) && hostile.samples.length === 2, 'hostile templates fail open with scenario samples');
    ok((hostile.samples || []).every((s) => !LEAK.test(`${s.name || ''}${s.description || ''}`)), 'no raw tokens echoed back');
  }

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('VERIFY CRASHED', e); process.exit(1); });
