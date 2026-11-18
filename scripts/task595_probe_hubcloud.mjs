#!/usr/bin/env node
// Task 595 — movies4u lane pre-verification: run the REAL HubCloud extractor
// on the live hubcloud.mov/drive/<id> pages the movies4u mdrive pages carry.
// Proves play-time resolution before any lane code is written (owner law:
// only add if it works, verify before code).
import { Fetcher } from '../src/utils/Fetcher.js';
import { HubCloud } from '../src/extractor/HubCloud.js';

const ctx = { hostUrl: new URL('https://ignatiusphoenix-7u20.onrender.com/') };

const urls = [
  ['series E01 hubcloud.mov', 'https://hubcloud.mov/drive/5wp1umu2l12l8jv'],
  ['series E02 hubcloud.mov', 'https://hubcloud.mov/drive/af5bcadgczbkadj'],
];

const fetcher = new Fetcher();
const hc = new HubCloud(fetcher, console);

for (const [name, u] of urls) {
  const t0 = Date.now();
  try {
    const cards = await hc.extractInternal(ctx, new URL(u), { title: 'probe' });
    console.log(`\n== ${name} (${Date.now() - t0}ms) → ${cards.length} card(s)`);
    for (const c of cards) {
      console.log(`   ${c.label || ''} | fmt=${c.format} | ${String(c.url).slice(0, 110)}`);
    }
  } catch (e) {
    console.log(`\n== ${name} ERROR ${e?.message || e}`);
  }
}
