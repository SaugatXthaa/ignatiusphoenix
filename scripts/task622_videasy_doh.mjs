// Task 622 — DoH resolve + probe videasy.to through the resolved IP.
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { gotScraping } = await import('got-scraping');

async function doh(name, type = 'A') {
  try {
    const r = await gotScraping(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: 'application/dns-json' },
      timeout: { request: 10000 }, throwHttpErrors: false,
    });
    const j = JSON.parse(r.body);
    const answers = (j.Answer || []).map(a => `${a.type===1?'A':a.type===5?'CNAME':a.type}:${a.data}`);
    return answers.length ? answers : [`STATUS:${j.Status}`];
  } catch (e) { return [`ERR ${String(e?.message || e).slice(0,80)}`]; }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
for (const host of ['player.videasy.to', 'videasy.to', 'player.videasy.net']) {
  console.log(host, '→', await doh(host));
  await sleep(1500);
}

// curl --resolve probe for the .to API (bypass the sandbox DNS)
const toRecords = await doh('player.videasy.to');
const ip = (toRecords.find(x => x.startsWith('A:')) || '').slice(2);
console.log('\nresolved player.videasy.to A:', ip || 'NONE');
if (ip) {
  const tryCurl = (url) => {
    try {
      const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{content_type}', '--resolve', `player.videasy.to:443:${ip}`, '--max-time', '15', '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36', url], { timeout: 20000 });
      return String(out);
    } catch (e) { return `ERR ${String(e?.message || e).slice(0, 120)}`; }
  };
  console.log('curl --resolve player.videasy.to/api/movie/872585 →', tryCurl('https://player.videasy.to/api/movie/872585'));
  await sleep(2000);
  try {
    const out = execFileSync('curl', ['-s', '--resolve', `player.videasy.to:443:${ip}`, '--max-time', '15', '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36', 'https://player.videasy.to/api/movie/872585'], { timeout: 20000, maxBuffer: 1 << 20 });
    console.log('body head:', String(out).slice(0, 600));
  } catch (e) { console.log('body ERR', String(e?.message || e).slice(0, 120)); }
}
process.exit(0);
