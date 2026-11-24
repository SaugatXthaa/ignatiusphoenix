// Task 622 — LANE 2 follow-up: the fastdl embed leg (the ONLY surviving mirror
// family on the measured GodFather post) — does resolveFastdl's contract hold?
// Also: does the .autos base still serve the post page (301→.cyou walk)?
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const gs = (await import('got-scraping')).gotScraping;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function grab(url, { ua = DESKTOP, referer = '', noFollow = false, timeoutMs = 15000 } = {}) {
  try {
    const res = await gs(url, {
      headers: {
        'user-agent': ua,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
        ...(referer ? { referer } : {}),
      },
      timeout: { request: timeoutMs },
      throwHttpErrors: false,
      followRedirect: !noFollow,
      http2: false,
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '', loc: res.headers['location'] || '', finalUrl: res.url || '' };
  } catch (e) {
    return { status: 0, error: String(e?.code || e?.message || e).slice(0, 120) };
  }
}

// 1. the post page through the code's base (.autos) — redirect walk to .cyou
console.log('══ 1. post page via rogmovies.autos base (code constant) ══');
const post1 = await grab('https://rogmovies.autos/download-godfather-2022-hindi-movie-480p-720p-1080p/', { referer: 'https://rogmovies.autos/' });
console.log(`  → ${post1.status} (${post1.body.length}b) final=${String(post1.finalUrl).slice(0, 70)}${post1.error ? ' ERR:' + post1.error : ''}`);
await sleep(1500);

// 2. nexdrive page with the code's .autos referer
console.log('══ 2. nexdrive.beer page with code referer (.autos) ══');
const nd = await grab('https://nexdrive.beer/genxfm784776250334/', { referer: 'https://rogmovies.autos/' });
console.log(`  → ${nd.status} (${nd.body.length}b)${nd.error ? ' ERR:' + nd.error : ''}`);
const fastdl = (nd.body || '').match(/https?:\/\/fastdl\.[a-z]+\/embed(?:\.php)?\?download=[A-Za-z0-9]+/i);
console.log(`  fastdl link: ${fastdl ? fastdl[0] : '(none)'}`);
await sleep(1500);

// 3. the fastdl embed page — resolveFastdl's contract (reurl var / source / file:)
if (fastdl) {
  console.log('══ 3. fastdl.beer embed page shape ══');
  const fd = await grab(fastdl[0], { referer: 'https://nexdrive.beer/' });
  console.log(`  GET ${fastdl[0]} → ${fd.status} (${fd.body.length}b)${fd.error ? ' ERR:' + fd.error : ''}${fd.finalUrl ? ' final=' + String(fd.finalUrl).slice(0, 60) : ''}`);
  const b = fd.body || '';
  const reurl = b.match(/reurl\s*=\s*["']([^"']+)["']/i);
  const src = b.match(/<source[^>]*src="([^"]+)"/i);
  const file = b.match(/file\s*:\s*["']([^"']+\.(?:mp4|mkv|m3u8))["']/i);
  const mp4 = b.match(/https?:\/\/[^"'<>\s]+\.(?:mp4|mkv)[^"'<>\s]*/i);
  const dlLink = b.match(/link=([^"'&\s]+https?[^"'&\s]*)/i);
  console.log(`  reurl var:   ${reurl ? reurl[1].slice(0, 140) : '(absent)'}`);
  console.log(`  <source> src: ${src ? src[1].slice(0, 140) : '(absent)'}`);
  console.log(`  file: var:   ${file ? file[1].slice(0, 140) : '(absent)'}`);
  console.log(`  bare mp4/mkv: ${mp4 ? mp4[0].slice(0, 140) : '(absent)'}`);
  // raw peek at any redirector js
  const jsPeek = b.match(/(?:window\.location|location\.href|window\.replace|reurl|redirect)[^;]{0,180}/gi) || [];
  console.log(`  redirector snippets (${jsPeek.length}):`);
  jsPeek.slice(0, 6).forEach(s => console.log(`    | ${s.replace(/\s+/g, ' ').slice(0, 150)}`));
  const links = [...new Set([...b.matchAll(/https?:\/\/[^"'<>\s]{20,}/g)].map(m => m[0]))].slice(0, 12);
  console.log(`  all long urls (${links.length}):`);
  links.forEach(l => console.log(`    ${l.slice(0, 130)}`));
}
console.log('\nLANE2 FASTDL PROBE DONE');
