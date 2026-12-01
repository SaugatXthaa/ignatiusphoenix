#!/usr/bin/env node
// Task 648 unit — the owner-trio laws (self-contained, no network):
//   A. fli.cjs playlist-variant parsing (the 4K-ladder law: 3840x2160 → 2160,
//      1920x1080 → 1080, 852x480 → 480; BANDWIDTH passthrough; relative-URI
//      resolution)
//   B. fli.cjs server normalization ('fli.cx' → flicx; unknown names pass)
//   C. fli.cjs declared-height parse ('4K' → 2160, '1080p' → 1080, junk → 0)
//   D. bingeberang.cjs SHA-256-CTR decrypt (encrypt→decrypt round-trip with
//      the byte-exact reference scheme — seed v^k + ticket, 16-byte nonce skip,
//      big-endian counter — plus the short-payload and no-enc passthrough laws)
//   E. bingeberang.cjs XOR page-config decrypt (k/d arrays round-trip; missing
//      arrays → null)
//   F. bingeberang.cjs quality + challenge laws (2160p/4K rank 4; "Just a
//      moment" detection; 200-clean → false)
//   G. registry laws (SOURCE_TAGS + SOURCE_ADDED_AT entries; usesNuvioExtractor
//      self-registration → isNuvioRouted; gatedHosts → isGatedSourceHost)
//   H. the card-face law (source-text pin: mergedCardSubs computed BEFORE the
//      formatter and REUSED at the wire-assembly site — no second merge call)
//   I. the mkvdrama/fli/bingebang registration pins (usesNuvioExtractor on all
//      three; the Task-167 trap closed for the whole Task-646/648 class)
import assert from 'node:assert';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const fli = require('../src/nuvio/fli.cjs');
const bb = require('../src/nuvio/bingebang.cjs');
const registry = require('../src/utils/sourceRegistry.cjs');

let pass = 0, fail = 0;
const t = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

// ── A. playlist variants ──
{
  const master = 'https://s.fli.cx/s/tokenA';
  const playlist = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=3840x2160',
    '/s/v2160.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080',
    '/s/v1080.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=852x480',
    'https://other.host/v480.m3u8',
  ].join('\n');
  const vs = fli.parsePlaylistVariants(playlist, master);
  t('A1 three variants parsed', vs.length === 3, JSON.stringify(vs));
  t('A2 4K tier law (3840x2160 → 2160)', vs.some((v) => v.height === 2160 && v.bandwidth === 12000000));
  t('A3 1080p tier law', vs.some((v) => v.height === 1080));
  t('A4 480 tier law', vs.some((v) => v.height === 480));
  t('A5 relative URI resolved against origin', vs.some((v) => v.url === 'https://s.fli.cx/s/v2160.m3u8'));
  t('A6 absolute URI untouched', vs.some((v) => v.url === 'https://other.host/v480.m3u8'));
  t('A7 1440p tier law (2560x1440 → 1440)', fli.toResolutionTier(2560, 1440) === 1440);
  t('A8 width-based 4K law (4000x2000 → 2160)', fli.toResolutionTier(4000, 2000) === 2160);
}

// ── B. server normalization ──
{
  t('B1 fli.cx alias → flicx', fli.normalizeServerId('fli.cx') === 'flicx');
  t('B2 roster name → id', fli.normalizeServerId('Vega') === 'vega');
  t('B3 unknown server passes verbatim (never dropped)', fli.normalizeServerId('Nova') === 'nova');
  t('B4 empty → null', fli.normalizeServerId('') === null);
}

// ── C. declared height ──
{
  t('C1 "4K" → 2160', fli.parseDeclaredHeight('4K') === 2160);
  t('C2 "UHD" → 2160', fli.parseDeclaredHeight('uhd') === 2160);
  t('C3 "1080p" → 1080', fli.parseDeclaredHeight('1080p') === 1080);
  t('C4 "720p" → 720', fli.parseDeclaredHeight('720p') === 720);
  t('C5 null → 0', fli.parseDeclaredHeight(null) === 0);
}

// ── D. the reference CTR decrypt ──
{
  const ticket = 'ticket-abc-123';
  const K = [199, 71, 13, 231, 255, 68, 237];
  const V = [254, 34, 63, 133, 200, 39, 217, 246, 38, 61, 129, 201, 32, 213, 242, 37, 62, 132, 206, 33, 218, 166, 126, 57, 129, 205, 113, 137, 247, 37, 53, 209];
  const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
  const seed = String.fromCharCode(...V.map((x, i) => x ^ K[i % K.length]));
  const nonce = crypto.randomBytes(16);
  const plaintext = Buffer.from(JSON.stringify({ servers: [{ label: 'Alpha', source_url: 's1', quality: '2160p' }] }), 'utf8');

  // Encrypt with the EXACT reference scheme: block = sha256(seed+ticket)||nonce, BE counter.
  const block = Buffer.alloc(52);
  sha256(Buffer.from(seed + ticket)).copy(block, 0);
  nonce.copy(block, 32);
  const ct = Buffer.alloc(plaintext.length);
  for (let pos = 0, counter = 0; pos < plaintext.length; pos += 32, counter++) {
    block.writeUInt32BE(counter, 48);
    const stream = sha256(block);
    const n = Math.min(32, plaintext.length - pos);
    for (let i = 0; i < n; i++) ct[pos + i] = plaintext[pos + i] ^ stream[i];
  }
  const body = JSON.stringify({ enc: nonce.toString('base64url') + '.' /* no dot; b64url concat */ }).replace('"enc":""', '');
  // build the real body: {"enc":"<b64url(nonce+ct)>"}
  const payloadB64 = Buffer.concat([nonce, ct]).toString('base64url');
  const body2 = `{"enc":"${payloadB64}"}`;

  const dec = bb.decryptPayload(body2, ticket);
  let parsed = null; try { parsed = JSON.parse(dec); } catch { }
  t('D1 CTR round-trip (server roster survives)', parsed && Array.isArray(parsed.servers) && parsed.servers[0].label === 'Alpha', String(dec).slice(0, 80));
  t('D2 wrong ticket → garbage (not the plaintext)', !(() => { try { return JSON.parse(bb.decryptPayload(body2, 'wrong-ticket')).servers; } catch { return false; } })());
  t('D3 short payload passthrough', bb.decryptPayload('{"enc":"YWJj"}', ticket) === '{"enc":"YWJj"}');
  t('D4 no-enc body passthrough', bb.decryptPayload('{"plain":1}', ticket) === '{"plain":1}');

  const xorCfg = bb.decryptXorBlock('var k=[10,20,30],d=[94,125,117];');
  t('D5 XOR config round-trip', xorCfg === 'Tik', JSON.stringify(xorCfg));
  t('D6 XOR missing arrays → null', bb.decryptXorBlock('var a=1;') === null);
}

