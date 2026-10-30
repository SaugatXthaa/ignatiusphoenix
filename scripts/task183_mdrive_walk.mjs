// Task 183f: follow the mdrive.lol archive path (the current moviesdrive flow)
// hop-by-hop, dumping every URL form until the google final. Hunting for a
// Range-capable google class (drive.usercontent.google.com/download?id=).
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAIN = 'https://new5.moviesdrive.christmas';

async function fetchText(url, referer, opts = {}) {
  const res = await gotScraping(url, {
    headers: { 'User-Agent': UA, Referer: referer || MAIN + '/' },
    timeout: { request: 15000 },
    throwHttpErrors: false,
    followRedirect: opts.follow !== false,
    http2: true,
  });
  return { status: res.statusCode, body: res.body || '', finalUrl: res.url };
}

function dumpUrls(label, html, filter = /google|pixel|worker|gamerxyt|pixeldrain|gpdl|drive|dl\.php|fsldownload/i) {
  const urls = [...html.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)].map(m => m[0]);
  const uniq = [...new Set(urls)].filter(u => filter.test(u));
  console.log(`\n--- ${label} (${uniq.length} interesting urls) ---`);
  for (const u of uniq) console.log('  ', u.slice(0, 180));
  return uniq;
}

// 1. the 4K archive page
const arch = await fetchText('https://mdrive.lol/archive/21128/', MAIN + '/');
console.log('archive status', arch.status, 'bytes', arch.body.length);
const aUrls = dumpUrls('archive page', arch.body);

// 2. find the drive-file link (hubcloud /drive/<id> or mdrive file page)
const driveLink = aUrls.find(u => /hubcloud\.[a-z]+\/drive\/[A-Za-z0-9_]+$/.test(u));
console.log('\ndrive link:', driveLink);

if (driveLink) {
  const dp = await fetchText(driveLink, 'https://mdrive.lol/');
  console.log('drive page status', dp.status, 'bytes', dp.body.length);
  dumpUrls('hubcloud drive page', dp.body);
  // var url = '...' → gamerxyt
  const vm = dp.body.match(/var\s+url\s*=\s*'([^']+)'/);
  if (vm) {
    console.log('\nvar url:', vm[1].slice(0, 160));
    const gb = await fetchText(vm[1], 'https://hubcloud.cx/');
    console.log('gamerxyt page status', gb.status, 'bytes', gb.body.length);
    const gUrls = dumpUrls('gamerxyt bridge page', gb.body);
    // 3. pick the pixel.hubcloud URL and follow the chain hop-by-hop manually
    const pixel = gUrls.find(u => /pixel\.hubcloud\.[a-z]+\/\?id=/.test(u));
    if (pixel) {
      console.log('\npixel chain start:', pixel);
      let cur = pixel;
      for (let hop = 0; hop < 6; hop++) {
        const r = await fetch(cur, {
          method: 'GET', headers: { 'User-Agent': UA, Referer: 'https://hubcloud.cx/', Accept: 'text/html,*/*' },
          redirect: 'manual', signal: AbortSignal.timeout(12000),
        });
        const loc = r.headers.get('location');
        console.log(`hop ${hop}: ${cur.slice(0, 90)} → ${r.status} ${loc ? '→ ' + loc.slice(0, 120) : '(no redirect, body ' + (await r.text()).length + 'B)'}`);
        if (loc && r.status >= 300 && r.status < 400) { cur = loc.startsWith('http') ? loc : new URL(loc, cur).toString(); continue; }
        break;
      }
    }
  }
}
