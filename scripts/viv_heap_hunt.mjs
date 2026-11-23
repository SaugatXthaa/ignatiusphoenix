// Heap-snapshot secret hunt: boot the site, fire an ES call (capture its
// headers), take a heap snapshot, extract 64-hex string candidates, and test
// each against the captured signature under the known message shapes.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const viv = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

const page = await ctx.newPage();
let esCall = null;
page.on('request', (req) => {
  if (req.url().includes('/api/es')) {
    const h = req.headers();
    esCall = { url: req.url().replace('https://vivarium.st', ''), ts: h['x-ts'], cv: h['x-cv'], nonce: h['x-nonce'], sig: h['x-sig'] };
    console.log('ES captured:', esCall.url.slice(0, 60), 'sig=' + String(esCall.sig).slice(0, 16) + '…');
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(9000);
await page.evaluate(() => { const s = document.querySelector('div[class*="DiscordInvite"]'); if (s) s.remove(); });
await page.waitForTimeout(3000);
// click up to 4 play buttons across hero rotations until an ES fires
for (let round = 0; round < 6 && !esCall; round++) {
  const btns = await page.$$('button[class*="playBtn"]');
  if (btns.length) {
    const b = btns[round % btns.length];
    await b.click({ force: true }).catch(() => { });
    await page.waitForTimeout(5000);
  } else {
    await page.waitForTimeout(3000);
  }
  if (esCall) break;
  // try again on any media card act buttons
  const cards = await page.$$('button[class*="actBtn"], button[class*="MediaCard"] button');
  if (cards.length) { await cards[0].click({ force: true }).catch(() => { }); await page.waitForTimeout(5000); }
}
if (!esCall) { console.log('ES never fired after retries'); process.exit(1); }

// heap snapshot
const client = await ctx.newCDPSession(page);
await client.send('HeapProfiler.enable');
await client.send('HeapProfiler.collectGarbage');
const snap = await client.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
console.log('snapshot ok, len:', (snap || '').length || 'streamed');

// parse the snapshot for string nodes — use the streamed chunks instead
const chunks = [];
client.on('HeapProfiler.addHeapSnapshotChunk', (e) => chunks.push(e.chunk));
// (chunks were consumed during takeHeapSnapshot; re-take with listener armed)
chunks.length = 0;
const snapPromise = client.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
await snapPromise;
const text = chunks.join('');
writeFileSync('/tmp/viv_heap.heapsnapshot', text);
console.log('heap snapshot bytes:', text.length);

// extract strings: "string" nodes with 64-hex content
const hex64 = new Set();
const re = /"([0-9a-f]{64})"/g;
let m;
while ((m = re.exec(text)) !== null) hex64.add(m[1]);
// also 32-hex (nonce halves / cv) and 12-hex
const hex12 = new Set();
const re12 = /"([0-9a-f]{12})"/g;
while ((m = re12.exec(text)) !== null) hex12.add(m[1]);
console.log('64-hex candidates:', hex64.size, '12-hex candidates:', hex12.size);

// test each 64-hex candidate against the captured sig under known shapes
const PATHQ = esCall.url;
const TS = esCall.ts, NONCE = esCall.nonce || '', SIG = esCall.sig;
const shapes = [
  (k) => viv.encodeUtf8(`GET\n${PATHQ}\n${TS}\n${NONCE}\n${k}`),
  (k) => viv.encodeUtf8(`GET\n${PATHQ}\n${TS}\n${k}`),
];
const found = [];
for (const cand of hex64) {
  const keyBytes = viv.encodeUtf8(cand);
  for (let si = 0; si < shapes.length; si++) {
    for (const keyVariant of [keyBytes, Uint8Array.from(cand.match(/../g).map(h => parseInt(h, 16)))]) {
      try {
        const sig = viv.hmacSha256Hex(keyVariant === keyBytes ? shapes[si](cand) : viv.encodeUtf8(`GET\n${PATHQ}\n${TS}\n${NONCE}\n${cand}`));
        if (sig === SIG) {
          found.push({ cand, shape: si, hexKey: keyVariant !== keyBytes });
          console.log('*** SECRET FOUND:', cand, 'shape', si, 'rawHexKey=' + (keyVariant !== keyBytes));
        }
      } catch { }
    }
  }
}
if (!found.length) console.log('no 64-hex candidate reproduced the signature');
writeFileSync('/tmp/viv_secret_candidates.json', JSON.stringify({ candidates: [...hex64], cv: [...hex12], found, esCall }, null, 2));
await browser.close();
