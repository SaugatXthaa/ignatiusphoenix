#!/usr/bin/env node
/**
 * Task 186e: Wishonly same-egress token gate — local verification.
 *  1. HAPPY PATH: live Dark Knight /e/ id from SANDBOX egress — extraction and
 *     probe share this process's egress, so a live token must PASS the gate
 *     and ship a card (proves the gate doesn't break genuine delivery).
 *  2. FAIL PATH (page tier): dead id → page says "no longer available" → honest zero.
 *  3. FAIL PATH (token tier): direct probe of a bogus /stream/<bogus>/master.m3u8
 *     → 403 → gate false (this is the branch that self-silences the Render tarpit).
 */
import { Wishonly } from '../src/extractor/Wishonly.js';

const fetcher = new FetcherShim();
const log = [];
const logger = { log: (m) => log.push(String(m)), info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
const w = new Wishonly(fetcher, logger);
const ctx = { hostUrl: new URL('http://localhost:7000/'), id: 'task186e', ip: '127.0.0.1', config: {} };
const meta = { sourceId: 'movix', sourceLabel: 'Movix' };

let pass = 0, fail = 0;
const t = (name, ok, extra = '') => { if (ok) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${extra}`); } };

// 1. HAPPY PATH — live id, same-egress
try {
  const cards = await w.extract(ctx, new URL('https://wishonly.site/e/164ahdvjmu5t'), { ...meta });
  t('live id ships a card through the gate', cards.length === 1 && cards[0].url?.href?.includes('/proxy?'),
    `got ${cards.length} cards`);
  if (cards.length === 1) {
    const u = cards[0].url;
    t('card carries referer param', u.searchParams.get('referer') === 'https://lecteurvideo.com/');
    t('hls card carries hls=1', u.searchParams.get('hls') === '1', `got ${u.searchParams.get('hls')}`);
    t('format is hls', /\.m3u8|master\.txt/i.test(u.searchParams.get('url') || ''));
  }
} catch (e) {
  t('live id ships a card through the gate', false, `THREW ${String(e?.message || e).slice(0, 80)}`);
}

// 2. FAIL PATH — dead id (page tier)
{
  const cards = await w.extract(ctx, new URL('https://wishonly.site/e/vsg991qckw57'), { ...meta });
  t('dead id ships honest zero', cards.length === 0, `got ${cards.length}`);
}

// 3. FAIL PATH — bogus token (token tier gate)
{
  const bogus = new URL('https://wishonly.site/stream/bogustoken123/deadbeef/1700000000/123456/master.m3u8');
  const cards = await w.extract(ctx, bogus, { ...meta });
  // The bogus token 403s at the probe → NotFoundError → honest zero. But note:
  // extract() on a /stream/ path — supports() only claims /e|d|f/ paths, so a
  // direct extract() call still exercises extractInternal. Probe → 403 → zero.
  t('bogus token gated to honest zero', cards.length === 0, `got ${cards.length}`);
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);

// minimal fetcher shim (the extractor uses got-scraping directly, fetcher unused)
function FetcherShim() { return {}; }
