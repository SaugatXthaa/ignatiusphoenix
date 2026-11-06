#!/usr/bin/env node
// Task 266 unit suite — subtitle engine (subtitleText / subtitleMerge /
// subtitleProviders / addonConfig new keys). Run: node scripts/task266_unit_subtitles.mjs
import { strict as assert } from 'node:assert';
import { deflateRawSync } from 'node:zlib';

let pass = 0, fail = 0;
// Task 267 runner fix: the old runner called fn() synchronously — an async
// test's rejection escaped the try/catch entirely and could never fail the
// suite. Tests are now queued and every one (sync or async) is awaited.
const TESTS = [];
function t(name, fn) { TESTS.push({ name, fn }); }

// ─── subtitleText ────────────────────────────────────────────────────────
const ST = await import('../src/utils/subtitleText.js');

t('tsToMs parses SRT and VTT stamps', () => {
  assert.equal(ST.tsToMs('00:00:05,240'), 5240);
  assert.equal(ST.tsToMs('0:00:05.24'), 5240);
  assert.equal(ST.tsToMs('01:02:03.004'), 3723004);
  assert.equal(ST.tsToMs('02:03.5'), 123500);
  assert.equal(ST.tsToMs('garbage'), null);
});

t('parseCues parses SRT with sequence numbers', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello\n\n2\n00:00:04,000 --> 00:00:06,000\nWorld\n';
  const cues = ST.parseCues(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].text, 'Hello');
  assert.equal(cues[1].text, 'World');
});

t('parseCues parses VTT with cue settings', () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000 position:50%\nHi there\n\n00:00:04.000 --> 00:00:05.500\nSecond\n';
  const cues = ST.parseCues(vtt);
  assert.equal(cues.length, 2);
  assert.equal(cues[1].endMs, 5500);
});

t('parseCues parses ASS dialogue and strips override tags', () => {
  const ass = '[Script Info]\nTitle: x\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:05.24,0:00:09.10,Default,,0,0,0,,{\\i1}Konnichiwa{\\i0} world, commas stay\n';
  const cues = ST.parseCues(ass);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].startMs, 5240);
  assert.equal(cues[0].text.includes('Konnichiwa'), true);
  assert.equal(cues[0].text.includes('{\\i1}'), false);
  assert.equal(cues[0].text.includes('commas stay'), true);
});

t('sanitizeCues drops spam + empty, clamps overlaps, enforces monotonic', () => {
  const raw = [
    { startMs: 6000, endMs: 9000, text: 'Visit hoofoot.ru to watch all sports livestream and highlights for free' },
    { startMs: 1000, endMs: 2000, text: 'First' },
    { startMs: 1500, endMs: 1800, text: 'Contained dup' },
    { startMs: 1800, endMs: 2600, text: 'Overlapping' },
    { startMs: 4000, endMs: 3000, text: 'Inverted' },
    { startMs: 5000, endMs: 6000, text: '' },
  ];
  const out = ST.sanitizeCues(raw);
  // First kept; Contained dropped (fully inside First); Overlapping clamped
  // to start at First's end; Inverted + empty + spam dropped.
  assert.equal(out.length, 2);
  assert.equal(out[0].text, 'First');
  assert.equal(out[1].text, 'Overlapping');
  assert.equal(out[1].startMs >= out[0].endMs, true);
});

