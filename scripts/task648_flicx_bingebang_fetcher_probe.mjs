// Task 648 — bingebang/fli.cx probe through the REPO'S OWN Fetcher transport
// (the exact one an adapter would use: got-scraping fallback ladder, cookie
// jar, CF handling, client hints).
import { Fetcher } from '../src/utils/Fetcher.js';

const fetcher = new Fetcher(console);
const ctx = { hostUrl: 'http://localhost:0' };
const targets = [
  ['bingebang home', 'https://bingebang.sx/', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36', Referer: 'https://bingebang.sx/', Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } }],
  ['bingebang api', 'https://bingebang.sx/api/search/multi?query=inception', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36', Referer: 'https://bingebang.sx/', Accept: 'application/json, text/plain, */*' } }],
  ['flicx home', 'https://fli.cx/', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36', Referer: 'https://fli.cx/' } }],
  ['flicx api', 'https://fli.cx/api/sources/tt1375666', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36', Referer: 'https://fli.cx/' } }],
];
for (const [name, url, opts] of targets) {
  try {
    const r = await fetcher.fetchWithTimeout(ctx, new URL(url), { ...opts, timeout: 20000, rawBuffer: false });
    const body = String(r.data || '');
    const chal = /Just a moment|challenge-platform|cf-chl/i.test(body);
    console.log(`${name}: ${r.status} bytes=${body.length} challenge=${chal} head=${body.slice(0, 70).replace(/\s+/g, ' ')}`);
  } catch (e) {
    console.log(`${name}: ERR ${String(e && e.message || e).slice(0, 90)}`);
  }
}
process.exit(0);
