import { msGet, msPost, getCookie } from './ms_client2.mjs';
import fs from 'fs';
// warm: fetch home first (renews fingerprint consistency), then post
const home = await msGet('/');
console.log('home:', home.status, 'len', home.body.length);
fs.writeFileSync('/tmp/ms_home3.html', home.body);
const m = home.body.match(/wire:snapshot="([^"]+search-component[^"]*)"/s);
const blocks = [...home.body.matchAll(/wire:snapshot="([^"]+)"[^>]*wire:id="([^"]+)"/g)];
let snap = null;
for (const b of blocks) { const s = b[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&'); if (s.includes('search-component')) { snap = s; break; } }
if (!snap) { console.log('no search component'); process.exit(1); }
const csrf = (home.body.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1];
const r = await msPost('/livewire/update', { _token: csrf, components: [{ snapshot: snap, updates: { q: 'frieren' }, calls: [] }] }, { headers: { 'x-livewire': '', 'accept': 'application/json', 'x-requested-with': 'XMLHttpRequest' } });
console.log('update:', r.status, typeof r.body === 'string' ? r.body.slice(0, 120) : 'json');
if (r.status === 200) {
  const results = [...new Set([...r.body.matchAll(/href="(\/(?:movie|tv-show)\/[^"]+)"/g)].map(x => x[1]))];
  console.log('results:', results.slice(0, 12));
  fs.writeFileSync('/tmp/ms_lw3.json', r.body);
}