t('sanitizeCues strips ad URLs and OS VIP promo', () => {
  const out = ST.sanitizeCues([
    { startMs: 0, endMs: 1000, text: 'https://spam.example.com/watch' },
    { startMs: 1000, endMs: 2000, text: 'Become OpenSubtitles.org VIP' },
    { startMs: 2000, endMs: 3000, text: 'Real dialogue' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].text, 'Real dialogue');
});

t('offsetCues + rescaleCues apply sync transforms', () => {
  const cues = [{ startMs: 1000, endMs: 2000, text: 'A' }];
  assert.equal(ST.offsetCues(cues, 500)[0].startMs, 1500);
  assert.equal(ST.offsetCues(cues, -2000)[0].startMs, 0);
  // 25fps sub on 23.976 video: 1000ms * (25/23.976) ≈ 1042
  const r = ST.rescaleCues(cues, 25, 23.976);
  assert.equal(Math.abs(r[0].startMs - 1042) <= 1, true);
  assert.equal(ST.rescaleCues(cues, 24, 24)[0].startMs, 1000); // no-op
});

t('cuesToVtt serializes valid WebVTT', () => {
  const vtt = ST.cuesToVtt([{ startMs: 1000, endMs: 2000, text: 'Line' }]);
  assert.equal(vtt.startsWith('WEBVTT'), true);
  assert.equal(vtt.includes('00:00:01.000 --> 00:00:02.000'), true);
  assert.equal(vtt.includes('Line'), true);
  const cues = ST.parseCues(vtt);
  assert.equal(cues.length, 1);
});

t('normalizeToVtt round-trips mixed input + decodes UTF-16', () => {
  const norm = ST.normalizeToVtt(Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHéllo\n'));
  assert.equal(norm.cueCount, 1);
  assert.equal(norm.vtt.includes('Héllo'), true);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nWide\n', 'utf16le')]);
  const norm2 = ST.normalizeToVtt(utf16);
  assert.equal(norm2.vtt.includes('Wide'), true);
  assert.equal(ST.normalizeToVtt(Buffer.from('no cues here at all')), null);
});

t('extractSubtitleFromZip picks the best .srt entry', async () => {
  // Minimal STORED-zip builder (no fflate — the fragile lockfile gains no
  // test-only dependency; local file headers + central dir + EOCD + CRC32).
  const CRC_TABLE = (() => {
    const t2 = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t2[n] = c >>> 0; }
    return t2;
  })();
  const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const dosTime = 0, dosDate = 0x5800; // fixed harmless timestamp
  const buildZip = (files) => {
    const locals = [], centrals = [];
    let offset = 0;
    for (const [name, content] of Object.entries(files)) {
      const nb = Buffer.from(name, 'utf8'); const cb = Buffer.from(content, 'utf8'); const crc = crc32(cb);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
      lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14);
      lh.writeUInt32LE(cb.length, 18); lh.writeUInt32LE(cb.length, 22); lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
      locals.push(lh, nb, cb);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10);
      ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16);
      ch.writeUInt32LE(cb.length, 20); ch.writeUInt32LE(cb.length, 24); ch.writeUInt16LE(nb.length, 28);
      ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset, 42);
      centrals.push(ch, nb);
      offset += 30 + nb.length + cb.length;
    }
    const central = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10);
    eocd.writeUInt32LE(central.length, 12); eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, central, eocd]);
  };
  // subs_big must genuinely be the largest .srt (the pre-267 runner never
  // executed this async test — its data was actually 1 byte smaller).
  const zip = buildZip({ 'readme.txt': 'ignore', 'subs_eng.srt': '1\n00:00:01,000 --> 00:00:02,000\nFrom zip\n', 'subs_big.srt': '1\n00:00:01,000 --> 00:00:03,000\nBigger — the largest payload wins inside the format class\n' });
  const picked = await ST.extractSubtitleFromZip(zip);
  const text = Buffer.from(picked).toString('utf8');
  assert.equal(text.includes('Bigger'), true);
});

// ─── subtitleMerge ───────────────────────────────────────────────────────
const SM = await import('../src/utils/subtitleMerge.js');

function cue(s, e, text) { return { startMs: s, endMs: e, text }; }

t('mergeCues stacks primary + secondary with strelingo markup', () => {
  const main = [cue(1000, 3000, 'Hello'), cue(4000, 6000, 'How are you?')];
  const trans = [cue(1000, 3000, 'Hola'), cue(4000, 6000, '¿Cómo estás?')];
  const merged = SM.mergeCues(main, trans);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].text, '<b>Hello</b>\n<i>> Hola</i>');
  assert.equal(merged[1].text.includes('<b>How are you?</b>'), true);
  assert.equal(merged[1].text.includes('> ¿Cómo estás?'), true);
});

t('mergeCues aligns a constant 3s offset via autoAlign (irregular cues)', () => {
  // Irregular spacing/durations — real subtitle cadence. Uniform synthetic
  // grids are pathologically ambiguous for ANY nearest-cue aligner (every
  // neighbor pair is duration-identical), so the test models speech.
  const starts = [1200, 5200, 9800, 14100, 21000, 24300, 29900, 36700, 41200, 47800,
    53100, 58900, 66400, 71200, 77600, 82900, 89800, 95400, 101100, 107900];
  const durs = [2100, 1500, 3200, 1800, 2400, 1300, 2900, 1700, 2200, 1600,
    2700, 1900, 1500, 2500, 1800, 2300, 1600, 2100, 1700, 2400];
  const main = starts.map((s, i) => cue(s, s + durs[i], `L${i}`));
  const shifted = main.map((c, i) => cue(c.startMs + 3000, c.endMs + 3000, `T${i}`));
  const aligned = SM.autoAlign(main, shifted);
  const deltas = aligned.map((c, i) => Math.abs(c.startMs - main[i].startMs));
  const medianDelta = deltas.slice().sort((a, b) => a - b)[Math.floor(deltas.length / 2)];
  assert.equal(medianDelta < 700, true, `median delta ${medianDelta}`);
  const merged = SM.mergeCues(main, aligned);
  assert.equal(merged.length, main.length);
  // every merged cue carries BOTH lines
  for (const m of merged) {
    assert.equal(m.text.includes('<i>> T'), true);
  }
});

t('mergeCues keeps primary-only cues and orphan translation lines', () => {
  const main = [cue(1000, 3000, 'A'), cue(5000, 7000, 'B')];
  const trans = [cue(1000, 3000, 'X'), cue(30_000, 32_000, 'Orphan translation')];
  const merged = SM.mergeCues(main, trans);
  // 2 merged + 1 orphan; B found no fallback candidate within its window →
  // ships primary-only (bold, no translation line).
  assert.equal(merged.length, 3);
  const orphan = merged.find((m) => m.text.includes('Orphan translation'));
  assert.equal(orphan.text.startsWith('<i>> '), true);
  assert.equal(!!merged.find((m) => m.text === '<b>B</b>'), true);
});

