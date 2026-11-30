#!/usr/bin/env node
// Task 646 unit — mkvdrama.cjs pure-function laws (self-contained, no network):
//   A. AES-256-GCM decrypt (encrypt→decrypt round-trip + the reference's
//      tag-included ciphertext law + wrong-tag rejection)
//   B. block parsing (the reference's soraddlx/soraurlx HTML shapes, incl. the
//      multi-block episode-range layout + quality tiers + Link 1/2 duplicates)
//   C. quality ranking (4K-first law: 2160p > 1440p > 1080p > 720p > 480p)
//   D. episode-number selection (S01E06 / EP 6 / Episode 06 / bare 6 / null)
//   E. container link selection (episode filter → quality filter → host rank
//      pixeldrain-first; missing-episode and missing-quality tolerance)
//   F. pixeldrain direct mapping (u/<id> → api/file/<id>)
//   G. title/year slug pick (the reference similarity + year bonus; low-
//      confidence rejection floor)
//   H. challenge detection ("Just a moment" / cf-chl markers)
import assert from 'node:assert';
import { createCipheriv, randomBytes } from 'node:crypto';

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const mod = require('../src/nuvio/mkvdrama.cjs');

// ── A. AES-GCM ──
{
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const plaintext = Buffer.from(JSON.stringify({ n: 'mkv_token', v: 'abc123' }), 'utf8');
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plaintext), c.final(), c.getAuthTag()]);
  const dec = mod.gcmDecrypt(key, iv, enc.toString('base64'));
  assert.strictEqual(dec, plaintext.toString('utf8'), 'A: round-trip');
  const shortKey = randomBytes(16);
  const c2 = createCipheriv('aes-128-gcm', shortKey, iv);
  const enc2 = Buffer.concat([c2.update(Buffer.from('x')), c2.final(), c2.getAuthTag()]);
  assert.strictEqual(mod.gcmDecrypt(shortKey, iv, enc2.toString('base64')), 'x', 'A: aes-128 law');
  let threw = false;
  try { mod.gcmDecrypt(key, iv, enc.toString('base64').slice(0, -4) + 'AAAA'); } catch { threw = true; }
  assert.ok(threw, 'A: wrong tag rejects');
  console.log('A. aes-gcm PASS');
}

// ── B. block parsing ──
{
  const html = [
    '<div class="soraddlx sorxaa"><h3>Episode 01</h3>',
    '<div class="soraurlx"><strong>1080p</strong><a href="https://mkvdrama.net/sig/_c/tok1080a">Link 1</a><a href="https://mkvdrama.net/sig/_c/tok1080b">Link 2</a></div>',
    '<div class="soraurlx"><strong>720p</strong><a href="https://mkvdrama.net/sig/_c/tok720">Link 1</a></div>',
    '</div>',
    '<div class="soraddlx sorxddx"><h3>Episode 01 - 06</h3>',
    '<div class="soraurlx"><strong>4K 2160p</strong><a href="https://mkvdrama.net/sig/_c/tok4k">Pack</a></div>',
    '<div class="soraurlx"><strong>480p</strong><a href="https://mkvdrama.net/sig/_c/tok480">Pack</a></div>',
    '</div>',
  ].join('\n');
  const blocks = mod.parseBlocks(html);
  assert.strictEqual(blocks.length, 2, 'B: two blocks');
  assert.strictEqual(blocks[0].label, 'Episode 01');
  assert.strictEqual(blocks[0].qualities.length, 2);
  assert.strictEqual(blocks[0].qualities[0].quality, '1080p');
  assert.strictEqual(blocks[0].qualities[0].links.length, 2, 'B: link duplicates kept');
  assert.strictEqual(blocks[1].label, 'Episode 01 - 06');
  assert.strictEqual(blocks[1].qualities[0].quality, '4K 2160p');
  console.log('B. block parse PASS');
}

