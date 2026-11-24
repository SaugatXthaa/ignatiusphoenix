// Task 622 — videasy restore-path check: does the filmu pool carry a renamed
// videasy extractor (VideasyTo / videasyto / Vidking)? + enumerate bundle.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { gotScraping } = await import('got-scraping');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const KEY = 'c2bee5b74986ab27aa92f3056f1b1732775e7b12022cab6b5267ad26bc9f65f1';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';

async function scrape(name) {
  const url = `https://showbox.filmu.in/scrape/${name}/movie/tmdb872585?tmdbId=872585&title=Oppenheimer&year=2023`;
  try {
    const r = await gotScraping(url, {
      headers: { 'user-agent': UA, accept: 'application/json', 'x-api-key': KEY, Referer: 'https://embed.filmu.in/' },
      timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: true,
    });
    const body = String(r.body || '');
    let head = body.slice(0, 240).replace(/\s+/g, ' ');
    let sources = null;
    try { const j = JSON.parse(body); sources = (j.sources || []).length; head = `sources=${sources} _status=${j._debug?.status}`; } catch {}
    console.log(`${name}: HTTP ${r.statusCode} ${head}`);
  } catch (e) { console.log(`${name}: ERR ${String(e?.message || e).slice(0, 100)}`); }
  await sleep(2500);
}

for (const n of ['VideasyTo', 'videasyto', 'Vidking', 'VidEasyTo']) await scrape(n);

// enumerate extractor names from filmu's own frontend bundle
try {
  const home = await gotScraping('https://embed.filmu.in/', {
    headers: { 'user-agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false,
  });
  const html = String(home.body || '');
  const bundles = [...new Set((html.match(/(?:src|href)="\/[^"]+\.js[^"]*"/g) || []).map(s => s.replace(/^(src|href)="|"$|"/g, '')))];
  console.log('\nembed.filmu.in js bundles:', bundles.slice(0, 10));
  for (const b of bundles.slice(0, 4)) {
    const r = await gotScraping(`https://embed.filmu.in${b}`, { headers: { 'user-agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false });
    const js = String(r.body || '');
    const names = [...new Set((js.match(/scrape\/([A-Za-z]+)/g) || []).map(s => s.split('/')[1]))];
    const hosts = [...new Set((js.match(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}[a-zA-Z0-9\/._-]*/g) || []))];
    if (names.length || hosts.length) {
      console.log(`bundle ${b}: extractor refs=${names.slice(0, 15).join(',') || '-'}`);
      console.log(`   upstream hosts: ${hosts.slice(0, 10).join(' ') || '-'}`);
    }
    await sleep(2000);
  }
} catch (e) { console.log('bundle enumeration failed:', String(e?.message || e).slice(0, 100)); }
process.exit(0);
