import { __internals, ensureSiteAccess } from '../src/source/MultiShows.js';
await ensureSiteAccess();
// replicate searchItem manually with full logging
const { msFetch, cookieHeader } = __internals;
const home = await msFetch('/');
const csrf = (home.body.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1];
console.log('csrf:', csrf?.slice(0, 12), 'cookie:', cookieHeader().slice(0, 80));
// extract search snapshot (same as source)
import { gotScraping } from 'got-scraping';
let t = home.body.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
let snap = null;
for (const m of t.matchAll(/wire:snapshot="([^"]+)"[^>]*wire:id="([^"]+)"/g)) {
  if (m[1].includes('search-component')) { snap = m[1]; break; }
}
console.log('snap found:', !!snap, 'len', snap?.length);
const r = await gotScraping.post('https://multishows.top/livewire/update', {
  json: { _token: csrf, components: [{ snapshot: snap, updates: { q: 'Inception' }, calls: [] }] },
  headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Referer: 'https://multishows.top/', Cookie: cookieHeader(), 'X-CSRF-Token': csrf, 'X-Livewire': '', Accept: 'application/json' },
  timeout: { request: 25000 },
  throwHttpErrors: false,
  https: { rejectUnauthorized: false },
});
console.log('POST:', r.statusCode, 'len:', r.body.length, r.body.slice(0, 150));