// ── C. quality rank ──
{
  assert.strictEqual(mod.qualityRank('4K 2160p'), 2160, 'C: 4K == 2160p tier');
  const order = ['2160p', '1440p', '1080p', '720p', '480p'];
  const ranks = order.map((q) => mod.qualityRank(q));
  for (let i = 1; i < ranks.length; i++) assert.ok(ranks[i - 1] > ranks[i], `C: ${order[i - 1]} > ${order[i]}`);
  console.log('C. quality rank PASS', ranks.join('>'));
}

// ── D. episode numbers ──
{
  assert.strictEqual(mod.episodeNumber('S01E06'), 6);
  assert.strictEqual(mod.episodeNumber('EP 12'), 12);
  assert.strictEqual(mod.episodeNumber('Episode 07'), 7);
  assert.strictEqual(mod.episodeNumber('e9'), 9);
  assert.strictEqual(mod.episodeNumber(null), null);
  console.log('D. episode number PASS');
}

// ── E. container link selection ──
{
  const payload = {
    title: 'Signal (KR)',
    links: [
      { label: 'Signal S01E01 1080p', host: 'gofile.io', url: 'https://gofile.io/d/x1', episode: '1', quality: '1080p', size: '1.1GB' },
      { label: 'Signal E01 720p', host: 'send.cm', url: 'https://send.cm/d/x2', episode: '1', quality: '720p', size: '700MB' },
      { label: 'Signal E01 1080p', host: 'pixeldrain.com', url: 'https://pixeldrain.com/u/abc', episode: '1', quality: '1080p', size: '1.0GB' },
      { label: 'Signal E02 1080p', host: 'pixeldrain.com', url: 'https://pixeldrain.com/u/def', episode: '2', quality: '1080p', size: '1.0GB' },
    ],
  };
  const pick = mod.selectContainerLink(payload, { episode: '1', quality: '1080p' });
  assert.strictEqual(pick.host, 'pixeldrain.com', 'E: pixeldrain ranks first among matching');
  const noEp = mod.selectContainerLink({ title: 't', links: payload.links.slice(0, 2) }, { episode: null, quality: null });
  assert.strictEqual(noEp.host, 'send.cm', 'E: host rank without filters (send 1 < gofile 3)');
  const noQualityMatch = mod.selectContainerLink({ title: 't', links: [payload.links[0]] }, { episode: '1', quality: '999p' });
  assert.strictEqual(noQualityMatch.url, 'https://gofile.io/d/x1', 'E: quality miss falls back to candidates');
  console.log('E. container select PASS');
}

// ── F. pixeldrain direct ──
{
  assert.strictEqual(mod.directMediaUrl('https://pixeldrain.com/u/AbCd1234'), 'https://pixeldrain.com/api/file/AbCd1234');
  assert.strictEqual(mod.directMediaUrl('https://pixeldrain.com/api/file/AbCd1234'), 'https://pixeldrain.com/api/file/AbCd1234');
  assert.strictEqual(mod.directMediaUrl('https://send.cm/d/x2'), null);
  console.log('F. pixeldrain direct PASS');
}

// ── G. slug pick ──
{
  const results = [
    { slug: 'signal-kr-2016', title: 'Signal (KR)', releaseDate: '2016-01-22' },
    { slug: 'signal-2026-movie', title: 'Signal', releaseDate: '2026-03-01' },
    { slug: 'signals', title: 'Signals', releaseDate: '2019-05-05' },
  ];
  const pick = mod.pickSlugByTitleYear(results, 'Signal', 2016);
  assert.strictEqual(pick.slug, 'signal-kr-2016', 'G: year-verified pick');
  const reject = mod.pickSlugByTitleYear([{ slug: 'other-thing', title: 'Completely Different Show', releaseDate: '2016-01-01' }], 'Signal', 2016);
  assert.strictEqual(reject, null, 'G: low-confidence rejected');
  console.log('G. slug pick PASS');
}

// ── H. challenge detection ──
{
  assert.ok(mod.isChallengeBody('<html><title>Just a moment...</title></html>'));
  assert.ok(mod.isChallengeBody('<div class="cf-chl-widget">x</div>'));
  assert.ok(!mod.isChallengeBody('<html><body>Episode list here</body></html>'));
  console.log('H. challenge detect PASS');
}

console.log('task646_mkvdrama_unit: ALL PASS');
