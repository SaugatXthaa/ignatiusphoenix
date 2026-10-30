// Task 256 — rogmovies mirror-ecosystem walk: what do current posts link to,
// and does the vegadrive bridge still exist anywhere? Persisted per rule 9.
import { gotScraping } from 'got-scraping';

const CHROME = { browsers: ['chrome'], devices: ['desktop'] };
const POST = 'https://rogmovies.one/download-dhamaal-4-2026-hindi-full-movie-480p-720p-1080p-2160p-web-dl/';

const r = await gotScraping({
  url: POST, headerGeneratorOptions: CHROME, throwHttpErrors: false, timeout: { request: 25000 },
});
const b = r.body || '';
console.log('post page:', r.statusCode, 'len', b.length);

const nex = [...new Set((b.match(/https?:\/\/nexdrive\.fit[^\s"'<>)\]]+/gi) || []))].slice(0, 6);
nex.forEach(n => console.log('NEX:', n.slice(0, 130)));

const hosts = {};
for (const m of b.matchAll(/https?:\/\/([a-z0-9.-]+)\//gi)) hosts[m[1]] = (hosts[m[1]] || 0) + 1;
const interesting = Object.entries(hosts)
  .filter(([h]) => !/(rogmovies|google|gstatic|tmdb|wp-content|w3|schema|font|gravatar|youtube|facebook|twitter|telegram)/i.test(h))
  .sort((a, b) => b[1] - a[1]).slice(0, 12);
console.log('top link hosts:', JSON.stringify(interesting));

// walk the first nexdrive.fit bridge page: where does it lead?
if (nex[0]) {
  const r2 = await gotScraping({
    url: nex[0], headers: { referer: POST + '/' }, headerGeneratorOptions: CHROME,
    throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true,
  }).catch(e => ({ statusCode: 0, body: String(e.message) }));
  const b2 = r2.body || '';
  console.log('\nnexdrive page:', r2.statusCode, 'len', b2.length, 'final:', String(r2.url || '').slice(0, 100));
  const vega = [...new Set((b2.match(/one\.vegadrive\.(?:app|me)\/s\/[A-Za-z0-9]+/gi) || []))].slice(0, 3);
  console.log('  vegadrive links on nexdrive page:', vega.length, vega);
  const gofile = [...new Set((b2.match(/gofile\.io\/d\/[A-Za-z0-9]+/gi) || []))].slice(0, 3);
  console.log('  gofile links:', gofile.length, gofile);
  const mega = [...new Set((b2.match(/megaup\.[a-z.]+\/[A-Za-z0-9]+/gi) || []))].slice(0, 2);
  console.log('  megaup links:', mega.length, mega);
  const gdrv = [...new Set((b2.match(/video-downloads\.googleusercontent\.com\/[^\s"'<>)\]]+/gi) || []))].slice(0, 1);
  console.log('  googleusercontent finals:', gdrv.length);
  // any /d/ hrefs
  const dl = [...new Set((b2.match(/href="[^"]*\/d\/[^"]*"/gi) || []))].slice(0, 5);
  console.log('  /d/ hrefs:', dl.length, dl.slice(0, 3));
}
process.exit(0);