// ── F. quality + challenge laws ──
{
  t('F1 2160p rank 4', bb.normalizeQuality('2160p')?.rank === 4);
  t('F2 4k label', bb.normalizeQuality('4K')?.label === '2160p');
  t('F3 1080p rank 3', bb.normalizeQuality('1080p')?.rank === 3);
  t('F4 720p rank 2', bb.normalizeQuality('720p')?.rank === 2);
  t('F5 junk → null', bb.normalizeQuality(' SD ') === null);
  t('F6 challenge detect 403 just-a-moment', bb.isChallenge(403, '<title>Just a moment...</title>') === true);
  t('F7 clean 200 → false', bb.isChallenge(200, '{"servers":[]}') === false);
  t('F8 503 challenge page → true', bb.isChallenge(503, 'challenge-platform') === true);
}

// ── G. registry laws ──
{
  const tags = require('../src/utils/addonConfig.cjs').SOURCE_TAGS;
  t('G1 fli curated tags', Array.isArray(tags.fli) && tags.fli.includes('4K') && tags.fli.includes('Subtitles'));
  t('G2 bingebang curated tags', Array.isArray(tags.bingebang) && tags.bingebang.includes('Multi-Server'));
  const addedAt = registry.SOURCE_ADDED_AT;
  t('G3 fli added-at pinned past the deploy window', addedAt.fli === '2026-12-01T00:00:00Z');
  t('G4 bingebang added-at pinned', addedAt.bingebang === '2026-12-01T00:00:00Z');
  // self-registration: a fresh fake instance registers into the live sets
  const fake = { id: 'fli', usesNuvioExtractor: true, gatedHosts: ['fli.cx', 's.fli.cx'] };
  registry.registerSourceCapabilities(fake);
  t('G5 fli isNuvioRouted (Task-167 trap closed)', registry.isNuvioRouted('fli'));
  t('G6 fli host gated', registry.isGatedSourceHost('s.fli.cx'));
  const fake2 = { id: 'bingebang', usesNuvioExtractor: true, gatedHosts: ['bingebang.sx'] };
  registry.registerSourceCapabilities(fake2);
  t('G7 bingebang isNuvioRouted', registry.isNuvioRouted('bingebang'));
  t('G8 bingebang host gated', registry.isGatedSourceHost('bingebang.sx'));
}

// ── H. the card-face law (source-text pin) ──
{
  const src = fs.readFileSync('src/utils/StreamResolver.js', 'utf8');
  const mergeIdx = src.indexOf('const mergedCardSubs = mergeCardSubs(urlResult.meta?.subtitles, subsState.value, ctx);');
  const formatIdx = src.indexOf('const parsedStream = toParsedStream(meta, {');
  const assemblyIdx = src.indexOf("...(mergedCardSubs.length > 0 ? { subtitles: mergedCardSubs } : {}),");
  t('H1 merge computed before the formatter', mergeIdx >= 0 && formatIdx > mergeIdx, `merge@${mergeIdx} format@${formatIdx}`);
  t('H2 wire assembly reuses the same array', assemblyIdx > mergeIdx);
  t('H3 no second mergeCardSubs call at assembly', !/const ownSubs = urlResult\.meta\?\.subtitles;/.test(src));
  t('H4 meta restamped for the formatter', /urlResult\.meta = \{ \.\.\.urlResult\.meta, subtitles: mergedCardSubs \};/.test(src));
}

// ── I. the Task-646/648 registration class ──
{
  const mkvSrc = fs.readFileSync('src/source/MkvDrama.js', 'utf8');
  const fliSrc = fs.readFileSync('src/source/Fli.js', 'utf8');
  const bbSrc = fs.readFileSync('src/source/Bingebang.js', 'utf8');
  t('I1 mkvdrama self-registers', mkvSrc.includes('this.usesNuvioExtractor = true;'));
  t('I2 fli self-registers', fliSrc.includes('this.usesNuvioExtractor = true;'));
  t('I3 bingebang self-registers', bbSrc.includes('this.usesNuvioExtractor = true;'));
  const idx = fs.readFileSync('src/source/index.js', 'utf8');
  t('I4 fli wired in source/index', idx.includes("new Fli(fetcher)"));
  t('I5 bingebang wired in source/index', idx.includes("new Bingebang(fetcher)"));
  t('I6 versions bumped (Task 648 shipped 1.9.468; pin tracks the current pair)', JSON.parse(fs.readFileSync('package.json', 'utf8')).version === '1.9.471'
    && fs.readFileSync('src/index.js', 'utf8').includes("const VERSION = '1.9.471';"));
}

console.log(`\ntask648_owner_trio_unit: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
