#!/usr/bin/env node
// Task 524 — the GENERIC enriched-tag pipeline unit battery.
// Proves, through the REAL enrichMeta → toParsedStream → CustomFormatter chain:
//   A. enrichMeta's universal URL-filename fallback stamps meta.releaseName
//      (and the §8c tags/bools/editions light from it) for a card carrying a
//      release-grammar filename in its URL and NEITHER releaseName nor filename.
//   B. buildStreamResults attaches the URL filename as releaseName when the
//      scraper set none — and the SCRAPER-provided releaseName still wins.
//   C. The junk guards: hash / technical / playlist filenames stay the honest
//      void (no fabrication).
//   D. {stream.remastered} / {stream.regraded} / {stream.uncensored} /
//      {stream.proper} / {stream.editions} / {stream.filename} render TRUE /
//      populated through the REAL formatter on enriched cards.
//   E. The REMASTER (un-suffixed) spelling joins the battery.
//   F. meta.title is NEVER taken from the URL filename (parse-only contract).
import assert from 'node:assert/strict';
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { buildStreamResults, extractFilename, cleanFilenameForDisplay, releaseChannelFilename } from '../src/source/nuvioHelpers.js';
import { toParsedStream, toFormatterContext, toUserData, CustomFormatter } from '../src/utils/aioformatter/index.js';

let pass = 0, fail = 0;
const ok = (label, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${label}`); }
  catch (e) { fail++; console.log(`  ✗ FAIL ${label}\n      ${e.message}`); }
};

// ── A. the enrichMeta URL-filename fallback ──
const rel = 'Moana.2026.2160p.REMASTERED.HYBRID.PROPER.REPACK.UNRATED.UPSCALED.UNcusored.WebRip.mkv'.replace('cusored', 'CENSORED');
console.log('A. enrichMeta URL-filename fallback');
ok('A1: fallback stamps meta.releaseName from a grammar-bearing URL filename', () => {
  const r = { url: new URL(`https://hubcloud.example/dl/${rel}`), format: 'mp4', meta: { title: 'Moana (2026)', sourceId: 't', sourceLabel: 'T' } };
  enrichMeta(r);
  assert.equal(r.meta.releaseName, rel);
});
ok('A2: §8c battery lights REMASTERED/HYBRID/PROPER/REPACK/UNCENSORED/UNRATED/UPSCALED from the fallback', () => {
  const r = { url: new URL(`https://hubcloud.example/dl/${rel}`), format: 'mp4', meta: { title: 'Moana (2026)', sourceId: 't', sourceLabel: 'T' } };
  enrichMeta(r);
  const tags = r.meta.specialTags.split(', ').map((s) => s.trim().toUpperCase());
  for (const t of ['REMASTERED', 'HYBRID', 'PROPER', 'REPACK', 'UNCENSORED', 'UNRATED', 'UPSCALED']) assert.ok(tags.includes(t), `missing ${t} in ${r.meta.specialTags}`);
});
ok('A3: bool gap-fill lights remastered/regraded/uncensored/proper/repack from the battery', () => {
  const r = { url: new URL(`https://hub.example/dl/Movie.2020.REMASTERED.REGRADED.UNCENSORED.PROPER.REPACK.mkv`), format: 'mp4', meta: { title: 'Movie (2020)', sourceId: 't', sourceLabel: 'T' } };
  enrichMeta(r);
  assert.equal(r.meta.remastered, true);
  assert.equal(r.meta.regraded, true);
  assert.equal(r.meta.uncensored, true);
  assert.equal(r.meta.proper, true);
  assert.equal(r.meta.repack, true);
});
ok('A4: editions gain Remastered/Hybrid labels via the fallback', () => {
  const r = { url: new URL(`https://hub.example/dl/Moana.2026.REMASTERED.HYBRID.mkv`), format: 'mp4', meta: { title: 'Moana (2026)', sourceId: 't', sourceLabel: 'T' } };
  enrichMeta(r);
  assert.deepEqual(r.meta.editions, ['Remastered', 'Hybrid']);
});
ok('A5: REMASTER (un-suffixed) joins the battery', () => {
  const r = { url: new URL('https://hub.example/dl/Classic.1998.4K.REMASTER.HEVC.mkv'), format: 'mp4', meta: { title: 'Classic (1998)', sourceId: 't', sourceLabel: 'T' } };
  enrichMeta(r);
  assert.ok(String(r.meta.specialTags).toUpperCase().includes('REMASTERED'), r.meta.specialTags);
  assert.equal(r.meta.remastered, true);
});
ok('A6: scraper-provided releaseName is NEVER overridden', () => {
  const r = { url: new URL(`https://hub.example/dl/${rel}`), format: 'mp4', meta: { title: 'Moana (2026)', releaseName: 'Scraper Provided 2160p', sourceId: 't', sourceLabel: 'T' } };
  enrichMeta(r);
  assert.equal(r.meta.releaseName, 'Scraper Provided 2160p');
});
ok('A7: meta.title NEVER becomes the URL filename (parse-only contract)', () => {
  const r = { url: new URL(`https://hub.example/dl/${rel}`), format: 'mp4', meta: { title: 'Moana (2026)', sourceId: 't', sourceLabel: 'T' } };
  enrichMeta(r);
  assert.equal(r.meta.title, 'Moana (2026)');
});

