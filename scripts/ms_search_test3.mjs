import { __internals, ensureSiteAccess } from '../src/source/MultiShows.js';
const { msFetch, cookieHeader } = __internals;
await ensureSiteAccess();
const home = await msFetch('/');
const csrf = (home.body.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1];
// replicate the RAW-based snapshot extraction
let snap = null;
for (const m of home.body.matchAll(/wire:snapshot="([^"]+)"[^>]*wire:id="([^"]+)"/g)) {
  if (m[1].includes('search-component')) { snap = m[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&'); break; }
}
console.log('snap len:', snap?.length);
const { gotScraping } = await import('got-scraping');
const r = await gotScraping.post('https://multishows.top/livewire/update', {
  json: { _token: csrf, components: [{ snapshot: snap, updates: { q: process.argv[2] }, calls: [] }] },
  headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Referer: 'https://multishows.top/', Cookie: cookieHeader(), 'X-CSRF-Token': csrf, 'X-Livewire': '', Accept: 'application/json' },
  timeout: { request: 25000 }, throwHttpErrors: false, https: { rejectUnauthorized: false },
});
console.log('POST:', r.statusCode);
const j = JSON.parse(r.body);
const html = j.components?.[0]?.effects?.html || '';
console.log('html len:', html.length);
import fs from 'fs';
fs.writeFileSync('/tmp/ms_search_inception.html', html);
console.log(html.replace(/\s+/g, ' ').slice(0, 900));
