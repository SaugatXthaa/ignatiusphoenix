// Task 648 — bingebang.sx transport probe: does got-scraping (browser-like
// TLS/header order) pass the CF managed challenge where bare curl fails?
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const tries = [
  ['got-scraping html2', { url: 'https://bingebang.sx/', headers: { 'user-agent': UA, referer: 'https://bingebang.sx/' }, http2: true }],
  ['got-scraping api', { url: 'https://bingebang.sx/api/search/multi?query=inception', headers: { 'user-agent': UA, referer: 'https://bingebang.sx/', accept: 'application/json, text/plain, */*' }, http2: true }],
];
for (const [name, opts] of tries) {
  try {
    const r = await gotScraping({ ...opts, timeout: { request: 20000 } });
    const mitig = r.headers['cf-mitigated'] || '-';
    const body = String(r.body || '');
    console.log(`${name}: ${r.statusCode} cf-mitigated=${mitig} bytes=${body.length} head=${body.slice(0, 80).replace(/\s+/g, ' ')}`);
  } catch (e) {
    console.log(`${name}: ERR ${String(e).slice(0, 100)}`);
  }
}