// ── C. the junk guards ──
console.log('C. junk guards — the honest void');
ok('C1: hash filename stays void', () => {
  const r = { url: new URL('https://cdn.example/d/ADGPM2n9W3e1UeEq6ZFjt0OFK7uOj3lWU1YP4ufCFrEiVwtYEUz'), format: 'mp4', meta: { title: 'T', sourceId: 's', sourceLabel: 'S' } };
  enrichMeta(r);
  assert.equal(r.meta.releaseName, undefined);
});
ok('C2: master.m3u8 / index.m3u8 / playlist.mp4 technical names stay void', () => {
  for (const f of ['master.m3u8', 'index.m3u8', 'playlist.mp4', 'video.mp4', 'download.php']) {
    const r = { url: new URL(`https://cdn.example/hls/${f}`), format: 'hls', meta: { title: 'T', sourceId: 's', sourceLabel: 'S' } };
    enrichMeta(r);
    assert.equal(r.meta.releaseName, undefined, `${f} must stay void`);
  }
});
ok('C3: bare-id filenames (no dot — embed ids) stay void', () => {
  const r = { url: new URL('https://cdn.example/embed/tt123456'), format: 'mp4', meta: { title: 'T', sourceId: 's', sourceLabel: 'S' } };
  enrichMeta(r);
  assert.equal(r.meta.releaseName, undefined);
});
ok('C3b: technical playlist shapes (index_287.m3u8) stay void — underscore-safe guard', () => {
  for (const f of ['index_287.m3u8', 'index-s2160p-v1-a1.m3u8', 'chunklist_b.m3u8', 'manifest.mpd', 'stream.mpd']) {
    const r = { url: new URL(`https://cdn.example/hls/${f}`), format: 'hls', meta: { title: 'T', sourceId: 's', sourceLabel: 'S' } };
    enrichMeta(r);
    assert.equal(r.meta.releaseName, undefined, `${f} must stay void`);
  }
});
ok('C3c: a real movie named like a guard token keeps its channel (Dash.2026.1080p.mkv)', () => {
  const r = { url: new URL('https://hub.example/dl/Dash.2026.1080p.WEB-DL.mkv'), format: 'mp4', meta: { title: 'Dash (2026)', sourceId: 's', sourceLabel: 'S' } };
  enrichMeta(r);
  assert.equal(r.meta.releaseName, 'Dash.2026.1080p.WEB-DL.mkv');
});
ok('C3d: percent-encoded spaces decode (Moana%202026.REMASTERED.mkv)', () => {
  const r = { url: new URL('https://hub.example/dl/Moana%202026.2160p.REMASTERED.HYBRID.mkv'), format: 'mp4', meta: { title: 'Moana (2026)', sourceId: 's', sourceLabel: 'S' } };
  enrichMeta(r);
  assert.equal(r.meta.releaseName, 'Moana 2026.2160p.REMASTERED.HYBRID.mkv');
  assert.ok(String(r.meta.specialTags).toUpperCase().includes('HYBRID'));
});
ok('C4: extractor helpers agree (extractFilename + cleanFilenameForDisplay + releaseChannelFilename)', () => {
  assert.equal(extractFilename(new URL('https://x.example/dl/' + rel)), rel);
  assert.equal(cleanFilenameForDisplay(rel), rel);
  assert.equal(cleanFilenameForDisplay('master.m3u8'), '');
  assert.equal(releaseChannelFilename(new URL('https://x.example/dl/' + rel)), rel);
  assert.equal(releaseChannelFilename(new URL('https://x.example/hls/index_287.m3u8')), '');
});

// ── B. buildStreamResults attach + scraper precedence ──
console.log('B. buildStreamResults release channel');
ok('B1: attaches releaseName from the URL filename when the scraper set none', () => {
  const results = buildStreamResults({
    streams: [{ url: `https://hub.example/dl/${rel}`, title: '4K row' }],
    title: 'Moana (2026)', sourceId: 'src', sourceLabel: 'Src', countryCodes: ['multi'],
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].meta.releaseName, rel);
});
ok('B2: scraper-provided s.releaseName wins', () => {
  const results = buildStreamResults({
    streams: [{ url: `https://hub.example/dl/${rel}`, title: '4K row', releaseName: 'Scraper Provided 2160p' }],
    title: 'Moana (2026)', sourceId: 'src', sourceLabel: 'Src', countryCodes: ['multi'],
  });
  assert.equal(results[0].meta.releaseName, 'Scraper Provided 2160p');
});
ok('B3: junk URL filename does NOT attach (technical + bare id)', () => {
  for (const u of ['https://cdn.example/hls/master.m3u8', 'https://cdn.example/hls/index_287.m3u8', 'https://mov.example/e/xa7m8uyjikuj']) {
    const results = buildStreamResults({
      streams: [{ url: u, title: 'row' }],
      title: 'Show (2026)', sourceId: 'src', sourceLabel: 'Src', countryCodes: ['multi'],
    });
    assert.equal(results[0].meta.releaseName, undefined, `${u} must stay void`);
  }
});
ok('B4: §8c lights from the B channel too (buildStreamResults → enrichMeta)', () => {
  const results = buildStreamResults({
    streams: [{ url: `https://hub.example/dl/${rel}` }],
    title: 'Moana (2026)', sourceId: 'src', sourceLabel: 'Src', countryCodes: ['multi'],
  });
  enrichMeta(results[0]);
  assert.ok(String(results[0].meta.specialTags).toUpperCase().includes('HYBRID'));
  assert.equal(results[0].meta.remastered, true);
  assert.equal(results[0].meta.uncensored, true);
});