t('buildDualCues returns null on empty inputs', () => {
  assert.equal(SM.buildDualCues([], [cue(0, 100, 'x')]), null);
  assert.equal(SM.buildDualCues([cue(0, 100, 'x')], []), null);
});

// ─── addonConfig: new subtitle keys ─────────────────────────────────────
const SP = await import('../src/utils/subtitleProviders.js');
const { createRequire } = await import('node:module');
const require_ = createRequire(import.meta.url);
const { normalizeConfig } = require_('../src/utils/addonConfig.cjs');

t('normalizeConfig parses provider keys + langs + dual', () => {
  const cfg = normalizeConfig({
    wyzie_api_key: ' wyzie-abc ',
    subsource_api_key: 'ss-key',
    sub_langs_primary: 'en, ja , en,bogus',
    sub_langs_secondary: 'es,tr',
    sub_dual: 'on',
  }, { allSourceIds: new Set() });
  assert.deepEqual(cfg.subKeys, { wyzie_api_key: 'wyzie-abc', subsource_api_key: 'ss-key' });
  assert.deepEqual(cfg.subPrimaryLangs, ['en', 'ja']);
  assert.deepEqual(cfg.subSecondaryLangs, ['es', 'tr']);
  assert.equal(cfg.subDual, true);
  assert.equal(cfg.hasAny, true);
});

t('normalizeConfig accepts array language payloads (store form)', () => {
  const cfg = normalizeConfig({ sub_langs_primary: ['en', 'pt-br'], sub_dual: true }, {});
  assert.deepEqual(cfg.subPrimaryLangs, ['en', 'pt-br']);
  assert.equal(cfg.subDual, true);
});

t('normalizeConfig keeps legacy subtitles_disabled semantics', () => {
  assert.equal(normalizeConfig({ subtitles_disabled: 'on' }, {}).subtitlesDisabled, true);
  assert.equal(normalizeConfig({}, {}).subtitlesDisabled, false);
  assert.equal(normalizeConfig({}, {}).subDual, false);
  assert.equal(normalizeConfig({ sub_dual: 'off' }, {}).subDual, false);
});

t('normalizeConfig keeps the full language table (Task 267: no 24-cap; Task 285 repo languages: 80 options)', () => {
  const many = SP.SUB_LANGUAGES.slice(0, 40).map((l) => l.code).join(',');
  const cfg = normalizeConfig({ sub_langs_primary: many }, {});
  // 40 codes in → ≥38 out (legacy alias codes like in/id dedupe to one); the
  // assertion is the ANTI-cap contract: nothing clips the list to 24 or 68.
  assert.equal(cfg.subPrimaryLangs.length >= 38, true, `got ${cfg.subPrimaryLangs.length}`);
  const all = SP.SUB_LANGUAGES.map((l) => l.code).join(',');
  const cfgAll = normalizeConfig({ sub_langs_primary: all }, {});
  assert.equal(cfgAll.subPrimaryLangs.length >= 70, true, `full table survived: ${cfgAll.subPrimaryLangs.length}`);
});

// ─── subtitleProviders: refs, vault, scoring shape ──────────────────────

t('track refs round-trip and never embed keys', () => {
  const ref = { p: 'wyzie', u: 'https://sub.wyzie.io/c/x?tok=abc', l: 'en', k: 'sid-123' };
  const enc = SP.encodeTrackRef(ref);
  assert.equal(enc.includes('='), false);
  const dec = SP.decodeTrackRef(enc);
  assert.deepEqual(dec, ref);
  assert.equal(SP.decodeTrackRef('!!!not-base64url!!!'), null);
  const json = Buffer.from(enc, 'base64url').toString();
  assert.equal(json.includes('api_key'), false);
});

t('rememberSubKeys/getSubKeysFor vault round-trip + trimming', () => {
  SP.rememberSubKeys('sync-test-1', { wyzie_api_key: '  wyzie-k  ', subdl_api_key: '', garbage: 'x' });
  const got = SP.getSubKeysFor('sync-test-1');
  assert.deepEqual(got, { wyzie_api_key: 'wyzie-k' });
  assert.equal(SP.getSubKeysFor('unknown-sid'), null);
});

t('sanitizeLangList validates against the table and dedupes', () => {
  assert.deepEqual(SP.sanitizeLangList('en, JA, en, xx'), ['en', 'ja']);
  assert.deepEqual(SP.sanitizeLangList(['pt-br', 'pt-BR', 'nope']), ['pt-br']);
  assert.deepEqual(SP.sanitizeLangList(''), []);
});

