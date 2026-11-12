#!/usr/bin/env node
// Task 544 — end-to-end re-verification on production 1.9.345 (owner: "Make sure regex
// and its changes shows in real working tester preview in regex. And also make sure the
// badges for streams formats works like we fixed earlier without needing of detailed
// formats … Do verify also end to end. Don't break now. Do check and verify with nuvio
// and aio streams." + the reference proof image IMG_5591: AIOStreams in Nuvio lighting
// BluRay/4K/HDR/Atmos/TrueHD/DV/7.1/HEVC/SIZE chips from plain streams).
//
// REFERENCE CONTRACTS (read at HEAD this session, not guessed):
//   NuvioMobile composeApp/src/commonMain/kotlin/com/nuvio/app/features/streams/
//     StreamBadgeRules.kt:271 badgeMatchCandidates — raw?.filename, resolve?.filename,
//     stream.behaviorHints.filename, cachedName, torrentName, stream.name, stream.title,
//     stream.description, parsed fields, sourceName, addonName (+ the JOINED string).
//     StreamParser.kt:45 description ?: title; :61-62 videoSize Long / filename string.
//     StreamBadgeChip.kt:152 the size badge needs behaviorHints.videoSize (Long).
//   AIOStreams packages/core/src/transformers/stremio.ts convertParsedStreamToStream —
//     { name, description } from the formatter are the ONLY visible text;
//     behaviorHints { videoSize: stream.size, filename: stream.filename } ride along.
//   => badges light from the WIRE CHANNELS (filename + name/title), never from a format
//      template — exactly the "without needing the detailed formats" law.
//
// Sections:
//   A. LIVE REGEX TESTER E2E (Playwright on the production /chip/regex.html document):
//      the Task-543 static sample table renders in the REAL page, presets/chips/custom
//      text/pattern edits ALL show in the tester preview in real time, zero console
//      errors; the Badges page /chip/ boots intact (badge section untouched).
//   B. BADGES WITHOUT DETAILED FORMATS (live wire × the owner's real badge packs):
//      native (no-config) resolve → behaviorHints.videoSize integers (Nuvio Long law);
//      the FILENAME CHANNEL ALONE lights gist badges (template-independent); all wire
//      candidates light more; template-configured cards keep the same filename channel;
//      the Task-509 corrected audio patterns (5.1/7.1 class) light from the same wire.
// Run: node scripts/task544_verify.mjs [BASE] [ID]
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require_ = createRequire(import.meta.url);
const ROOT = new URL('..', import.meta.url).pathname;
const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
const ID = process.argv[3] || 'tt27419466'; // the Task-528 census title — resolves warm
const CHROME = /chrome|chromium/.test(process.env.T544_ENGINE || '');

setTimeout(() => { console.log('\nWATCHDOG 560s — aborting (a phase hung)'); process.exit(1); }, 560000).unref();
let pass = 0, fail = 0;
const ok = (name, cond, got) => {
  if (cond) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got)?.slice(0, 400) + ')' : '')); }
};
const section = (s) => console.log(`\n${s}`);