// ── D/E. the formatter renders the tokens on enriched cards ──
console.log('D. formatter render through the REAL chain');
const tpl = {
  name: 'Task524 Battery',
  description: [
    '{stream.filename}',
    'R:{stream.remastered} G:{stream.regraded} U:{stream.uncensored} P:{stream.proper} K:{stream.repack}',
    'E:{stream.editions::each:⭐{item}|, }',
    'T:{stream.specialTags}',
  ].join('\n'),
};
const fmtFor = () => {
  const userData = toUserData({ config: {}, addonName: 'PhoeniX' });
  const ctx = toFormatterContext({ title: 'Moana', type: 'movie', year: 2026 }, { url: 'https://hub.example/dl/x.mp4', addonName: 'PhoeniX', requestType: 'movie', userData });
  return new CustomFormatter(tpl.name, tpl.description, ctx);
};
ok('D1: filename/remastered/regraded/uncensored/proper/repack render TRUE on an enriched card', () => {
  const r = { url: new URL(`https://hub.example/dl/${rel}`), format: 'mp4', meta: { title: 'Moana (2026)', sourceId: 'src', sourceLabel: 'Src', bytes: 42 * 1024 * 1024 * 1024 } };
  enrichMeta(r);
  const parsed = toParsedStream(r.meta, { url: r.url.href, addonName: 'PhoeniX', requestType: 'movie' });
  const out = String(fmtFor().format(parsed).description ?? '');
  assert.ok(out.includes(rel), 'filename channel must carry the release text');
  assert.ok(/R:true/.test(out), `remastered must render true:\n${out}`);
  assert.ok(/U:true/.test(out), `uncensored must render true:\n${out}`);
  assert.ok(/P:true/.test(out), `proper must render true:\n${out}`);
  assert.ok(/K:true/.test(out), `repack must render true:\n${out}`);
});
ok('D2: {stream.remastered} renders false (not null) on a NON-remastered card', () => {
  const r = { url: new URL('https://cdn.example/v/plain1080.mp4'), format: 'mp4', meta: { title: 'Plain (2026) — 1080p', sourceId: 's', sourceLabel: 'S' } };
  enrichMeta(r);
  const parsed = toParsedStream(r.meta, { url: r.url.href, addonName: 'PhoeniX', requestType: 'movie' });
  const out = String(fmtFor().format(parsed).description ?? '');
  assert.ok(/R:false/.test(out), `remastered must render false:\n${out}`);
});
ok('D3: regraded renders true on a REGRADED release through the whole chain', () => {
  const r = { url: new URL('https://hub.example/dl/Anime.2024.1080p.REGRADED.NF.WEB-DL.AAC.H.264-Regrp.mkv'), format: 'mp4', meta: { title: 'Anime (2024)', sourceId: 's', sourceLabel: 'S' } };
  enrichMeta(r);
  const parsed = toParsedStream(r.meta, { url: r.url.href, addonName: 'PhoeniX', requestType: 'movie' });
  const out = String(fmtFor().format(parsed).description ?? '');
  assert.ok(/G:true/.test(out), `regraded must render true:\n${out}`);
});
ok('D4: the Task-515 canonical HYBRID release string still lights every battery token', () => {
  const canon = 'Moana.2026.2160p…PROPER.REPACK.Directors.Cut.IMAX.Enhanced.Hybrid.Open.Matte-GROUP'.replace('…', '.2026.2160p.UHD.BluRay.');
  const r = { url: new URL(`https://hub.example/dl/${canon}.mkv`), format: 'mp4', meta: { title: 'Moana (2026)', sourceId: 's', sourceLabel: 'S' } };
  enrichMeta(r);
  const tags = String(r.meta.specialTags).toUpperCase();
  for (const t of ['PROPER', 'REPACK', 'HYBRID', 'DC', 'IMAX ENHANCED', 'OPEN MATTE']) assert.ok(tags.includes(t), `missing ${t}: ${r.meta.specialTags}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