t('SUB_PROVIDERS carries the five official integrations with key boxes (Task 270: OpenSubtitles removed; Task 426: Subs.ro joins — StremioSubMaker source port, owner order "all subtitles sources")', () => {
  const ids = SP.SUB_PROVIDERS.map((p) => p.id);
  assert.deepEqual(ids, ['subsource', 'subdl', 'wyzie', 'jimaku', 'subsro']);
  for (const p of SP.SUB_PROVIDERS) {
    assert.match(p.configKey, /_api_key$/);
    assert.match(p.keyUrl, /^https:/);
  }
  // Task 270: the Get key URLs are EXACTLY the user-specified targets;
  // Task 426: Subs.ro's API docs page rides the same slot.
  // Task 476: wyzie's Get key URL points at the REAL claim page — the API
  // rejects keyless searches with HTTP 401 (measured 2026-11-06) and the
  // upstream message names store.wyzie.io/redeem as the claim page.
  assert.deepEqual(SP.SUB_PROVIDERS.map((p) => p.keyUrl),
    ['https://subsource.net/', 'https://subdl.com/', 'https://store.wyzie.io/redeem', 'https://jimaku.cc/', 'https://subs.ro/api']);
  assert.equal(SP.SUB_LANGUAGES.length >= 60, true);
});

t('jimakuFileLang: token boundaries — "Frieren" never reads as an "en" marker (Task 270)', () => {
  const f = SP.jimakuFileLang;
  assert.deepEqual(f('Sousou no Frieren - 01 「冒険の終わり」 (AT-X 1280x720 x264 AAC).srt'), { code: 'ja', name: 'Japanese' }); // kana name = ja evidence, NOT unmarked
  assert.deepEqual(f('[SubsPlease] Sousou no Frieren - 01 (1080p) [F02B9CEE]_ja.srt'), { code: 'ja', name: 'Japanese' });
  assert.deepEqual(f('葬送のフリーレン.S01E01.冒険の終わり.WEBRip.Amazon.ja-jp[sdh].srt'), { code: 'ja', name: 'Japanese' });
  // Task 402: bilingual ja+en files carry alts:['en'] — the filter accepts
  // them for en-only langSets too (primary OR alt in the user's langSet).
  assert.deepEqual(f('[SubsPlease] Sousou no Frieren - 01 (1080p) [F02B9CEE]_ja-en.ass'), { code: 'ja', name: 'Japanese + English', alts: ['en'] });
  assert.deepEqual(f('[KitaujiSub] Sousou no Frieren - 01-04 TVSP [CHS, JPN].ass'), { code: 'ja', name: 'Japanese' }); // CHS = Chinese; JPN = ja evidence, NOT unmarked
  assert.deepEqual(f('[Netflix] ONE PIECE S01[1-61].zip'), { code: 'ja', name: 'Japanese', unmarked: true }); // no en/ja evidence at all — the en-only zero class
  assert.deepEqual(f('Anime.2011.1080p.BluRay.eng.srt'), { code: 'en', name: 'English' });
  assert.deepEqual(f('[E-Type] Show (English dub).ass'), { code: 'en', name: 'English' });
});

t('searchJimaku: en-only langSet ships the bilingual ja+en file (Task 402 — 0-candidate ladder fix)', async () => {
  // Offline unit: fake fetcher answers rung 1 (tmdb_id hit), the files call,
  // AND the verify-wall probes. The entry holds ONE bilingual file (claims
  // 'ja' truthfully, alts ['en']) and ONE pure-Japanese file — exactly the
  // anime-entry shape that answered ZERO for en-only users before the fix.
  const jimakuFiles = [
    { name: '[SubsPlease] Souuke Anime - 01 (1080p)_ja-en.ass', url: 'https://jimaku.cc/dl/bilingual', size: 20000 },
    { name: 'Souuke Anime - 01.ja.srt', url: 'https://jimaku.cc/dl/pure-ja', size: 18000 },
    { name: '[FansubGroup] Souuke Anime 001-012.zip', url: 'https://jimaku.cc/dl/unmarked', size: 30000 },
  ];
  const fakeFetcher = {
    async fetchWithTimeout(_ctx, url) {
      const href = String(url.href || url);
      if (href.startsWith('https://jimaku.cc/api/entries/search?tmdb_id=')) {
        return { status: 200, headers: {}, data: JSON.stringify([{ id: 42, flags: { movie: true, anime: true } }]) };
      }
      if (href.startsWith('https://jimaku.cc/api/entries/42/files')) {
        return { status: 200, headers: {}, data: JSON.stringify(jimakuFiles) };
      }
      if (href === 'https://jimaku.cc/dl/bilingual') {
        // ≥512B (the verify wall's stub-file guard) and kana-dominant (≥12
        // kana chars → det.code='ja' === claimed → clean keep verdict).
        const jaLine = 'こんにちは、始めまして。今日はいい天気ですね。どこへ行くのですか？\n';
        const enLine = 'Hello! Nice to meet you. The weather is lovely today.\n';
        return { status: 200, headers: {}, data: '1\n0:00:01,000 --> 0:00:02,000\n' + (jaLine + enLine).repeat(6) };
      }
      if (href === 'https://jimaku.cc/dl/pure-ja') {
        return { status: 200, headers: {}, data: '1\n0:00:01,000 --> 0:00:02,000\n' + 'こんにちは、お会いできて嬉しいです。どうぞよろしくお願いいたします。\n'.repeat(16) };
      }
      if (href === 'https://jimaku.cc/dl/unmarked') {
        // Task 402 wave 2: unmarked pack, English-content — claims 'en' for
        // en-only selections and the verify wall KEEPS it.
        return { status: 200, headers: {}, data: ('1\n00:00:01,000 --> 00:00:02,000\nHello world, this is dialogue file unmarked with plenty of common english words to read here today.\n').repeat(8) };
      }
      throw new Error('unexpected fetch ' + href.slice(0, 60));
    },
  };
  const base = {
    imdbId: 'tt1234567', tmdbId: 999999, type: 'movie', hostUrl: 'https://addon.test',
    keys: { jimaku_api_key: 'unit-jimaku-key' },
  };
  // en-only: the bilingual (alts) AND the unmarked pack (re-claimed 'en')
  // ship; the pure-ja MARKED file does not.
  const enOnly = await SP.fetchProviderSubtitles(fakeFetcher, { hostUrl: 'https://addon.test' }, { ...base, primaryLangs: ['en'], secondaryLangs: [], dual: false, syncId: 'unit-jimaku-en' });
  const enJimaku = enOnly.tracks.filter((t2) => t2.label?.includes('jimaku'));
  assert.equal(enJimaku.length, 2, `expected bilingual + unmarked jimaku tracks for en-only, got ${enJimaku.length}: ${JSON.stringify(enOnly.tracks.map((t2) => t2.label))} — logs: ${enOnly.logs.join(' | ').slice(0, 400)}`);
  const enBilingual = enJimaku.find((t2) => t2.langName === 'Japanese + English');
  const enUnmarked = enJimaku.find((t2) => t2.lang === 'en' && t2.langName === 'English');
  assert.equal(!!enBilingual, true, 'bilingual ships under en with honest langName');
  assert.equal(enBilingual?.lang, 'en', `bilingual rides the selected code, got ${enBilingual?.lang}`);
  assert.equal(!!enUnmarked, true, 'unmarked pack ships claimed en (verify wall kept the English content)');
  // ja-only: ALL THREE files ship (bilingual + pure-ja + unmarked) — unchanged behavior.
  const jaOnly = await SP.fetchProviderSubtitles(fakeFetcher, { hostUrl: 'https://addon.test' }, { ...base, primaryLangs: ['ja'], secondaryLangs: [], dual: false, syncId: 'unit-jimaku-ja' });
  const jaJimaku = jaOnly.tracks.filter((t2) => t2.label?.includes('jimaku'));
  assert.equal(jaJimaku.length, 3, `ja-only keeps bilingual + pure-ja + unmarked, got ${jaJimaku.length} — logs: ${jaOnly.logs.join(' | ').slice(0, 400)}`);
});

