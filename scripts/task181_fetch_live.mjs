// Task 181: fetch live embed pages for the wave-3 hosts (Dark Knight + Shawshank ids).
import { gotScraping } from 'got-scraping';
import { writeFileSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const targets = {
  wishonly_e_dk: 'https://wishonly.site/e/164ahdvjmu5t',
  wishonly_e_ss: 'https://wishonly.site/e/9970nju766ql',
  veev_dk: 'https://veev.to/e/9nxhwc73becr',
  coflix_dk: 'https://coflix.upn.one/#6lqncl',
  emmmmbed_dk: 'https://emmmmbed.com/embed/vuY9Ksmr?t=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOjAsInZpcCI6ZmFsc2UsInBpZCI',
};

for (const [name, url] of Object.entries(targets)) {
  try {
    const res = await gotScraping.get(url, {
      headers: {
        'User-Agent': UA,
        Referer: 'https://movix.cash/',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: true, http2: false,
    });
    const body = res.body || '';
    console.log(`${name}: ${res.statusCode} len=${body.length} final=${res.url?.slice(0, 90)}`);
    if (res.statusCode === 200 && body.length > 300) {
      writeFileSync(`scripts/task181_live_${name}.html`, body);
      const markers = ['jwplayer', 'player.setup', 'sources', 'file:', 'm3u8', 'mp4', 'eval(function(p,a,c,k,e', '_vvto', 'file_code', 'hls', 'iframe', 'window.location'];
      console.log(`  markers: ${markers.filter(m => body.toLowerCase().includes(m.toLowerCase())).join(', ') || 'NONE'}`);
    }
  } catch (e) { console.log(`${name}: ERR ${String(e.message).slice(0, 90)}`); }
}
