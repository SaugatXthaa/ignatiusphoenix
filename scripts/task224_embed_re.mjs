// Task 224 — RE the awish.pro + dood.wf embed pages via got-scraping.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
async function grab(name, url, referer) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, Referer: referer }, throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true });
    console.log(`\n## ${name} ${r.statusCode} final=${String(r.url).slice(0, 80)} len=${(r.body || '').length}`);
    return r.statusCode === 200 ? String(r.body || '') : null;
  } catch (e) { console.log(`## ${name} ERR ${e?.code || e?.message}`); return null; }
}

const fs = await import('fs');

const awish = await grab('awish', 'https://awish.pro/e/9wpitjtfgr2o', 'https://gogoanime.by/');
if (awish) {
  fs.writeFileSync('/tmp/awish_gs.html', awish);
  const pats = [
    [/jwplayer/g, 'jwplayer'], [/file:\s*["']([^"']{10,90})/g, 'file:'], [/sources?\s*:/g, 'sources:'],
    [/eval\(function\(p,a,c,k,e/g, 'packed-eval'], [/m3u8/g, 'm3u8'], [/<script[^>]+src="([^"]{10,90})"/g, 'script src'],
  ];
  for (const [re, name] of pats) {
    const ms = [...awish.matchAll(re)].slice(0, 3).map((m) => m[1] || name);
    console.log(`  awish ${name}: ${ms.length ? JSON.stringify(ms) : 'none'}`);
  }
}

const dood = await grab('dood.wf', 'https://dood.wf/e/h768f3oggyqr', 'https://gogoanime.by/');
if (dood) {
  fs.writeFileSync('/tmp/dood_gs.html', dood);
  const pats = [
    [/\/pass_md5\/[a-f0-9]{8,}\/[A-Za-z0-9]+/g, 'pass_md5'], [/file:\s*['"]([^'"]{10,90})/g, 'file:'],
    [/ds2play|vide0\.|dsvplay|dood\.[a-z]+/g, 'cdn-hosts'], [/confirm\(/g, 'confirm'],
  ];
  for (const [re, name] of pats) {
    const ms = [...dood.matchAll(re)].slice(0, 4).map((m) => m[1] || m[0]);
    console.log(`  dood ${name}: ${ms.length ? JSON.stringify(ms) : 'none'}`);
  }
}
