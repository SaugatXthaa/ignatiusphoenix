// Task 448: capture gotaku.to API crypto (AES-GCM key derivation) via Playwright
// Init script hooks crypto.subtle BEFORE app code runs; forces deriveKey extractable=true
// then exports the raw derived AES key and stashes all importKey material.
import { chromium } from 'playwright';
import fs from 'node:fs';

const OUT = '/tmp/gotaku/keycap.json';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 },
});
const page = await ctx.newPage();

const INIT = `
window.__cap = { imports: [], derives: [], decrypts: [], exports: [] };
(async () => {
  const s = crypto.subtle;
  const origImport = s.importKey.bind(s);
  s.importKey = function (fmt, mat, alg, ext, us) {
    try {
      let m;
      if (mat instanceof ArrayBuffer) m = Array.from(new Uint8Array(mat));
      else if (ArrayBuffer.isView(mat)) m = Array.from(new Uint8Array(mat.buffer, mat.byteOffset, mat.byteLength));
      else m = String(mat);
      window.__cap.imports.push({ fmt, mat: m, alg: String(alg), ext, us: String(us) });
    } catch (e) { window.__cap.imports.push({ err: String(e) }); }
    return origImport(fmt, mat, alg, ext, us);
  };
  const origDerive = s.deriveKey.bind(s);
  s.deriveKey = function (alg, baseKey, dAlg, ext, us) {
    window.__cap.derives.push({ alg: JSON.stringify(alg), dAlg: String(dAlg), ext });
    return origDerive(alg, baseKey, dAlg, true, us); // force extractable
  };
  const origDecrypt = s.decrypt.bind(s);
  s.decrypt = function (alg, key, data) {
    window.__cap.decrypts.push({ alg: JSON.stringify(alg), len: data.byteLength });
    window.__cap.lastDecryptKey = key;
    return origDecrypt(alg, key, data);
  };
})();
`;

await page.addInitScript(INIT);

await page.goto('https://gotaku.to/title/gsrswx?ep=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
await page.waitForTimeout(4000);

// Force one more decrypt cycle: click Dub toggle if present
try {
  const dub = page.locator('button', { hasText: /^Dub$/ }).first();
  if (await dub.count()) { await dub.click(); await page.waitForTimeout(2500); }
} catch (e) { /* ignore */ }

const cap = await page.evaluate(async () => {
  const out = { ...window.__cap, rawKeys: [], importExports: [] };
  // export the derived decrypt key (extractable thanks to our hook)
  try {
    if (window.__cap.lastDecryptKey) {
      const raw = await crypto.subtle.exportKey('raw', window.__cap.lastDecryptKey);
      out.rawKeys.push(Array.from(new Uint8Array(raw)).map(x => x.toString(16).padStart(2, '0')).join(''));
    }
  } catch (e) { out.rawKeys.push('EXPORT_FAIL: ' + e); }
  // try exporting every key handle we can reach
  return out;
});

fs.writeFileSync(OUT, JSON.stringify(cap, null, 2));
console.log('imports:', cap.imports?.length, 'derives:', JSON.stringify(cap.derives), 'decrypts:', cap.decrypts?.length, 'rawKeys:', cap.rawKeys);
for (const im of cap.imports || []) {
  console.log('IMPORT fmt=%s alg=%s ext=%s us=%s mat=%s', im.fmt, im.alg, im.ext, im.us, typeof im.mat === 'string' ? JSON.stringify(im.mat.slice(0, 200)) : (im.mat || []).slice(0, 80).join(' ') + (im.mat && im.mat.length > 80 ? '...' : ''));
}
await browser.close();
