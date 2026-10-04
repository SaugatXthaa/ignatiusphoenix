import { msGet, msPost } from './ms_client2.mjs';
import fs from 'fs';
const home = fs.existsSync('/tmp/ms_home3.html') ? fs.readFileSync('/tmp/ms_home3.html', 'utf8') : (await msGet('/')).body;
const wireBlocks = [...home.matchAll(/wire:snapshot="([^"]+)"[^>]*wire:id="([^"]+)"/g)];
let searchSnap = null;
for (const m of wireBlocks) {
  const snap = m[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  if (snap.includes('search-component')) { searchSnap = snap; break; }
}
const snap = JSON.parse(searchSnap);
const csrf = (home.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1];
// wire:model binding: data.q — try updates with q
const body = { _token: csrf, components: [{ snapshot: searchSnap, updates: { q: 'frieren' }, calls: [] }] };
const r = await msPost('/livewire/update', body, { headers: { 'x-livewire': '', 'accept': 'application/json' } });
console.log('update:', r.status, 'len', typeof r.body === 'string' ? r.body.length : 'json');
if (r.status === 200) {
  const results = [...new Set([...r.body.matchAll(/href="(\/(?:movie|tv-show|anime)\/[^"]+)"/g)].map(m => m[1]))];
  console.log('result links:', results.slice(0, 12));
  const effects = (r.body.match(/"effects":\{[\s\S]{0,80}/) || [])[0];
  console.log('effects head:', effects);
  fs.writeFileSync('/tmp/ms_lw2.json', r.body);
}
