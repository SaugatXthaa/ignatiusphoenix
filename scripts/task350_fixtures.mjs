#!/usr/bin/env node
// Task 350 — FEBBOX cookie dual-rung failover fixtures (offline; task346 style).
// The user directive: sources that use the febbox cookie must read/use BOTH
// the env rung AND the per-user config rung without conflicting — env expired
// → per-user serves; per-user expired/absent → env serves — smoothly, with no
// added latency. Implementation: utils/febboxToken.cjs (memo-ordered
// candidates) + content-walked failover in Aether / 2Peckle / Cinecat /
// cinecat.cjs. Measured premise (2026-10-25): dead tokens answer SILENT
// empties (fem 200 {sources:[],subtitles:[]}, module code=0), so content is
// the only honest discriminator.
// No external network; unit vectors + static contract checks only.
import { strict as assert } from 'assert';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r && typeof r.then === 'function') throw new Error('async test leaked into sync t()'); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};

const tokenMod = await import('../src/utils/febboxToken.cjs');
const internals = tokenMod.__febboxTokenInternals();
const aether = readFileSync(new URL('../src/source/Aether.js', import.meta.url), 'utf8');
const peckle = readFileSync(new URL('../src/source/Peckle.js', import.meta.url), 'utf8');
const cinecatJs = readFileSync(new URL('../src/source/Cinecat.js', import.meta.url), 'utf8');
const cinecatCjs = readFileSync(new URL('../src/nuvio/cinecat.cjs', import.meta.url), 'utf8');

// ── unit: candidate ordering ──
t('unit: no config + no env → zero candidates (honest zero, no dials)', () => {
  internals.reset();
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
  delete process.env.FEBBOX_API_KEY; delete process.env.FEBBOX_JWT;
  const c = tokenMod.febboxTokenCandidates({});
  assert.equal(c.length, 0);
});
t('unit: env only → single env candidate (users without a per-user token ride env exactly as before)', () => {
  internals.reset();
  process.env.FEBBOX_COOKIE = 'envtok123';
  const c = tokenMod.febboxTokenCandidates({});
  assert.equal(c.length, 1);
  assert.equal(c[0].rung, 'env');
  assert.equal(c[0].token, 'envtok123');
});
t('unit: config only → single config candidate', () => {
  internals.reset();
  delete process.env.FEBBOX_COOKIE;
  const c = tokenMod.febboxTokenCandidates({ addonConfig: { febboxUiToken: 'usertok456' } });
  assert.equal(c.length, 1);
  assert.equal(c[0].rung, 'config');
});
t('unit: both rungs → ladder order config > env, deduped by value', () => {
  internals.reset();
  process.env.FEBBOX_COOKIE = 'envtok123';
  const both = tokenMod.febboxTokenCandidates({ addonConfig: { febboxUiToken: 'usertok456' } });
  assert.deepEqual(both.map((c) => c.rung), ['config', 'env']);
  const dup = tokenMod.febboxTokenCandidates({ addonConfig: { febboxUiToken: 'envtok123' } });
  assert.equal(dup.length, 1, 'same token under both rungs must dial once');
  assert.equal(dup[0].rung, 'config');
});
t('unit: good memo reorders (the working rung leads → steady state single-dial)', () => {
  internals.reset();
  process.env.FEBBOX_COOKIE = 'envtok123';
  tokenMod.markFebboxTokenGood('envtok123');
  const c = tokenMod.febboxTokenCandidates({ addonConfig: { febboxUiToken: 'usertok456' } });
  assert.equal(c[0].rung, 'env', 'the rung that recently produced content must lead');
  assert.equal(c[1].rung, 'config');
});
t('unit: empty memo demotes (a rung that answered empty trails; ladder order kept otherwise)', () => {
  internals.reset();
  process.env.FEBBOX_COOKIE = 'envtok123';
  tokenMod.markFebboxTokenEmpty('usertok456');
  const c = tokenMod.febboxTokenCandidates({ addonConfig: { febboxUiToken: 'usertok456' } });
  assert.deepEqual(c.map((x) => x.rung), ['env', 'config']);
});
t('unit: a live good mark is never downgraded by one empty leg (content absence is ambiguous)', () => {
  internals.reset();
  tokenMod.markFebboxTokenGood('tok');
  tokenMod.markFebboxTokenEmpty('tok');
  const snap = internals.snapshot().find(([k]) => k === 'tok');
  assert.equal(snap[1].state, 'good');
});
t('unit: TTL expiry — an expired good mark stops reordering (a refreshed token recovers)', () => {
  internals.reset();
  tokenMod.markFebboxTokenGood('envtok123');
  internals.set('envtok123', 'good', Date.now() - 1); // force-expire
  const c = tokenMod.febboxTokenCandidates({ addonConfig: { febboxUiToken: 'usertok456' } });
  assert.equal(c[0].rung, 'config', 'expired good mark must fall back to ladder order');
});
t('unit: sanitize strips interior CRLF/TAB/NUL + ui= prefix + caps 300 (R14-28 rider)', () => {
  assert.equal(tokenMod.sanitizeToken('ui=abc\r\ndef\tghi\0jkl'), 'abcdefghijkl');
  assert.equal(tokenMod.sanitizeToken('  ui= padded  '), 'padded');
  assert.equal(tokenMod.sanitizeToken('x'.repeat(400)).length, 300);
});
t('unit: FIFO memo cap 64 (store doctrine)', () => {
  internals.reset();
  for (let i = 0; i < 80; i++) tokenMod.markFebboxTokenGood(`tok${i}`);
  assert.equal(internals.snapshot().length <= 64, true);
  internals.reset();
});
delete process.env.FEBBOX_COOKIE;