t('fetchProviderSubtitles: no keys → honest empty, no upstream calls', async () => {
  const r = await SP.fetchProviderSubtitles({}, { hostUrl: 'https://x.test' }, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://x.test',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  assert.deepEqual(r.tracks, []);
});

t('fetchProviderSubtitles: dual pairing builds a dual ref when both langs present', async () => {
  // Offline unit: monkey-patch nothing — instead verify the dual branch via a
  // shaped candidate set by calling the internal flow through a fake fetcher
  // that returns provider JSON. wyzie is the simplest 1-call adapter.
  const wyzieResp = {
    results: [
      { url: 'https://sub.wyzie.io/c/1?format=srt&tok=a', language: 'en', display: 'English', release: 'BluRay.1080p.x264', isHearingImpaired: false },
      { url: 'https://sub.wyzie.io/c/2?format=srt&tok=b', language: 'tr', display: 'Turkish', release: 'BluRay.1080p.x264', isHearingImpaired: false },
    ],
  };
  const fakeFetcher = {
    async fetchWithTimeout(_ctx, url) {
      const href = String(url.href || url);
      if (href.startsWith('https://sub.wyzie.io/search')) {
        return { status: 200, headers: {}, data: JSON.stringify(wyzieResp) };
      }
      throw new Error('unexpected fetch ' + href.slice(0, 60));
    },
  };
  const r = await SP.fetchProviderSubtitles(fakeFetcher, { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt0111161', type: 'movie', hostUrl: 'https://addon.test', syncId: 'unit-sync',
    primaryLangs: ['en'], secondaryLangs: ['tr'], dual: true,
    keys: { wyzie_api_key: 'wyzie-unit' },
  });
  assert.equal(r.tracks.length >= 3, true, `expected dual+2 singles, got ${r.tracks.length}`);
  const dual = r.tracks.find((t2) => t2.dual);
  // Task 285 (stremio-dual-subtitles repo, same-to-same): the label adopted
  // the repo's SubtitlesName format "Dual (ENG+TUR) - English + Turkish".
  assert.equal(dual.label, 'Dual (ENG+TUR) - English + Turkish');
  const dualRef = SP.decodeTrackRef(dual.url.split('/subtitle-file/')[1].replace(/\.vtt$/, ''));
  assert.equal(dualRef.p, 'dual');
  assert.equal(dualRef.a.p, 'wyzie');
  assert.equal(dualRef.b.p, 'wyzie');
  assert.equal(dualRef.a.u.includes('tok=a'), true);
  // singles exist for both languages, dual first in the list
  assert.equal(r.tracks[0].dual, true);
  const trSingle = r.tracks.find((t2) => !t2.dual && t2.lang === 'tr');
  assert.equal(!!trSingle, true);
});

t('dual cache-key fingerprint: different keys → different fp (no cross-config bleed)', async () => {
  // same fetcher as above; changing the key length must not reuse the cache
  const fakeFetcher = {
    async fetchWithTimeout(_ctx, url) {
      const href = String(url.href || url);
      if (href.startsWith('https://sub.wyzie.io/search')) {
        return { status: 200, headers: {}, data: JSON.stringify({ results: [] }) };
      }
      throw new Error('unexpected fetch');
    },
  };
  const r2 = await SP.fetchProviderSubtitles(fakeFetcher, { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt0111161', type: 'movie', hostUrl: 'https://addon.test', syncId: 'unit-sync-2',
    primaryLangs: ['en'], secondaryLangs: ['tr'], dual: true,
    keys: { wyzie_api_key: 'a-much-longer-wyzie-key' },
  });
  assert.deepEqual(r2.tracks, []); // empty result from the NEW key's own fetch
});

t('materializeTrack rejects non-allowlisted hosts (SSRF guard)', async () => {
  const fakeFetcher = {
    async fetchWithTimeout() { throw new Error('must not be called'); },
  };
  const ref = { p: 'wyzie', u: 'https://evil.example.com/x', l: 'en', k: 's' };
  const vtt = await SP.materializeTrack(fakeFetcher, {}, ref);
  assert.equal(vtt, null);
});

t('testSubKey: empty key → honest invalid without network (Task 476 re-aim: other providers keep the law; wyzie probes for real)', async () => {
  // Task 476: the OTHER four providers still answer 'No key provided' with a
  // fetcher that would fail loudly on any network call.
  const guard = { fetchWithTimeout: async () => { throw new Error('network call must not happen for empty keys'); } };
  for (const id of ['subsource', 'subdl', 'jimaku', 'subsro']) {
    const r = await SP.testSubKey(guard, {}, id, '');
    assert.equal(r.valid, false);
    assert.equal(r.message, 'No key provided');
  }
  // wyzie now earns a REAL verdict on the empty box — its API requires a key
  // (measured 401 'API key required'). The unit mock answers 401 like the live
  // upstream; the verdict is honest auth-class Invalid with the redeem hint.
  const mock = { fetchWithTimeout: async () => ({ status: 401, headers: {}, data: '{"code":401,"message":"API key required"}' }) };
  const w = await SP.testSubKey(mock, {}, 'wyzie', '');
  assert.equal(w.valid, false);
  assert.equal(w.verdictClass, 'auth');
  assert.match(w.message, /store\.wyzie\.io\/redeem/);
});

// ─── Task 267: SCC / SBV / TTML format parsers + subsource preferences ──

t('SCC pop-on captions decode with BOTH chars per CEA-608 word', () => {
  const scc = 'Scenarist_SCC V1.0\n\n00:00:01;05\t9420 9420 616c 6c6f 2066 7269 656e 6420 97a1 942f\n\n00:00:05;10\t9420 942c\n';
  const cues = ST.parseCues(scc);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].text, 'allo friend'); // 616c='al' 6c6f='lo' … — both bytes per word
  assert.equal(cues[0].startMs > 0 && cues[0].endMs > cues[0].startMs, true);
});

