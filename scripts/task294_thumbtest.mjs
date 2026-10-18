// Task 294 — does ::-webkit-slider-thumb box-shadow render WITHOUT appearance:none?
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 420, height: 300 } });
await page.setContent(`<!doctype html><html><body style="background:#101418;padding:40px">
<style>
  input[type=range]{width:100%;accent-color:#a9c2ff;height:28px}
  #t2::-webkit-slider-thumb{box-shadow:0 0 0 8px rgba(169,194,255,.25)}
  #t3::-webkit-slider-thumb{box-shadow:0 0 0 8px rgba(169,194,255,.25) !important;-webkit-appearance:none;appearance:none;width:16px;height:16px;border-radius:50%;background:#a9c2ff;margin-top:-6px}
  #t3::-webkit-slider-runnable-track{height:4px;border-radius:99px;background:linear-gradient(90deg,#a9c2ff 50%,rgba(255,255,255,.2) 50%)}
  #t4{filter:drop-shadow(0 0 6px rgba(169,194,255,.6))}
</style>
<p style="color:#fff">1 plain native</p><input id="t1" type="range" value="50">
<p style="color:#fff">2 thumb box-shadow (native appearance)</p><input id="t2" type="range" value="50">
<p style="color:#fff">3 custom thumb (appearance:none)</p><input id="t3" type="range" value="50">
<p style="color:#fff">4 drop-shadow filter on input</p><input id="t4" type="range" value="50">
</body></html>`);
await page.waitForTimeout(300);
await page.screenshot({ path: '/home/z/my-project/task294/thumb_glow_test.png' });
await browser.close();
console.log('saved');
