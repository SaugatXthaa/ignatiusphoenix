#!/usr/bin/env node
// Task 107 prod verify — wait for the v=110 deployment, then verify on the
// live service:
//   1. configure.html serves v=110 assets (css + js)
//   2. served CSS: .content opens to 1680px, the 1100px cap declaration gone
//   3. served JS: Save button beside Export JSON, the naming dialog
//      (openSaveDialog/confirmSaveDialog, Enter/Escape, lands on Saved),
//      selectable saved formats (listbox/aria-selected/is-active/✓,
//      activeTemplateId lifecycle), Bookmark icon
//   4. served JS: season-pack scenario carries its OWN folderName, LS
//      preview store v4 read+write; live-extracted builders reproduce the
//      payload the UI sends
//   5. API: season-pack probe card shows the S02 pack folder and ZERO movie
//      base folderName; movie card unchanged; hygiene (no leaks, no gaps)
const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LEAK = /\{(?:stream|addon|service|metadata|config|user|tools|debug)\./;
const GAP = /^\n|\n\s*\n\s*\n|\n$/;

async function get(path) {
  const r = await fetch(BASE + path);
  return { status: r.status, text: await r.text() };
}
async function postPreview(body) {
  const r = await fetch(BASE + '/api/formatter-preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function waitForV110() {
  const deadline = Date.now() + 10 * 60 * 1000;
  let last = '';
  while (Date.now() < deadline) {
    const { text } = await get('/configure');
    last = text;
    if (text.includes('configure.css?v=110') && text.includes('configure.js?v=110')) return true;
    console.log(`  waiting for v=110 … (${new Date().toISOString().slice(11, 19)})`);
    await sleep(30000);
  }
  ok(false, 'v=110 deployment detected within 10 minutes', last.slice(0, 200));
  return false;
}

(async () => {
  if (!(await waitForV110())) { console.log(`\ntask107_prod_verify: ${pass} PASS / ${fail} FAIL`); process.exit(1); }
  ok(true, 'v=110 deployment detected');

  const { text: js, status: jsStatus } = await get('/public/configure.js?v=110');
  const { text: css } = await get('/public/configure.css?v=110');
  ok(jsStatus === 200 && js.length > 100000, 'served configure.js fetched', `status=${jsStatus} len=${js.length}`);

  console.log('== width ==');
  ok(css.includes('max-width: 1680px'), 'served CSS: .content opens to 1680px');
  ok(!css.includes('max-width: 1100px;'), 'served CSS: 1100px cap declaration gone');
  ok(/\.content \{[^}]*max-width: 1680px[^}]*\}/.test(css), 'served CSS: the cap is on .content itself');

  console.log('== Save beside Export JSON ==');
  {
    const rowStart = js.indexOf('"Import JSON"');
    const rowEnd = js.indexOf('"Reset to Default"', rowStart);
    const row = js.slice(rowStart, rowEnd);
    const exportIdx = row.indexOf('exportFormatterFile');
    const saveIdx = row.indexOf('onClick: openSaveDialog');
    ok(exportIdx > -1 && saveIdx > exportIdx, 'Save sits after Export JSON in the same action row');
    ok(row.includes('className: "preset-chip", type: "button", onClick: openSaveDialog'), 'Save is a standout preset-chip');
    ok(js.includes('const Bookmark = (p) =>'), 'Bookmark icon defined');
  }

  console.log('== naming dialog ==');
  ok(js.includes('const [saveDialogOpen, setSaveDialogOpen] = useState(false);'), 'saveDialogOpen state');
  ok(js.includes('function openSaveDialog() {') && js.includes('function confirmSaveDialog() {'), 'open/confirm handlers shipped');
  ok(js.includes('"Save this format"'), 'dialog title');
  ok(js.includes('autoFocus: true, value: saveDialogName'), 'name input autofocused + bound');
  ok(js.includes('if (e.key === "Enter") { e.preventDefault(); confirmSaveDialog(); }'), 'Enter confirms');
  ok(js.includes('if (e.key === "Escape") setSaveDialogOpen(false);'), 'Escape cancels');
  ok(js.includes('onClick: confirmSaveDialog }, "Save format")'), 'Save format button wired');
  ok(js.includes('setSaveDialogError("Give this format a name first.");'), 'empty name rejected');
  {
    const fnStart = js.indexOf('function confirmSaveDialog() {');
    const fnBody = js.slice(fnStart, js.indexOf('\n  }', fnStart));
    ok(fnBody.includes('setActiveTemplateId(entry.id)') && fnBody.includes('setFormatterUiTab("saved")'), 'confirm applies + lands on Saved');
  }

  console.log('== selectable saved formats ==');
  ok(js.includes('const [activeTemplateId, setActiveTemplateId] = useState(null);'), 'activeTemplateId state');
  ok(js.includes('role: "listbox", "aria-label": "Saved formats"'), 'Saved list is a listbox');
  ok(js.includes('"aria-selected": isActive') && js.includes('fontWeight: isActive ? 700 : 500'), 'aria-selected + bold active label (Task 109 numbered rows)');
  ok(js.includes('isActive ? "1px solid var(--accent)" : "1px solid var(--line)"'), 'accent border on the applied entry');
  ok(js.includes('isActive ? "✓ " : ""'), '✓ marker on the applied entry');
  ok((js.match(/setActiveTemplateId\(null\)/g) || []).length === 5, 'edits/preset/default/import clear the applied state');
  ok(js.includes("setActiveTemplateId((current) => (current === id ? null : current));"), 'deleting the applied entry clears the state');
  ok(js.includes('Applied "${entry.label}" — this format is now active.'), 'select = apply message');
  ok(js.includes('const hit = list.find((t) => t.name === formatterName && t.description === formatterDescription);'), 'restored config re-selects its saved format');

  console.log('== season pack folderName ==');
  {
    const start = js.indexOf('const PREVIEW_METADATA_DEFAULTS');
    const end = js.indexOf('const initialSelectedQualities', start);
    ok(start > 0 && end > start, 'scenario block extractable from the served bundle');
    const { PREVIEW_SCENARIOS, applyScenarioInput, buildScenarioSample } = new Function(`${js.slice(start, end)}
      return { PREVIEW_SCENARIOS, applyScenarioInput, buildScenarioSample };`)();
    const sp = PREVIEW_SCENARIOS.find((s) => s.id === 'season-pack');
    ok(sp?.input?.folderName === 'Series.Title.S02.2160p.WEB-DL.DV.HDR10.DDP5.1.H.265-GROUP', 'season-pack carries its own S02 pack folder', sp?.input?.folderName);
    ok(!/Movie\.Title/.test(sp?.input?.folderName || ''), 'no movie base folderName in the scenario');
    ok(applyScenarioInput('movie').folderName.includes('Movie.Title.2023'), 'movie scenario unchanged');
    ok(js.includes('raw?.version === 4') && js.includes('{ version: 4, input: previewInput }'), 'LS preview store v4 read + write');

    const scenarioPreviewSamples = (input) => {
      const scenario = PREVIEW_SCENARIOS.find((s) => s.id === (input?.scenario || 'movie')) || PREVIEW_SCENARIOS[0];
      return [buildScenarioSample(input, scenario.label)];
    };
    const probe = { name: 'T {stream.resolution}', description: 'F {stream.filename} | FN {stream.folderName}' };

    const spRes = await postPreview({ ...probe, samples: scenarioPreviewSamples(applyScenarioInput('season-pack')) });
    const spText = `${spRes.samples?.[0]?.name || ''}\n${spRes.samples?.[0]?.description || ''}`;
    ok(spRes.ok && /FN Series\.Title\.S02\.2160p\.WEB-DL\.DV\.HDR10/.test(spText), 'API: season-pack card renders the pack folder', spText.slice(0, 150));
    ok(!/Movie\.Title\.2023/.test(spText), 'API: zero movie-base folderName in the rendered card');
    ok(!/S02E05|\[SubsPlease\]/.test(spText), 'API: no other scenario input leaks');

    const mvRes = await postPreview({ ...probe, samples: scenarioPreviewSamples(applyScenarioInput('movie')) });
    const mvText = `${mvRes.samples?.[0]?.name || ''}\n${mvRes.samples?.[0]?.description || ''}`;
    ok(/FN Movie\.Title\.2023\.2160p/.test(mvText), 'API: movie card unchanged');

    const realRes = await postPreview({
      name: '{stream.quality} - {stream.title}',
      description: '{?{stream.folderName}?}\n{?{stream.filename}?}\n{stream.size::>0["💾{stream.size::bytes2}"||"\"]}{?👤{stream.seeders}?}',
      samples: scenarioPreviewSamples(applyScenarioInput('season-pack')),
    });
    const realText = `${realRes.samples?.[0]?.name || ''}\n${realRes.samples?.[0]?.description || ''}`;
    ok(realRes.ok && !GAP.test(realRes.samples?.[0]?.description || ''), 'API: real-world template, no blank-band gaps');
    ok(!LEAK.test(realText), 'API: real-world template, zero token leakage');
    ok(/Series\.Title\.S02\.2160p/.test(realText), 'API: real-world template shows the pack folder');
  }

  console.log(`\ntask107_prod_verify: ${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('VERIFY ERROR', e); process.exit(1); });
