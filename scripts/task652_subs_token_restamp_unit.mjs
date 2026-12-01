#!/usr/bin/env node
// Task 652b unit floor — THE STALE-TOKEN RESTAMP.
//   A. tokenResolvesToSid: mint→decrypt round-trip + cross-sid rejection +
//      garbage/empty rejection (the stateless Task-636 decrypt law).
//   B. KEEP law: a row whose ref k was minted for the serving sid stays
//      byte-identical (same array identity, same URL — the 6h file cache +
//      trJob keys stay hot; no AI job re-bought per serve).
//   C. RESTAMP law: foreign-sid k / dead k / empty k under a keyed sid →
//      a NEW URL whose decoded ref k decrypts to the serving sid, deep over
//      the three composite shapes (xlat src.k, dual a/b/alts k).
//   D. DETERMINISM: repeated serves return the SAME re-stamped URL (the
//      per-sid-per-boot memo — one materialization/trJob key per row).
//   E. ANON skip: sid='' returns the same array untouched (k='' is the
//      honest anon mint); non-subtitle URLs and malformed refs pass through
//      without throwing.
//   F. Honest error: materializeTranslatedTrack reports the dead-token class
//      ('capability token stale — reopen the subtitles picker') instead of
//      blaming the provider setup; an empty k keeps the honest
//      'translation provider not configured'.
//   G. Wiring pins: the restamp sits at the engine's search-cache hit AND
//      durable-roster serve, and at the /stream SWR instant-serve +
//      busy-429 last-known-good; the /subtitles make-minting inherits
//      restamped srcRefs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
let pass = 0;
const fails = [];
function t(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { pass++; console.log(`  PASS ${name}`); })
    .catch((e) => { fails.push(`${name}: ${e?.message || e}`); console.log(`  FAIL ${name}: ${e?.message || e}`); });
}

const engSrc = readFileSync(`${ROOT}/src/utils/subtitleProviders.js`, 'utf8');
const idxSrc = readFileSync(`${ROOT}/src/index.js`, 'utf8');
const trSrc = readFileSync(`${ROOT}/src/utils/subtitleTranslation.js`, 'utf8');

const eng = await import(`${ROOT}/src/utils/subtitleProviders.js`);
const { installTokenForSid, tokenResolvesToSid, restampServedSubTracks, decodeTrackRef } = eng;
const { materializeTranslatedTrack } = await import(`${ROOT}/src/utils/subtitleTranslation.js`);

const SID = 'u2413105fbc184c589c1eb4bd198d5087'; // the account-sid shape ('u' + 32 hex)
const HOST = 'https://phoenix.test';

// ── A. token round-trip ──────────────────────────────────────────────────
await t('A1 mint→decrypt round-trip resolves exactly the minting sid', async () => {
  const tok = installTokenForSid(SID);
  assert(tok && tok.length > 32, 'a v2 token is minted');
  assert.equal(tokenResolvesToSid(tok, SID), true);
});
await t('A2 a token of another sid does NOT resolve (capability isolation)', async () => {
  const tok = installTokenForSid('u-otheraccount0000000000000000000000z');
  assert.equal(tokenResolvesToSid(tok, SID), false);
});
await t('A3 garbage/empty tokens resolve to nothing (fail closed)', async () => {
  assert.equal(tokenResolvesToSid('', SID), false);
  assert.equal(tokenResolvesToSid('AAAAgarbageAAAAgarbageAAAAgarbageAAAA', SID), false);
  assert.equal(tokenResolvesToSid(installTokenForSid(SID), ''), false, 'no sid → never resolves');
});

// ── B. KEEP law ──────────────────────────────────────────────────────────
await t('B1 a row minted for the serving sid stays byte-identical (same array identity)', async () => {
  const ref = { p: 'wyzie', u: 'https://sub.wyzie.io/c/1/id/2?format=srt', l: 'en', k: installTokenForSid(SID) };
  const tracks = [{ id: 'phoenix-1', lang: 'en', url: eng.trackUrlFor(HOST, ref) }];
  const out = restampServedSubTracks(tracks, SID, HOST);
  assert.equal(out, tracks, 'identity — nothing re-minted');
  assert.equal(out[0].url, tracks[0].url);
});
await t('B2 xlat row whose k AND src.k both resolve stays untouched', async () => {
  const tok = installTokenForSid(SID);
  const ref = { p: 'xlat', src: { p: 'wyzie', u: 'https://sub.wyzie.io/translate?id=tt7504726', l: 'ne', k: tok }, to: 'en', k: tok, pr: 'gemini' };
  const tracks = [{ id: 'phoenix-make-1', lang: 'en', url: eng.trackUrlFor(HOST, ref) }];
  const out = restampServedSubTracks(tracks, SID, HOST);
  assert.equal(out, tracks);
});

