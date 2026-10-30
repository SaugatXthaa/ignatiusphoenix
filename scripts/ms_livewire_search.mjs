import { msGet } from './ms_client2.mjs';
import { got } from 'got-scraping';
import fs from 'fs';
const home = fs.existsSync('/tmp/ms_home3.html') ? fs.readFileSync('/tmp/ms_home3.html', 'utf8') : (await msGet('/')).body;
// Extract the search-component wire snapshot + checksum
const wireBlocks = [...home.matchAll(/wire:snapshot="([^"]+)"[^>]*wire:effects="([^"]*)"[^>]*wire:id="([^"]+)"/g)];
console.log('wire components:', wireBlocks.length);
let searchSnap = null, searchId = null, searchCk = null;
for (const m of wireBlocks) {
  const snap = m[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/\\\//g, '/');
  if (snap.includes('search-component')) {
    searchSnap = snap; searchId = m[3];
    // checksum is usually near: wire:checksum or in the following html
    const idx = home.indexOf(m[0]) + m[0].length;
    const tail = home.slice(idx, idx + 600);
    const ck = tail.match(/wire:checksum="([a-f0-9]{64})"/);
    searchCk = ck?.[1];
    break;
  }
}
console.log('search component:', searchId, 'checksum:', searchCk?.slice(0, 16));
if (searchSnap) {
  const snap = JSON.parse(searchSnap);
  console.log('snapshot memo:', JSON.stringify(snap.memo).slice(0, 300));
  console.log('snapshot data keys:', Object.keys(snap.data || {}));
  console.log('snapshot data:', JSON.stringify(snap.data).slice(0, 400));
  fs.writeFileSync('/tmp/ms_search_snap.json', searchSnap);
  const csrf = (home.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1];
  console.log('csrf:', csrf?.slice(0, 12));
  // Build the Livewire update call
  const body = {
    _token: csrf,
    components: [{ snapshot: searchSnap, updates: { search: 'frieren' }, calls: [] }],
  };
  const r = await got('https://multishows.top/livewire/update', {
    method: 'POST', json: body,
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'x-livewire': '', 'x-csrf-token': csrf, referer: 'https://multishows.top/' },
    throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 },
  });
  console.log('livewire update:', r.statusCode, 'len', r.body.length);
  fs.writeFileSync('/tmp/ms_lw_search.json', r.body);
  const results = [...r.body.matchAll(/href="(\/(?:movie|tv-show)\/[^"]+)"/g)].map(m => m[1]);
  console.log('results:', [...new Set(results)].slice(0, 10));
}
