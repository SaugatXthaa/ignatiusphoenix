// Task 181 wave-3 RE: fetch the 4 uncovered Movix embed pages, dump structure.
import { gotScraping } from 'got-scraping';
import { writeFileSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const targets = {
  veev: 'https://veev.to/e/h9f6gi2zng1l',
  emmmmbed: 'https://emmmmbed.com/embed/CKcaH9As?t=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOjAsInZpcCI6ZmFsc2UsInBpZCI',
  wishonly: 'https://wishonly.site/d/vsg991qckw57',
  coflix: 'https://coflix.upn.one/#5fu6uu',
};

for (const [name, url] of Object.entries(targets)) {
  console.log(`\n########## ${name}: ${url}`);
  for (const [tag, opts] of [['got-h1', { http2: false }], ['got-h2', { http2: true }]]) {
    try {
      const res = await gotScraping.get(url, {
        headers: {
          'User-Agent': UA,
          Referer: 'https://movix.cash/',
          Origin: 'https://movix.cash',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        timeout: { request: 20000 },
        throwHttpErrors: false,
        followRedirect: true,
        ...opts,
      });
      const body = res.body || '';
      console.log(`[${tag}] status=${res.statusCode} len=${body.length} ct=${res.headers['content-type'] || '?'}`);
      console.log(`  server=${res.headers.server || '?'} cf-ray=${res.headers['cf-ray'] || '-'} loc=${res.headers.location || '-'}`);
      if (res.statusCode === 200 && body.length > 500) {
        writeFileSync(`scripts/task181_${name}_${tag}.html`, body);
        // quick markers
        const markers = ['pass_md5', 'jwplayer', 'eval(function(p,a,c,k,e', 'file:', 'sources', 'm3u8', 'streamhg', 'cloudflare', 'challenge', 'turnstile', 'window.location', 'iframe', 'API-Key', 'videoplayback', 'dl.php', 'player'];
        const found = markers.filter(m => body.toLowerCase().includes(m.toLowerCase()));
        console.log(`  markers: ${found.join(', ') || 'NONE'}`);
        console.log(`  title: ${(body.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '?'}`);
      }
      break; // if h1 worked, skip h2
    } catch (e) {
      console.log(`[${tag}] ERROR: ${String(e.message || e).slice(0, 120)}`);
    }
  }
}