// ── C. RESTAMP law ───────────────────────────────────────────────────────
await t('C1 a foreign-sid k is re-minted to the serving sid (single ref)', async () => {
  const foreign = installTokenForSid('u-otheraccount0000000000000000000000z');
  const ref = { p: 'wyzie', u: 'https://sub.wyzie.io/c/1/id/2?format=srt', l: 'en', k: foreign };
  const tracks = [{ id: 'phoenix-1', lang: 'en', url: eng.trackUrlFor(HOST, ref) }];
  const out = restampServedSubTracks(tracks, SID, HOST);
  assert.notEqual(out, tracks, 'a new array is served');
  const seg = out[0].url.split('/subtitle-file/')[1].replace(/\.vtt$/, '');
  const newRef = decodeTrackRef(seg);
  assert.equal(tokenResolvesToSid(newRef.k, SID), true, 'the re-stamped k decrypts to the serving sid');
  assert.equal(newRef.p, 'wyzie');
  assert.equal(newRef.u, ref.u, 'the source pointer is untouched');
});
await t('C2 a DEAD k (decrypt fails — earlier-boot tokKey class) is re-minted', async () => {
  // A shape-plausible token (83 alnum chars) that cannot decrypt under this
  // process key — the measured stale-row class.
  const dead = 'A'.repeat(61) + 'B'.repeat(22); // 83 chars, valid base64url alphabet
  const ref = { p: 'xlat', src: { p: 'wyzie', u: 'https://sub.wyzie.io/translate?id=tt7504726&tk=x', l: 'ne', k: dead }, to: 'en', k: dead, pr: 'gemini' };
  const tracks = [{ id: 'phoenix-make-1', lang: 'en', url: eng.trackUrlFor(HOST, ref) }];
  const out = restampServedSubTracks(tracks, SID, HOST);
  const seg = out[0].url.split('/subtitle-file/')[1].replace(/\.vtt$/, '');
  const newRef = decodeTrackRef(seg);
  assert.equal(tokenResolvesToSid(newRef.k, SID), true);
  assert.equal(tokenResolvesToSid(newRef.src.k, SID), true, 'xlat src.k rides the SAME fresh token');
  assert.equal(newRef.pr, 'gemini', 'pr untouched — the job stays scoped to its provider');
  assert.equal(newRef.to, 'en');
});
await t('C3 a dual ref re-stamps a/b/alts k in one identity (alts are PAIR ARRAYS — the mint shape)', async () => {
  const dead = 'C'.repeat(83);
  const live = installTokenForSid(SID);
  // The MINT shape (subtitleProviders dual mint: alts.push([aRef, bRef])) —
  // a restamp that spread a pair-array into {0:…,1:…} broke the materializer's
  // pair destructuring ("object is not iterable", the measured 652b-deploy
  // regression this pin kills).
  const ref = { p: 'dual', a: { p: 'wyzie', u: 'https://a/1', l: 'en', k: dead }, b: { p: 'wyzie', u: 'https://a/2', l: 'ne', k: live }, m: 'en', t: 'ne', alts: [[{ p: 'wyzie', u: 'https://a/3', l: 'en', k: dead }, { p: 'wyzie', u: 'https://a/4', l: 'ne', k: dead }]] };
  const tracks = [{ id: 'phoenix-9', lang: 'en', dual: true, url: eng.trackUrlFor(HOST, ref) }];
  const out = restampServedSubTracks(tracks, SID, HOST);
  const seg = out[0].url.split('/subtitle-file/')[1].replace(/\.vtt$/, '');
  const newRef = decodeTrackRef(seg);
  assert.equal(Array.isArray(newRef.alts) && Array.isArray(newRef.alts[0]), true, 'the alt PAIR stays an array (destructure-safe)');
  for (const part of [newRef.a, newRef.b, ...newRef.alts[0]]) {
    assert.equal(tokenResolvesToSid(part.k, SID), true, 'every part rides the fresh token');
  }
  assert.equal(newRef.b.u, 'https://a/2', 'pointers untouched');
  assert.equal(newRef.m, 'en', 'm/t lang hints untouched');
});
await t('C4 an EMPTY k row under a keyed sid is re-minted (the anon-row leak class)', async () => {
  const ref = { p: 'granite', u: 'https://granite.test/1', l: 'en', k: '' };
  const tracks = [{ id: 'phoenix-2', lang: 'en', url: eng.trackUrlFor(HOST, ref) }];
  const out = restampServedSubTracks(tracks, SID, HOST);
  const seg = out[0].url.split('/subtitle-file/')[1].replace(/\.vtt$/, '');
  assert.equal(tokenResolvesToSid(decodeTrackRef(seg).k, SID), true);
});

// ── D. DETERMINISM ───────────────────────────────────────────────────────
await t('D1 repeated serves share ONE re-stamped URL (per-sid-per-boot memo)', async () => {
  const ref = { p: 'xlat', src: { p: 'wyzie', u: 'https://sub.wyzie.io/x', l: 'zh', k: 'D'.repeat(83) }, to: 'ne', k: 'D'.repeat(83), pr: 'gemini' };
  const tracks = [{ id: 'phoenix-make-3', lang: 'ne', url: eng.trackUrlFor(HOST, ref) }];
  const a = restampServedSubTracks(tracks, SID, HOST)[0].url;
  const b = restampServedSubTracks(tracks, SID, HOST)[0].url;
  assert.equal(a, b, 'the memoized token keeps the fileCache/trJob key stable within the boot');
});

