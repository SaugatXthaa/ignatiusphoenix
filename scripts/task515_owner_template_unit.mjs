#!/usr/bin/env node
// Task 515 — unit proof: the owner's EXACT uploaded template rendered through
// the REAL enrichMeta → toParsedStream → CustomFormatter pipeline for the
// three release texts measured live in production today. Before the fix the
// ★ filename-regex battery rendered empty on every real card (no source
// stamps meta.filename); SDR releases carried no visualTag; HDR10P spelled
// releases fell to plain HDR10.
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { toParsedStream, toFormatterContext, toUserData, CustomFormatter } from '../src/utils/aioformatter/index.js';
import { Format } from '../src/types.js';
import { readFileSync } from 'fs';

const tpl = JSON.parse(readFileSync('/home/z/my-project/upload/phoenix-format-test-mine-20261110-015230.json', 'utf8'));

// Real release texts measured on production 2026-11-10 (/debug/source census):
const releases = [
  ['4khdhubone Moana REMUX DV HDR10P', 'Moana (2026) Hybrid 2160p UHD BluRay REMUX DV HDR10P 10bit HEVC [Hindi-Tamil-Telugu JHS DDP 5.1 + English TrueHD Atmos 7.1] x265 (FraMeSToR-4kHdHub).mkv'],
  ['4khdhubone Moana MA WEB-DL SDR', 'Moana (2026) 2160p MA WEB-DL SDR 10bit HEVC [Hindi-Tamil-Telugu JHS DDP 5.1 + English TrueHD Atmos 7.1] x265 (BYNDR-4kHdHub).mkv'],
  ['4khdhubone Spider-Noir B.and.W AMZN', 'Spider-Noir S01 1080p B.and.W AMZN WEB-DL Hindi DDP5.1-English DDP5.1 Atmos H.264-4kHdHub.Com.zip'],
  ['CineWave-style title-grammar line', 'Moana (2026) Hybrid 2160p UHD BluRay REMUX DV HDR10P 10bit HEVC [Hindi-Tamil-Telugu JHS DDP 5.1 + English TrueHD Atmos 7.1] x265 (FraMeSToR-4kHdHub).mkv'],
];

const extrasBase = {
  url: 'https://card.example/stream',
  addonName: 'PhoeniX',
  addon: { name: 'PhoeniX', presetId: 'phoenix' },
  requestType: 'movie', requestId: 'tt27419466',
};

let pass = 0, fail = 0;
const expect = (label, cond) => { if (cond) { pass++; console.log(`  ✓ ${label}`); } else { fail++; console.log(`  ✗ FAIL: ${label}`); } };

for (const [label, rel] of releases) {
  const isCineWave = label.startsWith('CineWave');
  const meta = isCineWave
    ? { title: `4KHDHub 4K [FSL] [💾 42.49 GB] ${rel}`, releaseName: rel.slice(0, 200), sourceLabel: 'CineWave', height: 2160, sourceType: 'BluRay', bytes: 42_490_000_000, countryCodes: ['multi', 'hi', 'en'] }
    : { title: `Moana (2026) (4KHDHub 2160p ) [42.49 GB]`, releaseName: rel, sourceLabel: '4KHDHub', height: 2160, sourceType: 'BluRay', bytes: 42_490_000_000, countryCodes: ['multi', 'hi', 'en'] };
  const urlResult = { url: new URL(extrasBase.url), format: Format.mp4, meta };
  enrichMeta(urlResult);
  const m = urlResult.meta;
  console.log(`\n=== ${label} ===`);
  console.log(`  enrich: hdr=${JSON.stringify(m.hdr)} audioCodec=${JSON.stringify(m.audioCodec)} channels=${JSON.stringify(m.audioChannels)} platform=${JSON.stringify(m.streamingPlatform)} specialTags=${JSON.stringify(m.specialTags)}`);
  const userData = toUserData({ config: {}, addonName: 'PhoeniX' });
  const ctx = toFormatterContext({ title: 'Moana', type: 'movie', year: 2026 }, { ...extrasBase, userData });
  const parsed = toParsedStream(m, { ...extrasBase, config: {}, userData, serverIdentity: 'FSL' });
  console.log(`  adapter: filename=${JSON.stringify(parsed.filename)} visualTags=${JSON.stringify(parsed.parsedFile?.visualTags)} audioTags=${JSON.stringify(parsed.parsedFile?.audioTags)}`);
  const out = new CustomFormatter(tpl.name, tpl.description, ctx).format(parsed);
  const d = String(out.description ?? '');
  const star = d;
  console.log('  ---- rendered description (first 7 lines) ----');
  for (const line of d.split('\n').slice(0, 7)) console.log('   |', line);
  // The owner's ★ battery must evaluate on the REAL filename channel
  if (label.includes('B.and.W')) expect('★ ʙʟᴀᴄᴋ & ᴡʜɪᴛᴇ row lit', /ʙʟᴀᴄᴋ\s*&\s*ᴡʜɪᴛᴇ/.test(star));
  if (label.includes('REMUX DV HDR10P') && !isCineWave) {
    expect('★ ʜʏʙʀɪᴅ row lit', /ʜʏʙʀɪᴅ/.test(star));
    expect('🔅 Dolby Vision in visualTags', /Dolby Vision/.test(d));
    expect('HDR10+ form rendered (the HDR10P spelling)', /HDR10\+/.test(d));
    expect('network honest void on non-network release (no fake 🎭)', !/🎭/.test(d));
  }
  if (label.includes('MA WEB-DL SDR')) {
    expect('🔅 SDR stamped from the release text', /SDR/.test(d));
    expect('🔈 TrueHD (english-primary last-track-wins)', /TrueHD/.test(d));
    expect('🎶 7.1 channels', /7\.1/.test(d));
  }
  if (isCineWave) expect('★ ʜʏʙʀɪᴅ lit on CineWave filename channel', /ʜʏʙʀɪᴅ/.test(star));
}

console.log(`\nRESULT: pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