t('SCC roll-up flushes at display events and stays monotonic', () => {
  const ru = 'Scenarist_SCC V1.0\n\n00:00:02;00\t1425 6162 6364\n\n00:00:04;00\t6461 7461 142f\n';
  const cues = ST.sanitizeCues(ST.parseCues(ru));
  assert.equal(cues.length >= 1, true);
  for (let i = 1; i < cues.length; i++) assert.equal(cues[i].startMs >= cues[i - 1].endMs - 1, true);
});

t('SBV (YouTube SubViewer) blocks parse', () => {
  const sbv = '0:00:01.000,0:00:03.500\nHello from SBV\n\n0:00:04.000,0:00:06.000\nSecond line\n';
  const cues = ST.parseCues(sbv);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].endMs, 3500);
  assert.equal(cues[1].text, 'Second line');
});

t('TTML/DFXP parses clock, metric and dur= forms + entities', () => {
  const ttml = '<?xml version="1.0"?><tt xmlns="http://www.w3.org/ns/ttml"><body><div>'
    + '<p begin="00:00:01.000" end="00:00:03.500">Hello <br/>TTML &amp; friends</p>'
    + '<p begin="4s" dur="2.5s">Second</p>'
    + '</div></body></tt>';
  const cues = ST.parseCues(ttml);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text.includes('TTML & friends'), true);
  assert.equal(cues[1].startMs, 4000);
  assert.equal(cues[1].endMs, 6500); // dur
});

t('normalizeToVtt handles the new formats end-to-end', () => {
  const scc = ST.normalizeToVtt(Buffer.from('Scenarist_SCC V1.0\n\n00:00:01;05\t9420 9420 616c 6c6f 942f\n\n00:00:05;10\t9420 942c\n'));
  assert.equal(scc !== null && scc.cueCount >= 1, true);
  assert.equal(scc.vtt.startsWith('WEBVTT'), true);
  const sbv = ST.normalizeToVtt(Buffer.from('0:00:01.000,0:00:02.000\nHi\n'));
  assert.equal(sbv.cueCount, 1);
});

