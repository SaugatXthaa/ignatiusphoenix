#!/usr/bin/env node
// Task 108 prod verify — wait for the v=113 deployment, then verify on the
// live service:
//   1. configure.html serves v=113 assets (css + js)
//   2. served CSS: overflow-x clip guard + tab-head shrink fix (root causes
//      of the iPhone horizontal slide)
//   3. served JS: rename + reorder saved formats (openRenameDialog /
//      moveTemplate, per-chip buttons, boundary disables, dialog title switch)
//   4. API (the subtitle fix, live): meta.subtitles as OBJECTS now flows to
//      the engine — {stream.subtitles} renders names, emojis, smallcaps;
//      legacy string shape still works; hostile entries dropped
const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  const r = await fetch(BASE + path);
  return { status: r.status, text: await r.text() };
}

async function waitForV111() {
  const deadline = Date.now() + 10 * 60 * 1000;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const { text } = await get('/configure');
      last = text;
      if (text.includes('configure.css?v=113') && text.includes('configure.js?v=113')) return true;
    } catch {}
    console.log(`  waiting for v=113 … (${new Date().toISOString().slice(11, 19)})`);
    await sleep(30000);
  }
  ok(false, 'v=113 deployment detected within 10 minutes', last.slice(0, 200));
  return false;
}

async function postPreview(body) {
  const r = await fetch(BASE + '/api/formatter-preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

(async () => {
  if (!(await waitForV111())) { console.log(`\ntask108_prod_verify: ${pass} PASS / ${fail} FAIL`); process.exit(1); }
  ok(true, 'v=113 deployment detected');

  const { text: js, status: jsStatus } = await get('/public/configure.js?v=113');
  const { text: css } = await get('/public/configure.css?v=113');
  ok(jsStatus === 200 && js.length > 100000, 'served configure.js fetched', `status=${jsStatus} len=${js.length}`);

  console.log('== no horizontal slide (served CSS) ==');
  ok(css.includes('overflow-x: clip'), 'served CSS: overflow-x clip guard on html/body');
  ok(css.includes('.tab-head > div:first-child { min-width: 0; max-width: 100%; }'), 'served CSS: tab-head title cell can shrink');
  ok(css.includes('max-width: min(60ch, 100%)'), 'served CSS: subtitle line capped to its container');
  ok(!css.includes('max-width: 60ch;'), 'served CSS: unbounded 60ch cap gone');
  ok(css.includes('max-width: 1680px'), 'served CSS: 1680px content width still intact');

  console.log('== rename + reorder (served JS) ==');
  ok(js.includes('function openRenameDialog(id) {'), 'openRenameDialog shipped');
  ok(js.includes('function moveTemplate(id, dir) {'), 'moveTemplate shipped');
  ok(js.includes('renameDialogId ? "Rename this format" : "Save this format"'), 'dialog title switches save↔rename');
  ok(js.includes('onClick: confirmSaveDialog }, renameDialogId ? "Rename" : "Save format")'), 'confirm button dual-mode');
  ok(js.includes('"aria-label": `Rename ${t.label}`'), 'per-chip rename button');
  ok(js.includes('onClick: () => moveTemplate(t.id, -1)') && js.includes('onClick: () => moveTemplate(t.id, 1)'), 'per-chip move buttons');
  ok(js.includes('disabled: i === 0') && js.includes('disabled: i === savedTemplates.length - 1'), 'boundary moves disabled');
  ok(js.includes('persistTemplates(savedTemplates.map((t) => (t.id === renameDialogId ? { ...t, label } : t)))'), 'rename persists');
  ok(js.includes('"Save this format"'), 'save dialog intact');

  console.log('== subtitle fix (live API) ==');
  const sample = (subtitles) => ({
    label: 'Sub probe',
    meta: {
      height: 1080, bytes: 1400000000, title: 'Test', sourceType: 'Web-DL',
      codec: 'HEVC', audioCodec: 'AAC', audioChannels: '2.0', format: 'mkv',
      countryCodes: ['ja', 'en'], subtitles,
      filename: 'Anime.Title.1080p.mkv', folderName: 'Anime.Title',
    },
    stream: { name: '', title: '' },
    url: 'https://cdn.example.com/s.mkv',
    requestType: 'series', requestId: 'tt1:1:1',
    addonName: 'Test', service: null, addon: {},
    metadata: { type: 'series', title: 'Test' },
  });
  {
    const r = await postPreview({ name: 'S:{stream.subtitles}', description: '{stream.subtitles::join(\' / \')}|{stream.subtitleEmojis::join(\'\')}|{stream.uSmallSubtitleCodes::join(\'/\')}', samples: [sample([{ lang: 'en' }, { lang: 'ja' }])] });
    const s = r?.samples?.[0];
    ok(r?.ok && s?.name === 'S:English,Japanese', 'OBJECT shape → {stream.subtitles} renders (was dead before)', JSON.stringify(s));
    ok(s?.description?.includes('English / Japanese|🇺🇸🇯🇵|ᴇɴ/ᴊᴀ'), 'names + emojis + smallcaps all live', s?.description);
  }
  {
    const r = await postPreview({ name: '', description: '{stream.subtitles::join(\', \')}', samples: [sample(['en', { lang: 'fr' }])] });
    ok(r?.samples?.[0]?.description === 'English, French', 'mixed string+object shape still works', r?.samples?.[0]?.description);
  }
  {
    const r = await postPreview({ name: '', description: '{stream.subtitles::exists[\"HAS\"||\"NONE\"]}', samples: [sample([{ lang: { hostile: 1 } }, 'eng!!', null, { lang: 'en' }])] });
    ok(r?.samples?.[0]?.description === 'HAS', 'hostile entries dropped, valid kept', r?.samples?.[0]?.description);
  }
  {
    const r = await postPreview({ name: '', description: '{stream.subtitles::exists[\"HAS\"||\"NONE\"]}', samples: [sample([])] });
    ok(r?.samples?.[0]?.description === 'NONE', 'no subtitles → exists false (conditional groups stay correct)', r?.samples?.[0]?.description);
  }

  console.log(`\ntask108_prod_verify: ${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
