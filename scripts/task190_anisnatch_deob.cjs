#!/usr/bin/env node
// Task 190m — deobfuscate the loadSVs call site: load main.min.js in a VM
// with DOM stubs (it will crash at first DOM touch — fine: the string-table
// decoder is defined at the top), then resolve decoder(0x…) → strings and
// locate the api/loadSVs invocation + its payload construction.
const fs = require('fs');
const vm = require('vm');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';

(async () => {
  const { gotScraping } = await import('got-scraping');
  const r = await gotScraping({ url: `${BASE}/assets/script/main.min.js?v1.4.5`, headers: { 'User-Agent': UA }, timeout: { request: 20000 }, retry: { limit: 0 }, throwHttpErrors: false });
  const js = String(r.body || '');
  fs.writeFileSync('/tmp/anisnatch_main.js', js);
  console.log(`main.min.js saved: ${js.length}B`);

  // find the core decoder: aliased everywhere as var _0xXXXX=_0x5b1cac
  const aliasM = js.match(/var (_0x[a-f0-9]+)=(_0x[a-f0-9]+);/);
  console.log('alias sample:', aliasM && aliasM[0], '→ core decoder =', aliasM && aliasM[2]);
  const core = aliasM ? aliasM[2] : '_0x5b1cac';
  const fnM = js.includes('function ' + core + '(');
  console.log('core decoder defined:', fnM);

  // sandbox: crash silently after top-level defs
  const ctx = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    document: new Proxy({}, { get() { throw new Error('DOM-stop'); } }),
    window: new Proxy({}, { get() { throw new Error('DOM-stop'); } }),
    $: new Proxy(function () {}, { get() { throw new Error('DOM-stop'); }, apply() { throw new Error('DOM-stop'); } }),
    localStorage: new Proxy({}, { get() { throw new Error('DOM-stop'); } }),
    navigator: { userAgent: UA },
    location: { href: BASE + '/home', protocol: 'https:', host: 'anisnatch.top', pathname: '/home' },
  };
  try { vm.createContext(ctx); vm.runInContext(js, ctx, { timeout: 5000 }); } catch (e) { /* expected DOM-stop */ }

  // probe the decoder: build a table dump + find target strings
  const probe = vm.runInContext(`typeof ${core} === 'function' ? ${core} : null`, ctx);
  if (!probe) { console.log('decoder not reachable — different structure'); process.exit(1); }
  // decode a wide range and index the string table
  const dump = vm.runInContext(`
    (function(){
      var out = [];
      for (var i = 0; i < 0x700; i++) {
        try { var v = ${core}(i); if (typeof v === 'string') out.push([i, v]); } catch (e) {}
      }
      return out;
    })()
  `, ctx);
  const table = new Map(dump);
  console.log(`decoded ${table.size} entries`);

  // find interesting strings and their indices
  const targets = ['api/loadSVs', 'Session expired', 'Reload your browser', 'api/search', 'token'];
  for (const [ix, v] of dump) {
    if (targets.some(t => v === t || v.includes(t))) console.log(`  [${ix}] = ${JSON.stringify(v.slice(0, 80))}`);
  }
  fs.writeFileSync('/tmp/anisnatch_strings.json', JSON.stringify(dump));
  process.exit(0);
})();