// ── static: consumer wiring ──
t('Aether: rides the shared resolver (import + febboxTokenCandidates per resolve)', () => {
  assert.match(aether, /import \{ febboxTokenCandidates, markFebboxTokenGood, markFebboxTokenEmpty \} from '\.\.\/utils\/febboxToken\.cjs';/);
  assert.match(aether, /const cands = febboxTokenCandidates\(ctx\);/);
  assert.ok(!aether.includes('function resolveToken(ctx)'), 'the old static ladder fn must be gone');
});
t('Aether: femJsonWalk content-walks the rungs and marks good/empty', () => {
  assert.match(aether, /async function femJsonWalk\(path, cands, log, want\)/);
  assert.match(aether, /markFebboxTokenGood\(cand\.token\);[\s\S]{0,120}return \{ data, tok: cand \}/);
});
t('Aether: module leg walks until a non-empty list wins + flips the ship cookie', () => {
  const leg = aether.slice(aether.indexOf('// 3) Leg 0'), aether.indexOf('// 4) Leg 3'));
  assert.match(leg, /for \(const cand of cands\)/);
  assert.match(leg, /cookieHeader = `ui=\$\{cand\.token\}`/);
  assert.match(leg, /markFebboxTokenEmpty\(cand\.token\)/);
});
t('Aether: subs leg accepts either list as content (sources-but-no-subs proves the token)', () => {
  const subs = aether.slice(aether.indexOf('const femPaths'), aether.indexOf('const subList'));
  assert.match(subs, /d\?\.data\?\.subtitles[\s\S]{0,80}d\?\.data\?\.sources/);
});
t('2Peckle: getCookieCandidates + per-file quality walk with good/empty marks', () => {
  assert.match(peckle, /import \{ febboxTokenCandidates, markFebboxTokenGood, markFebboxTokenEmpty \} from '\.\.\/utils\/febboxToken\.cjs';/);
  assert.match(peckle, /function getCookieCandidates\(ctx\)/);
  assert.match(peckle, /async function getVideoQualities\(shareCode, fid, cands\)/);
  assert.match(peckle, /filesToProcess\.map\(f => getVideoQualities\(sc\.code, f\.fid, cookieCands\)\)/);
  assert.ok(!/function getCookie\(ctx\)/.test(peckle), 'the old single-cookie getter must be gone');
});
t('Cinecat.js: passes BOTH rungs to the provider (febboxCands) with uiToken kept as ladder-first', () => {
  assert.match(cinecatJs, /import \{ febboxTokenCandidates \} from '\.\.\/utils\/febboxToken\.cjs';/);
  assert.match(cinecatJs, /const febboxCands = febboxTokenCandidates\(ctx\);/);
  assert.match(cinecatJs, /febboxCands, \/\/ Task 350: dual-rung failover/);
});
t('cinecat.cjs: legFebbox walks the candidates until cards are produced', () => {
  const leg = cinecatCjs.slice(cinecatCjs.indexOf('async function legFebbox'), cinecatCjs.indexOf('// ─── leg 2b'));
  assert.match(leg, /for \(const cand of febboxCands \|\| \[\]\)/);
  assert.match(leg, /markFebboxTokenGood\(cand\.token\)/);
});
t('cinecat.cjs: legFem gateway + module rungs both walk; ship cookie = winning rung', () => {
  const leg = cinecatCjs.slice(cinecatCjs.indexOf('async function legFem'), cinecatCjs.indexOf('// ─── leg 3'));
  assert.match(leg, /let winnerTok = febboxCands\[0\]\?\.token \|\| '';/);
  assert.match(leg, /for \(const cand of febboxCands\) \{[\s\S]{0,200}jfetch\(`\$\{FEM_BASE\}\$\{gwPath\}\?ui=/);
  assert.match(leg, /ssSend\(\{ module: 'TV_downloadurl_v3'[\s\S]{0,120}cand\.token\)/);
  assert.match(leg, /winnerTok = cand\.token/);
});
t('cinecat.cjs: legacy uiToken string stays supported (single-candidate fallback)', () => {
  assert.match(cinecatCjs, /\[\{ rung: 'legacy', token: String\(uiToken\)\.replace\(\/\^ui=\/, ''\) \}\]/);
});

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