/* ---------------------------------------------------------------- helpers */
const gistJson = async (url) => {
  const r = await fetch(url, { headers: { accept: 'application/json,*/*' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
const getStreams = async (qs) => {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/stream/movie/${ID}.json${qs}`, { headers: { accept: 'application/json' } });
  const j = await r.json().catch(() => null);
  return { streams: j?.streams || [], status: r.status, ms: Math.round((Date.now() - t0) / 1000) };
};
// Nuvio StreamBadgeRules.kt:271 mapped onto OUR wire's honest channels: the app also
// adds client-resolve/parsed candidates we cannot see here — wire-only is the FLOOR.
const nuvioCandidates = (s) => {
  const c = [s.behaviorHints?.filename, s.name, s.title, s.description, 'PhoeniX']
    .filter((x) => typeof x === 'string' && x.trim())
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return [...new Set(c.length > 1 ? [...c, c.join(' ')] : c)];
};
const compileLikeBadgeEngine = (json) => {
  const { compileBadgeConfig } = require_(ROOT + 'src/utils/badgeEngine.cjs');
  return compileBadgeConfig(json, 'task544-sim');
};
const matchNames = (compiled, candidates) => {
  const out = [];
  const seen = new Set();
  for (const f of compiled.filters) {
    let hit = false;
    for (const c of candidates) { try { if (f.re.test(c)) { hit = true; break; } } catch { /* same belt+braces as the engine */ } }
    if (hit && !seen.has(f.name)) { seen.add(f.name); out.push(f.name); }
    if (out.length >= 48) break;
  }
  return out;
};

/* ========================================== B first (fetches warm the resolve) */
section('B. badges WITHOUT detailed formats — live wire × the owner’s real badge packs');
const LIVE_GIST = 'https://gist.githubusercontent.com/SaugatXthaa/969dec572e235ee9d4565163f2f66dfd/raw/Badges-B&W(New&Less).json';
let liveCompiled = null;
try {
  liveCompiled = compileLikeBadgeEngine(await gistJson(LIVE_GIST));
  ok(`live gist compiles (${liveCompiled.filters.length} filters / ${liveCompiled.groups.length} groups)`, liveCompiled.filters.length >= 150, liveCompiled.filters.length);
} catch (e) {
  ok('live gist compiles', false, e.message);
}

const nat = await getStreams('');
ok(`native (no-config) resolve returned cards (HTTP ${nat.status}, ${nat.streams.length} cards in ${nat.ms}s)`, nat.streams.length >= 3, nat.streams.length);
const withFn = nat.streams.filter((s) => s.behaviorHints?.filename);
ok(`the badge FILENAME channel stamped on native cards (${withFn.length}/${nat.streams.length})`, withFn.length >= 1, withFn.length);
const sizes = nat.streams.filter((s) => s.behaviorHints?.videoSize !== undefined);
ok(`videoSize present on ${sizes.length}/${nat.streams.length} native cards and EVERY value is an integer (Nuvio Long law — StreamBadgeChip.kt:152)`,
  sizes.every((s) => Number.isInteger(s.behaviorHints.videoSize)),
  sizes.filter((s) => !Number.isInteger(s.behaviorHints.videoSize)).slice(0, 2).map((s) => s.behaviorHints.videoSize));

if (liveCompiled && withFn.length) {
  // B3 — the template-independence proof: filename channel ALONE (no name/title text,
  // no format template anywhere in the input) must light ≥1 badge.
  const fnAlone = withFn.map((s) => matchNames(liveCompiled, [s.behaviorHints.filename]));
  const lit = fnAlone.filter((n) => n.length).length;
  ok(`FILENAME-CHANNEL-ALONE lights badges on ${lit}/${withFn.length} native cards (badges need NO detailed format)`, lit >= 1, fnAlone.map((n) => n.length).join(','));
  const sample = fnAlone.flatMap((n) => n).filter((n, i, a) => a.indexOf(n) === i).slice(0, 14);
  console.log('      filename-alone badge sample:', sample.join(' · '));
  // B4 — every honest wire candidate (Nuvio law): filename + name + title + addon name.
  const all = nat.streams.map((s) => matchNames(liveCompiled, nuvioCandidates(s)));
  const litAll = all.filter((n) => n.length).length;
  ok(`ALL-WIRE-CANDIDATES light badges on ${litAll}/${nat.streams.length} native cards`, litAll >= lit, litAll);
  const sampleAll = all.flatMap((n) => n).filter((n, i, a) => a.indexOf(n) === i).slice(0, 20);
  console.log('      all-candidates badge sample:', sampleAll.join(' · '));
  // reference-image class check (IMG_5591: BluRay/4K/HDR/DV/Atmos/TrueHD/7.1/HEVC/SIZE)
  const cl = /bluray|blu-ray|remux|2160p|4k|hdr|dolby|vision|atmos|truehd|hevc|h\.?265|7\.1|5\.1/i;
  ok('the lit badge set carries the reference-image class (source/resolution/HDR/audio/codec names)', cl.test(sampleAll.join(' ')), sampleAll.slice(0, 8).join(' · '));
}

// B5 — the SAME filename channel on TEMPLATE-CONFIGURED cards (formats configured):
// the template face is the only visible text (Task-543 law) and badges still light from
// the behaviorHints.filename channel — formats and badges are independent lanes.
const cfg = await getStreams(`?formatter_name=${encodeURIComponent('TEST NAME LINE')}&formatter_description=${encodeURIComponent('FACE LINE ONLY')}`);
ok(`template-configured resolve returned cards (HTTP ${cfg.status}, ${cfg.streams.length} cards in ${cfg.ms}s)`, cfg.streams.length >= 3, cfg.streams.length);
const cfgWithFn = cfg.streams.filter((s) => s.behaviorHints?.filename);
ok(`filename channel STILL stamped on template-configured cards (${cfgWithFn.length}/${cfg.streams.length})`, cfgWithFn.length >= 1, cfgWithFn.length);
ok('template-configured cards keep the face-only law (no filename tail in title — the white circle stays dead)',
  cfg.streams.every((s) => s.title === 'FACE LINE ONLY'), cfg.streams.find((s) => s.title !== 'FACE LINE ONLY')?.title);
if (liveCompiled && cfgWithFn.length) {
  const cfgLit = cfgWithFn.map((s) => matchNames(liveCompiled, [s.behaviorHints.filename])).filter((n) => n.length).length;
  ok(`badges light from the filename channel on ${cfgLit}/${cfgWithFn.length} TEMPLATE-CONFIGURED cards too`, cfgLit >= 1, cfgLit);
}

// B6 — the Task-509 corrected pack (the owner's known 9-corrupt-pattern gist defect,
// Task 528): the 5.1/7.1-class audio patterns light from the SAME wire once imported.
try {
  const fixed = compileLikeBadgeEngine(JSON.parse(readFileSync(ROOT + 'scripts/fixtures/owner_badges_gist_task509.json', 'utf8')));
  ok(`Task-509 corrected pack compiles (${fixed.filters.length} filters)`, fixed.filters.length >= 200, fixed.filters.length);
  const fnSet = nat.streams.filter((s) => s.behaviorHints?.filename);
  const audio = fnSet.map((s) => matchNames(fixed, [s.behaviorHints.filename]));
  const audioNames = [...new Set(audio.flatMap((n) => n))];
  const audioClass = audioNames.filter((n) => /7\.1|5\.1|6\.1|2\.0|truehd|dts|dd\+|atmos|channels/i.test(n));
  ok(`corrected-pack audio badges light from the same filename channel (${audioClass.length} distinct audio badge names)`, audioClass.length >= 1, audioNames.slice(0, 16).join(' · '));
  console.log('      corrected-pack audio sample:', audioClass.slice(0, 10).join(' · '));
} catch (e) {
  ok('Task-509 corrected pack compile+match', false, e.message);
}

/* ============================================ A. live regex tester E2E (browser) */
section('A. the live regex tester — changes SHOW in the real preview (production page)');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const text = m.text() || '';
  if (/Failed to load resource/.test(text) && /fonts\.g(static|oogleapis)\.com/.test(m.location()?.url || '')) return; // external font fetch — not a page defect
  errors.push('console: ' + text.slice(0, 200));
});
try {
  await page.goto(`${BASE}/chip/regex.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#rx-streams .rs', { timeout: 30000 });
  ok('regex.html boots on production (data-v=41 law)', (await page.getAttribute('html', 'data-v')) === '42', await page.getAttribute('html', 'data-v'));
  const n0 = await page.locator('#rx-streams .rs').count();
  ok(`tester preview renders the 8 Task-543 sample streams in the REAL page (${n0})`, n0 === 8, n0);
  ok('zero page/console errors on boot', errors.length === 0, errors.slice(0, 3));

  // A3 — a preset choice SHOWS in the preview: pattern generated + per-stream tags.
  await page.click('#rx-presets .preset'); // "4K HDR"
  await page.waitForTimeout(150);
  const pat1 = await page.inputValue('#rx-out');
  ok('preset click generates the pattern live (must-have lookaheads + (?is) + junk avoid)',
    /^\(\?is\)\^\(\?=\./.test(pat1) && /\(\?!.*\b\(cam\|/.test(pat1.replace(/\\/g, '')), pat1.slice(0, 90));
  const tags1 = await page.locator('#rx-streams .rs .tag').allTextContents();
  ok(`tester tags update for the preset (${tags1.filter((t) => t !== 'no match').length} non-no-match of ${tags1.length})`, tags1.length === 8 && tags1.some((t) => t.includes('match')), tags1.join('|').slice(0, 120));
  const sum1 = await page.textContent('#rx-summary');
  ok(`summary shows what Nuvio would play ("${sum1?.trim().slice(0, 60)}")`, /Nuvio would play/.test(sum1 || ''), sum1);

  // A4 — a Build chip toggles the pattern LIVE (the change shows without any reload).
  // The Source row's 'Remux' chip starts OFF (the 4K-HDR preset only selects res+hdr),
  // so the toggle direction is deterministic: OFF → ON must ADD its lookahead.
  await page.click('button[data-tab="rx-build"]');
  await page.waitForSelector('#rx-cats .tog', { timeout: 10000 });
  const remuxSel = '#rx-cats .catrow:nth-child(2) .tog:first-child';
  const startState = await page.getAttribute(remuxSel, 'aria-pressed');
  const before = await page.inputValue('#rx-out');
  await page.click(remuxSel);
  await page.waitForTimeout(120);
  const after = await page.inputValue('#rx-out');
  ok('Build chip toggle updates the pattern in real time (chip ON adds its lookahead)',
    startState === 'false' && after.includes('remux') && after !== before, `start=${startState} ${after.slice(0, 90)}`);
  const chipOn = await page.getAttribute(remuxSel, 'aria-pressed');
  ok('the chip itself shows its ON state (aria-pressed=true)', chipOn === 'true', chipOn);

  // A5 — Custom text: edits SHOW in the preview in real time (seed 8 → edited 9).
  await page.click('#rx-src button[data-m="custom"]');
  await page.waitForTimeout(120);
  const seeded = await page.inputValue('#rx-custom');
  ok('Custom text seeds from the same static table (serialize(sampleStreams()))', (seeded.match(/^---$/gm) || []).length === 7 && /Torrentio/.test(seeded), `${(seeded.match(/^---$/gm) || []).length + 1} blocks`);
  const edited = `${seeded}\n---\nTestAddon | 2160p REMUX Dolby Vision\n📦 20.0 GB`;
  await page.fill('#rx-custom', edited);
  await page.waitForTimeout(150);
  const n1 = await page.locator('#rx-streams .rs').count();
  ok(`the edited custom text SHOWS in the tester immediately (${n1} streams = 8 + the new block)`, n1 === 9, n1);
  const newTag = await page.locator('#rx-streams .rs', { hasText: 'TestAddon' }).locator('.tag').first().textContent();
  ok(`the new stream's verdict renders ("${newTag}")`, !!newTag, newTag);

  // A6 — Pattern tab: an invalid regex is flagged, a valid one clears it.
  await page.click('button[data-tab="rx-pattern"]');
  await page.fill('#rx-out', '(?is)^([unclosed');
  await page.waitForTimeout(150);
  const bad = (await page.locator('#rx-checks li.bad').allTextContents()).join(' ');
  ok('an invalid pattern is flagged in Checks ("Not a valid pattern")', /Not a valid pattern/.test(bad), bad.slice(0, 120));
  await page.fill('#rx-out', '(?is)^(?=.*(2160p|4k|uhd))(?!.*\\b(cam|ts)\\b)');
  await page.waitForTimeout(150);
  const bad2 = (await page.locator('#rx-checks li.bad').allTextContents()).join(' ');
  ok('a valid pattern clears the flag (Checks re-render live)', !/Not a valid pattern/.test(bad2), bad2.slice(0, 120));

  // A7 — the Badges page (the badge section settings/options) boots intact.
  const errorsBefore = errors.length;
  await page.goto(`${BASE}/chip/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' }); // the Task-541 law: attached, not visible (collapsed groups stay hidden)
  const grps = await page.locator('#catalog .grp-inner').count();
  ok(`the Badges editor boots intact (${grps} catalog groups rendered)`, grps >= 5, grps);
  ok('zero page/console errors across BOTH pages', errors.length === errorsBefore && errors.length === 0, errors.slice(0, 3));
} catch (e) {
  ok('browser phase completed', false, e.message?.slice(0, 300));
} finally {
  await browser.close();
}

console.log(`\n${pass} ok, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
