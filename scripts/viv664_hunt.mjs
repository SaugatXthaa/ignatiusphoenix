// Task 664 vivarium constant hunt (redeployed site, new UI + obfuscated loader):
// 1) boot page, click a catalog card's Play until signed /api/* calls fire
// 2) capture FULL x-ts/x-cv/x-nonce/x-sig per call
// 3) CDP heap snapshot -> 64-hex candidates
// 4) offline brute: HMAC(module key, "GET\npath\nts\nnonce\n<cand>") == sig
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
const calls = [];
page.on('request', (req) => {
  const u = req.url();
  if (u.startsWith('https://vivarium.st/api/')) {
    const h = req.headers();
    calls.push({ url: u, path: u.replace('https://vivarium.st', ''), method: req.method(), ts: h['x-ts'], cv: h['x-cv'], nonce: h['x-nonce'], sig: h['x-sig'] });
  }
});
page.on('response', (res) => {
  const c = calls.find((x) => x.url === res.url());
  if (c) c.status = res.status();
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(10000);

// click Play buttons on catalog cards (new UI shape)
let clicked = 0;
for (let round = 0; round < 5; round++) {
  const btns = await page.$$('button');
  const plays = [];
  for (const b of btns) {
    const t = ((await b.innerText().catch(() => '')) || '').trim();
    if (t === 'Play' || /play/i.test((await b.getAttribute('class').catch(() => '')) || '')) plays.push(b);
  }
  if (plays.length) {
    const b = plays[clicked % plays.length];
    await b.click({ force: true }).catch(() => {});
    clicked++;
    await page.waitForTimeout(5000);
  } else {
    await page.waitForTimeout(3000);
  }
  if (calls.some((c) => c.sig)) break;
}
const signed = calls.filter((c) => c.sig);
console.log('signed calls captured:', signed.length);
for (const c of signed.slice(0, 12)) console.log('  ', c.method, c.path.slice(0, 70), 'cv=' + c.cv, 'nonce=' + (c.nonce || '-').slice(0, 24), 'sig=' + String(c.sig).slice(0, 24) + '…', 'st=' + c.status);
if (!signed.length) { console.log('NO SIGNED CALLS — aborting'); await browser.close(); process.exit(1); }

// heap snapshot
const client = await ctx.newCDPSession(page);
await client.send('HeapProfiler.enable');
await client.send('HeapProfiler.collectGarbage');
const chunks = [];
client.on('HeapProfiler.addHeapSnapshotChunk', (e) => chunks.push(e.chunk));
await client.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
const text = chunks.join('');
writeFileSync('/tmp/viv664_heap.heapsnapshot', text);
console.log('heap snapshot bytes:', text.length);

const hex64 = new Set();
const re = /"([0-9a-f]{64})"/g;
let m;
while ((m = re.exec(text)) !== null) hex64.add(m[1]);
const hex12 = new Set();
const re12 = /"([0-9a-f]{12})"/g;
while ((m = re12.exec(text)) !== null) hex12.add(m[1]);
console.log('64-hex candidates:', hex64.size, '12-hex candidates:', hex12.size);

// offline brute per captured tuple
const found = [];
let tupI = 0;
for (const c of signed.slice(0, 30)) {
  tupI++;
  const shapes = [
    ['GET+nonce', viv.encodeUtf8(`${c.method.toUpperCase()}\n${c.path}\n${c.ts}\n${c.nonce || ''}\n`) ],
    ['GET+nononce', viv.encodeUtf8(`${c.method.toUpperCase()}\n${c.path}\n${c.ts}\n`)],
  ];
  for (const cand of hex64) {
    for (const [shapeName, msgPrefix] of shapes) {
      // tail rides the END of the message (after the last \n)
      const sig = viv.hmacSha256Hex(viv.encodeUtf8(Buffer.from(msgPrefix).toString('latin1') + cand));
      if (sig === c.sig) found.push({ tuple: tupI, path: c.path, cand, shape: shapeName });
    }
  }
}
console.log('FOUND:', JSON.stringify(found, null, 1));
if (!found.length) console.log('no candidate reproduced any signature — key or shape changed');
writeFileSync('/tmp/viv664_hunt.json', JSON.stringify({ found, signed: signed.slice(0, 30), cvSeen: [...new Set(signed.map((c) => c.cv))], candidates: [...hex64] }, null, 2));
await browser.close();