t('sanitizeSubTypes: default all four, csv/array forms, unknown dropped', async () => {
  const SP = await import('../src/utils/subtitleProviders.js');
  assert.deepEqual(SP.sanitizeSubTypes(), ['translated', 'retail', 'machine', 'forced']);
  assert.deepEqual(SP.sanitizeSubTypes('machine'), ['machine']);
  assert.deepEqual(SP.sanitizeSubTypes(['retail', 'bogus']), ['retail']);
  assert.equal(SP.sanitizeSubHi('only'), 'only');
  assert.equal(SP.sanitizeSubHi('weird'), 'include');
  assert.equal(SP.sanitizeSubPlatform('webapp'), 'webapp');
  assert.equal(SP.sanitizeSubPlatform('x'), 'app');
});

t('addonConfig parses sub_types/sub_hi/sub_platform (csv + array + invalid)', async () => {
  const { normalizeConfig } = await import('../src/utils/addonConfig.cjs');
  const a = normalizeConfig({ sub_types: 'machine,forced', sub_hi: 'only', sub_platform: 'webapp' }, {});
  assert.deepEqual(a.subTypes, ['machine', 'forced']);
  assert.equal(a.subHi, 'only');
  assert.equal(a.subPlatform, 'webapp');
  const b = normalizeConfig({ sub_types: ['translated'], sub_hi: 'bogus', sub_platform: 'bogus' }, {});
  assert.deepEqual(b.subTypes, ['translated']);
  assert.equal(b.subHi, undefined); // invalid values never land in config
  assert.equal(b.subPlatform, undefined);
  const c = normalizeConfig({ sub_langs_primary: 'en,es,fr,de,it,pt,pt-br,ru,ja,ko,zh,ar,hi,tr,nl,pl,sv,no,da,fi,cs,el,he,hu,id,sr,sk,sl,th,uk,vi,ro,bg,hr,fa,bn,ta,te,ml,kn,mr,gu,pa,ur,ne,si,ms,tl,km,my,ka,hy,az,kk,uz,et,lv,lt,is,mk,sq,bs,ca,eu,gl,af,sw,am' }, {});
  assert.equal(c.subPrimaryLangs.length, 68); // Task 267: unlimited = full table
});

t('subPrefs filter: HI exclude/only + machine/forced gates act on known flags', async () => {
  const SP = await import('../src/utils/subtitleProviders.js');
  // wyzie fake: rows carry isHearingImpaired + machineTranslated flags.
  const rows = [
    { url: 'https://sub.wyzie.io/f/a.srt', language: 'en', isHearingImpaired: false, machineTranslated: false },
    { url: 'https://sub.wyzie.io/f/b.srt', language: 'en', isHearingImpaired: true, machineTranslated: false },
    { url: 'https://sub.wyzie.io/f/c.srt', language: 'en', isHearingImpaired: false, machineTranslated: true },
  ];
  // Task 402 mock modernization: the verify wall PROBES each candidate URL
  // and stub-drops bodies < 512B — the old anything-returns-rows-JSON mock
  // got every row stub-dropped (0 tracks). The search URL returns the rows;
  // probe URLs return ≥512B DISTINCT latin subtitle bodies (distinct = the
  // Task-320 clone dedup must not collapse them). Assertions unchanged.
  const fakeFetcher = {
    async fetchWithTimeout(_c, url) {
      const href = String(url.href || url);
      if (href.startsWith('https://sub.wyzie.io/search')) return { status: 200, headers: {}, data: JSON.stringify(rows) };
      const tag = String(href).split('/f/')[1] || 'x';
      return { status: 200, headers: {}, data: ('1\n00:00:01,000 --> 00:00:02,000\nHello world, this is dialogue file ' + tag + ' with plenty of common english words to read here today.\n').repeat(8) };
    },
  };
  const base = { imdbId: 'tt0111161', type: 'movie', hostUrl: 'https://addon.test', syncId: 'unit267a', primaryLangs: ['en'], secondaryLangs: [], keys: { wyzie_api_key: 'k' } };
  // include + all types → all 3 candidates → Task 278 per-lang budget is
  // UNLIMITED, so all 3 ship (the old 2-per-lang slice would have cut one)
  const r1 = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base });
  assert.equal(r1.tracks.length, 3);
  // HI only → only the hi row survives
  const r2 = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, subHi: 'only' });
  assert.equal(r2.tracks.length, 1);
  assert.equal(/english/i.test(r2.tracks[0].label), true);
  // machine unchecked → the machine row drops
  const r3 = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, subTypes: ['translated', 'retail', 'forced'] });
  assert.equal(r3.tracks.length, 2);
  // HI exclude → the hi row drops
  const r4 = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, subHi: 'exclude' });
  assert.equal(r4.tracks.length, 2);
});

