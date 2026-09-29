// Task 138 — verify the Task 137 formatting tokens RENDER in previews and
// the Name/Description boxes grew to reference size.
//  ① Editor path: built-in FORMATTER_SAMPLES now carry the real-metadata
//    fields → {stream.bitDepth}/{stream.specialTags}/{stream.resolutionLabel}/
//    {stream.subSource}/{stream.bitrateMbps}/{stream.bitrate::sbitrate} render.
//  ② Scenario path: buildScenarioSample passthrough (client) + normaliser
//    (server) → movie scenario renders the sample facts; other scenarios
//    keep honest absence.
//  ③ Size/duration bitrate fallback documented by the input's hint.
//  ④ UI: name textarea rows=8, description rows=10 (nothing else changed).
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const BASE = process.env.BASE || 'http://127.0.0.1:7188';
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`.slice(0, 400)); }
};

// ---- ④ static UI check (no browser needed) ----
import { readFileSync } from 'node:fs';
const uiSrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const nameRow = uiSrc.match(/placeholder: "Enter a template for the stream name"[^}]*rows: (\d+)/)
  || uiSrc.match(/rows: (\d+), spellCheck: false, placeholder: "Enter a template for the stream name"/);
const descRow = uiSrc.match(/rows: (\d+), spellCheck: false, placeholder: "Enter a template for the stream description"/);
ok('name textarea rows=8', nameRow && nameRow[1] === '8', String(nameRow && nameRow[1]));
ok('description textarea rows=10', descRow && descRow[1] === '10', String(descRow && descRow[1]));
ok('no leftover rows:4 on the two template textareas', !/rows: 4, spellCheck: false, placeholder: "Enter a template for the stream (name|description)"/.test(uiSrc));

// scenario wiring (client source checks)
ok('DEFAULT_PREVIEW_INPUT carries blank new fields', /bitDepth: "", specialTags: "", resolutionLabel: "", subSource: ""/.test(uiSrc));
ok('movie scenario carries sample facts', /bitDepth: "10-bit", specialTags: "PROPER", resolutionLabel: "UHD",/.test(uiSrc) && /subSource: "HubCloud"/.test(uiSrc));
ok('buildScenarioSample passes the new fields', /bitDepth: input\.bitDepth \|\| ""/.test(uiSrc));
ok('Stream tab exposes the new inputs', uiSrc.includes('"Bit depth"') && uiSrc.includes('"Special tags"') && uiSrc.includes('"Resolution label"') && uiSrc.includes('"Sub-source"'));

// ---- boot the server ----
const server = spawn('node', ['src/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: '7188' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

async function preview(body) {
  const r = await fetch(`${BASE}/api/formatter-preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    await sleep(500);
    try { up = (await fetch(`${BASE}/health`)).ok; } catch {}
  }
  if (!up) { console.error('server never came up:\n' + serverLog.slice(-2000)); process.exit(1); }
  console.log('server up');

  // ---- ① editor path: built-in samples (no samples key → FORMATTER_SAMPLES) ----
  const ed = await preview({ name: 'N {stream.bitDepth}|{stream.specialTags}|{stream.resolutionLabel}|{stream.subSource}|{stream.bitrateMbps}|{stream.bitrate::sbitrate}', description: '{stream.title}' });
  ok('editor preview ok', ed?.ok === true && Array.isArray(ed.samples) && ed.samples.length === 4);
  const remux = ed.samples?.find((s) => s.label === '4K Remux');
  ok('editor 4K Remux: bitDepth renders', remux?.name?.includes('10-bit'), remux?.name);
  ok('editor 4K Remux: specialTags renders', remux?.name?.includes('IMAX'), remux?.name);
  ok('editor 4K Remux: resolutionLabel renders', remux?.name?.includes('UHD'), remux?.name);
  ok('editor 4K Remux: subSource renders', remux?.name?.includes('10Gbps'), remux?.name);
  ok('editor 4K Remux: bitrateMbps renders 20.4', remux?.name?.includes('20.4'), remux?.name);
  ok('editor 4K Remux: sbitrate renders', /20\.4\s*Mbps/i.test(remux?.name || ''), remux?.name);
  const batman = ed.samples?.find((s) => s.label === '1080p Web-DL');
  ok('editor 1080p: bitDepth 8-bit', batman?.name?.includes('8-bit'), batman?.name);
  ok('editor 1080p: FHD label', batman?.name?.includes('FHD'), batman?.name);
  ok('editor 1080p: specialTags absent renders empty', !/IMAX|PROPER|REPACK/.test(batman?.name || ''), batman?.name);
  const qhd = ed.samples?.find((s) => s.label === '1440p QHD');
  ok('editor 1440p: bandwidth 12 Mb/s', qhd?.name?.includes('12'), qhd?.name);
  ok('editor 1440p: resolutionLabel absent (QHD has none)', (qhd?.name || '').split('|').filter((p) => p.trim() === 'UHD' || p.trim() === 'FHD' || p.trim() === 'HD').length === 0, qhd?.name);

  // ---- ② scenario path: movie defaults ----
  const mv = await preview({
    name: '{stream.bitDepth}|{stream.specialTags}|{stream.resolutionLabel}|{stream.subSource}|{stream.bitrateMbps}',
    description: '{stream.title}',
    samples: [{
      label: 'Movie',
      meta: {
        height: 2160, bytes: 62500000000, bandwidth: 20000000, title: 'Sample Movie',
        sourceLabel: '4KHDHub', bitDepth: '10-bit', specialTags: 'PROPER',
        resolutionLabel: 'UHD', subSource: 'HubCloud',
        filename: 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv',
        folderName: 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP',
        streamType: 'debrid',
      },
      stream: { name: '', title: '' },
      url: 'https://cdn.example.com/Movie.Title.mkv', requestType: 'movie', requestId: 'tt0000001',
      addonName: 'PhoeniX', service: null, addon: { presetId: 'custom', manifestUrl: '' },
      metadata: { type: 'movie', title: 'Sample Movie' },
    }],
  });
  ok('scenario preview ok', mv?.ok === true && mv.samples?.length === 1);
  const mcard = mv.samples?.[0]?.name || '';
  ok('scenario movie: bitDepth', mcard.includes('10-bit'), mcard);
  ok('scenario movie: specialTags', mcard.includes('PROPER'), mcard);
  ok('scenario movie: resolutionLabel', mcard.includes('UHD'), mcard);
  ok('scenario movie: subSource', mcard.includes('HubCloud'), mcard);
  ok('scenario movie: bitrateMbps 20', mcard.includes('20'), mcard);

  // absence stays honest when the scenario does not carry the facts
  const ab = await preview({
    name: 'A {stream.bitDepth}|{stream.specialTags}|{stream.resolutionLabel}|{stream.subSource}|{stream.bitrateMbps}',
    description: 'x',
    samples: [{ label: 'Bare', meta: { height: 1080, title: 'Bare', sourceLabel: 'X' }, stream: { name: '', title: '' }, url: 'https://cdn.example/b.mkv', requestType: 'movie', requestId: 'tt1', addonName: 'P', service: null, addon: {}, metadata: { type: 'movie' } }],
  });
  const acard = ab.samples?.[0]?.name || '';
  ok('absent facts render as empty segments', /^A \|\|\|\|$/.test(acard), acard);

  // ---- ③ size/duration fallback ----
  const dv = await preview({
    name: 'D {stream.bitrateMbps}',
    description: 'x',
    samples: [{ label: 'Derived', meta: { height: 1080, title: 'D', sourceLabel: 'X', bytes: 3_600_000_000, duration: 7_200_000 }, stream: { name: '', title: '' }, url: 'https://cdn.example/d.mkv', requestType: 'movie', requestId: 'tt1', addonName: 'P', service: null, addon: {}, metadata: { type: 'movie' } }],
  });
  // 3.6e9 bytes * 8 / 7200 s = 4_000_000 bps → 4 Mb/s (duration 7.2e6 ms)
  ok('blank bitrate derives from size+duration (4 Mb/s)', (dv.samples?.[0]?.name || '').includes('4'), dv.samples?.[0]?.name);
  const dv2 = await preview({
    name: 'D {stream.bitrateMbps}',
    description: 'x',
    samples: [{ label: 'Explicit', meta: { height: 1080, title: 'D', sourceLabel: 'X', bytes: 3_600_000_000, duration: 7_200_000, bandwidth: 20_000_000 }, stream: { name: '', title: '' }, url: 'https://cdn.example/d.mkv', requestType: 'movie', requestId: 'tt1', addonName: 'P', service: null, addon: {}, metadata: { type: 'movie' } }],
  });
  ok('explicit bandwidth wins over derivation (20)', (dv2.samples?.[0]?.name || '').includes('20'), dv2.samples?.[0]?.name);

  // regression guard: preset templates still render on the enriched samples
  const preset = await preview({
    name: '{stream.proxied["🕵️ "||""]}{stream.type::=p2p["[P2P] "||""]}{source.name} {stream.resolution::exists["{stream.resolution}"||"Unknown"]}',
    description: '{stream.size::>0["💾{stream.size::bytes2} "||""]}',
    samples: undefined,
  });
  ok('preset-style template still renders on enriched samples', preset?.ok === true && preset.samples?.every((s) => s.name && !s.error), JSON.stringify(preset?.samples?.map((s) => [s.label, s.error])));
} finally {
  server.kill('SIGTERM');
  await sleep(300);
  server.kill('SIGKILL');
}

console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
