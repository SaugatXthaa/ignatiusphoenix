// Task 255 — resolve gofile's own demo folder through the FIXED module.
// pickVideo picks the biggest video child; a store-*.gofile.io link = restored.
const path = require('node:path');
const kat = require(path.join(process.cwd(), 'src/nuvio/katdrama.cjs'));
(async () => {
  const t0 = Date.now();
  const link = await kat.resolveGofile('2mQuIL').catch((e) => { console.log('threw:', e.message); return null; });
  console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s] resolveGofile(2mQuIL) → ${link ? String(link).slice(0, 130) : '(null)'}`);
  if (link) {
    const { execFileSync } = require('node:child_process');
    try {
      const head = execFileSync('curl', ['-sS', '-m', '25', '-o', '/dev/null', '-I', '-L', '-w', 'HTTP:%{http_code} CT:%{content_type} LEN:%{size_download}', link], { encoding: 'utf8', timeout: 40000 });
      console.log('[HEAD]', head.slice(-100));
    } catch (e) { console.log('[HEAD] ERR', String(e.message).slice(0, 80)); }
  }
})();
