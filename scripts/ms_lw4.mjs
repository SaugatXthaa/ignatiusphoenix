import { msGet, msPost } from './ms_client3.mjs';
import fs from 'fs';
const home = await msGet('/');
fs.writeFileSync('/tmp/ms_home3.html', home.body);
const blocks = [...home.body.matchAll(/wire:snapshot="([^"]+)"[^>]*wire:id="([^"]+)"/g)];
let snap = null;
for (const b of blocks) { const s = b[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&'); if (s.includes('search-component')) { snap = s; break; } }
if (!snap) { console.log('no search component'); process.exit(1); }
const csrf = (home.body.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1];
const r = await msPost('/livewire/update', { _token: csrf, components: [{ snapshot: snap, updates: { q: 'frieren' }, calls: [] }] }, { headers: { 'x-csrf-token': csrf, 'x-livewire': '', 'accept': 'application/json' } });
console.log('update:', r.status, typeof r.body === 'string' ? r.body.slice(0, 150) : '');
if (r.status === 200) {
  const results = [...new Set([...r.body.matchAll(/href="(\/(?:movie|tv-show)\/[^"]+)"/g)].map(x => x[1]))];
  console.log('results:', results.slice(0, 12));
  fs.writeFileSync('/tmp/ms_lw4.json', r.body);
}