// ── E. ANON + passthrough ────────────────────────────────────────────────
await t('E1 anon (sid="") skips the restamp entirely (same array)', async () => {
  const ref = { p: 'wyzie', u: 'https://a/1', l: 'en', k: '' };
  const tracks = [{ id: 'phoenix-1', lang: 'en', url: eng.trackUrlFor(HOST, ref) }];
  assert.equal(restampServedSubTracks(tracks, '', HOST), tracks);
});
await t('E2 non-subtitle URLs and malformed refs pass through untouched', async () => {
  const tracks = [
    { id: 's1', lang: 'en', url: 'https://some-source.example/embed.vtt' },
    { id: 's2', lang: 'en', url: `${HOST}/subtitle-file/%%%%invalid%%%%.vtt` },
    { id: 's3', lang: 'en', url: `${HOST}/subtitle-file/${Buffer.from(JSON.stringify({ p: 'wyzie', u: 'https://a/1', l: 'en', k: installTokenForSid(SID) })).toString('base64url')}.vtt` },
    null,
  ];
  const out = restampServedSubTracks(tracks, SID, HOST);
  assert.equal(out, tracks, 'nothing needed re-minting → identity');
});

// ── F. honest error class ────────────────────────────────────────────────
await t('F1 materializeTranslatedTrack: a dead k reports the stale-token class, not "provider not configured"', async () => {
  const ref = { p: 'xlat', src: { p: 'wyzie', u: 'https://sub.wyzie.io/x', l: 'ne', k: 'F'.repeat(83) }, to: 'ne', k: 'F'.repeat(83), pr: 'gemini' };
  const r = await materializeTranslatedTrack(ref, {
    materializeRef: async () => { throw new Error('must not reach the source fetch'); },
    storeLookup: () => null,
    sidForToken: () => null, // the decrypt-failure stand-in (tokKey rotated)
    langOk: (c) => c === 'ne',
    langName: (c) => c,
  });
  assert.equal(r.vtt, null);
  assert.match(r.error, /capability token stale/);
  assert.match(r.error, /reopen the subtitles picker/);
});
await t('F2 an anon xlat ref (k="") keeps the honest "translation provider not configured"', async () => {
  const ref = { p: 'xlat', src: { p: 'wyzie', u: 'https://sub.wyzie.io/x', l: 'ne', k: '' }, to: 'ne', k: '', pr: 'gemini' };
  const r = await materializeTranslatedTrack(ref, {
    materializeRef: async () => { throw new Error('must not reach the source fetch'); },
    storeLookup: () => null,
    sidForToken: () => null,
    langOk: (c) => c === 'ne',
    langName: (c) => c,
  });
  assert.match(r.error, /translation provider not configured/);
});
await t('F3 the F-class branch runs BEFORE any source fetch (chain gate first — source order)', async () => {
  const anchor = trSrc.indexOf('const chain = effectiveProviderChain(trCfg);');
  const gate = trSrc.indexOf('capability token stale', anchor);
  const fetch = trSrc.indexOf('const srcVtt = await materializeRef(src);', anchor);
  assert(anchor > 0 && gate > anchor && fetch > gate, `chain gate (${anchor}) < stale-token error (${gate}) < source fetch (${fetch})`);
});

// ── G. wiring pins ───────────────────────────────────────────────────────
await t('G1 the engine search-cache hit restamps before serving', async () => {
  const anchor = engSrc.indexOf('const cached = searchCache.get(fp);');
  assert(anchor > 0);
  const block = engSrc.slice(anchor, anchor + 1200);
  assert(block.includes('restampServedSubTracks(cached.tracks'), 'the cached row is restamped');
  assert(block.includes("searchCache.set(fp, { ...cached, tracks: restamped }"), 'the cache entry is upgraded to the restamped row');
});
await t('G2 the durable roster serve restamps before seeding + serving', async () => {
  const anchor = engSrc.indexOf('const durTracks = restampServedSubTracks(dur.tracks');
  assert(anchor > 0, 'the durable serve carries the restamp');
  assert(engSrc.includes('tracks: durTracks, logs: dLogs'), 'seed + serve use the restamped array');
});
await t('G3 the /stream SWR instant-serve + busy-429 serve restamp the card subs', async () => {
  const swr = idxSrc.indexOf('return res.json({ streams: restampStreamSubTracks(swrHit.serveStreams');
  const busy = idxSrc.indexOf('return res.json({ streams: restampStreamSubTracks(busyHit.serveStreams');
  assert(swr > 0, 'SWR instant-serve restamps');
  assert(busy > swr, 'busy-429 last-known-good restamps');
});
await t('G4 the restamp helper is module-level (not re-created per request)', async () => {
  assert(/^function restampStreamSubTracks\(/m.test(idxSrc), 'declared at module scope');
});

console.log(`\ntask652_subs_token_restamp_unit: ${pass} passed, ${fails.length} failed`);
if (fails.length) { fails.forEach((f) => console.log(`  FAILED: ${f}`)); process.exit(1); }