t('search fingerprint changes with prefs (no stale cached tracks)', async () => {
  const SP = await import('../src/utils/subtitleProviders.js');
  const rows = [{ url: 'https://sub.wyzie.io/f/a.srt', language: 'en', isHearingImpaired: true }];
  // Task 402 mock modernization (see the subPrefs test above): search URL vs
  // ≥512B probe bodies — the stub guard would drop the tiny rows JSON.
  const fakeFetcher = {
    async fetchWithTimeout(_c, url) {
      const href = String(url.href || url);
      if (href.startsWith('https://sub.wyzie.io/search')) return { status: 200, headers: {}, data: JSON.stringify(rows) };
      return { status: 200, headers: {}, data: ('1\n00:00:01,000 --> 00:00:02,000\nHello world, this is dialogue file a with plenty of common english words to read here today.\n').repeat(8) };
    },
  };
  const base = { imdbId: 'tt0133093', type: 'movie', hostUrl: 'https://addon.test', syncId: 'unit267b', primaryLangs: ['en'], secondaryLangs: [], keys: { wyzie_api_key: 'k' } };
  const r1 = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, subHi: 'include' });
  const r2 = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, subHi: 'only' });
  const r3 = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, subHi: 'exclude' });
  assert.equal(r1.tracks.length, 1);
  assert.equal(r2.tracks.length, 1);
  assert.equal(r3.tracks.length, 0); // exclude with the only row being HI → empty, own fetch
});

// ─── Task 423: the subtitle wipe-guard predicate (public/subWipeGuard.js) ───
const WG = await import('../public/subWipeGuard.js');

t('subWipeKind: null on absent saved or screen state', () => {
  assert.equal(WG.subWipeKind(null, { keys: 0 }), null);
  assert.equal(WG.subWipeKind({ keys: 0 }, null), null);
});

t('subWipeKind: fresh account (empty saved) never fires', () => {
  const saved = { keys: 0, primary: [], secondary: [], dual: false };
  const screen = { keys: 0, primary: ['en'], secondary: [], dual: false };
  assert.equal(WG.subWipeKind(saved, screen), null);
});

t('subWipeKind: gains never fire (adding secondary/dual/keys)', () => {
  const saved = { keys: 0, primary: ['en'], secondary: [], dual: false };
  const screen = { keys: 2, primary: ['en'], secondary: ['ko'], dual: true };
  assert.equal(WG.subWipeKind(saved, screen), null);
});

t('subWipeKind: deliberate language EDIT (ko → ar) never fires', () => {
  const saved = { keys: 0, primary: ['en'], secondary: ['ko'], dual: true };
  const screen = { keys: 0, primary: ['en'], secondary: ['ar'], dual: true };
  assert.equal(WG.subWipeKind(saved, screen), null);
});

t('subWipeKind: secondary wipe fires', () => {
  const saved = { keys: 0, primary: ['en'], secondary: ['ko'], dual: true };
  const screen = { keys: 0, primary: ['en'], secondary: [], dual: true };
  assert.equal(WG.subWipeKind(saved, screen), 'secondary');
});

t('subWipeKind: dual wipe fires (saved dual on → screen off)', () => {
  const saved = { keys: 0, primary: ['en'], secondary: [], dual: true };
  const screen = { keys: 0, primary: ['en'], secondary: [], dual: false };
  assert.equal(WG.subWipeKind(saved, screen), 'dual');
});

t('subWipeKind: keys wipe fires (saved 2 keys → screen 0)', () => {
  const saved = { keys: 2, primary: ['en'], secondary: [], dual: false };
  const screen = { keys: 0, primary: ['en'], secondary: [], dual: false };
  assert.equal(WG.subWipeKind(saved, screen), 'keys');
});

t('subWipeKind: partial key count drop does NOT fire (not a full wipe)', () => {
  const saved = { keys: 2, primary: ['en'], secondary: [], dual: false };
  const screen = { keys: 1, primary: ['en'], secondary: [], dual: false };
  assert.equal(WG.subWipeKind(saved, screen), null);
});

t('subWipeKind: non-default primary reduced to bare default fires', () => {
  const saved = { keys: 0, primary: ['en', 'ja'], secondary: [], dual: false };
  const screen = { keys: 0, primary: ['en'], secondary: [], dual: false };
  assert.equal(WG.subWipeKind(saved, screen), 'primary');
  const saved2 = { keys: 0, primary: ['ja'], secondary: [], dual: false };
  const screen2 = { keys: 0, primary: ['en'], secondary: [], dual: false };
  assert.equal(WG.subWipeKind(saved2, screen2), 'primary');
});

t('subWipeKind: the Task-423 wipe shape (en+ko+dual saved, defaults screen)', () => {
  const saved = { keys: 0, primary: ['en'], secondary: ['ko'], dual: true };
  const screen = { keys: 0, primary: ['en'], secondary: [], dual: false };
  assert.equal(WG.subWipeKind(saved, screen), 'secondary');
});

// Task 267 runner: execute every queued test in order, awaiting async ones.
for (const { name, fn } of TESTS) {
  try { await fn(); pass++; console.log(`  ok ${name}`); }
  catch (e) { fail++; console.error(`FAIL ${name}: ${e?.message || e}`); }
}

console.log(`\ntask266_unit_subtitles: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
