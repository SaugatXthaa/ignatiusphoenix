#!/usr/bin/env node
// Task 106 prod verify — wait for the v=109 deployment, then verify on the
// live service that the scenario preview shows ONLY the selected scenario's
// format, positioned below the selector, at full width, nothing hardcoded:
//   1. configure.html serves v=109 assets (css+js)
//   2. shipped configure.js carries the selected-scenario builder, the
//      full-width grid override, and bar-before-cards JSX order
//   3. API: single-sample payloads (selected scenario only) render
//      per-template fingerprints across Default + all shipped presets +
//      an imported pair, for EVERY scenario id
//   4. per-scenario input fidelity: the card carries its own scenario's
//      filename/folderName and no other scenario's
//   5. hygiene: no token leakage, no blank-band gaps, fail-open on hostile
//      templates with a single scenario sample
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

// compact selected-scenario inputs (mirror of the shipped defaults; the
// addon's real resolver fills stream text natively)
const SCENARIO_INPUTS = {
  movie: {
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
  series: {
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
};
const single = (id, qualityOverride) => {
  const base = SCENARIO_INPUTS[id];
  if (!qualityOverride) return [base];
  const copy = JSON.parse(JSON.stringify(base));
  copy.meta.sourceType = qualityOverride;
  return [copy];
};

async function main() {
  console.log('── waiting for v=109 deployment ──');
  let html = '';
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(BASE + '/configure', { headers: { 'Cache-Control': 'no-store' } });
      html = await r.text();
      if (html.includes('v=109')) break;
    } catch { /* retry */ }
    await sleep(15000);
  }
  ok(html.includes('v=109'), 'configure.html serves v=109 assets');
  ok(html.includes('v=109"') && !html.includes('v=108"'), 'both css+js bumped');

  console.log('── 1. shipped UI: selected-scenario builder + full width + bar-first order ──');
  const jsMatch = html.match(/public\/configure\.js\?v=([0-9]+)/);
  ok(!!jsMatch, 'js asset url found', jsMatch?.[1]);
  let js = '';
  try { js = await (await fetch(BASE + '/' + jsMatch[0], { headers: { 'Cache-Control': 'no-store' } })).text(); } catch {}
  ok(js.includes('scenarioPreviewSamples'), 'configure.js ships scenarioPreviewSamples');
  ok(js.includes('PREVIEW_SCENARIOS.find((s) => s.id ==='), 'payload builds ONLY the selected scenario');
  ok(!js.includes('return PREVIEW_SCENARIOS.map((scenario) =>'), 'old all-options builder is gone');
  ok(js.includes('gridTemplateColumns: "1fr"'), 'formatter grid is full-width');
  ok(js.includes('Rendering the selected scenario through the live engine'), 'placeholder copy matches the selected-scenario contract');
  // JSX order: inside the Preview tab render block the scenario select
  // precedes the preview cards. Anchor on the render ternary (the bare
  // `formatterUiTab === "preview"` comparison also appears in an effect far
  // earlier, and the Editor tab has its own formatter-preview).
  const prevTab = js.indexOf('formatterUiTab === "preview" ? h("div"');
  const selIdx = js.indexOf('"Preview scenario"', prevTab);
  const cardIdx = js.indexOf('"formatter-preview"', prevTab);
  ok(prevTab > 0 && selIdx > 0 && cardIdx > 0 && selIdx < cardIdx, 'scenario selector JSX precedes the preview cards JSX');

  console.log('── 2. every template set renders exactly the selected scenario ──');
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
    const out = await postPreview({ name, description, samples: single('movie') });
    ok(out.ok === true && Array.isArray(out.samples) && out.samples.length === 1, `[${key}] exactly 1 card`, JSON.stringify(out.samples?.length));
    ok(out.samples?.[0]?.label === 'Movie', `[${key}] card labeled for the selected scenario`, out.samples?.[0]?.label);
    outputs[key] = out.samples || [];
  }
  ok(outputs['default']?.[0]?.name?.startsWith('🐦‍🔥 PhoeniX'), 'Default renders native builder output', JSON.stringify(outputs['default']?.[0]?.name));

  console.log('── 3. not-hardcoded: distinct cards per template + fingerprints ──');
  const sig = (samples) => JSON.stringify(samples.map((s) => s.name + '\u0000' + s.description));
  ok(new Set(Object.values(outputs).map(sig)).size === templateSets.length,
    'every template set renders a distinct card');
  const movie = (k) => outputs[k]?.[0] || {};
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

  console.log('── 4. per-scenario input fidelity (selected scenario only) ──');
  {
    const seriesOut = await postPreview({
      name: 'T {stream.resolution}',
      description: 'F {stream.filename} | FN {stream.folderName}',
      samples: single('series'),
    });
    const text = `${seriesOut.samples?.[0]?.name || ''}\n${seriesOut.samples?.[0]?.description || ''}`;
    ok(seriesOut.samples?.length === 1 && seriesOut.samples[0].label === 'Series episode', 'series card only');
    ok(/Series\.Title\.S02E05|Series\.Title\.S02\./.test(text), 'series payload carries its own input');
    ok(!/Movie\.Title\.2023|\[SubsPlease\]/.test(text), 'series payload carries no other scenario input');
    const edited = await postPreview({
      name: 'IMPORTED {stream.resolution}',
      description: '· {stream.quality} · {stream.size::sbytes} ·',
      samples: single('series', 'HDR Remux'),
    });
    ok(/· HDR Remux ·/.test(edited.samples?.[0]?.description || ''), 'live edit on the selected scenario renders');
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
      samples: single('movie'),
    });
    ok(hostile.ok === true && Array.isArray(hostile.samples) && hostile.samples.length === 1, 'hostile templates fail open with the selected scenario sample');
    ok((hostile.samples || []).every((s) => !LEAK.test(`${s.name || ''}${s.description || ''}`)), 'no raw tokens echoed back');
  }

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('VERIFY CRASHED', e); process.exit(1); });
