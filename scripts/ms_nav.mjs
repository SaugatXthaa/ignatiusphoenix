import { msGet } from './ms_client2.mjs';
import fs from 'fs';
// The homepage nav had /browse /movies /tv-shows — find the search mechanism from the homepage
const home = await msGet('/');
console.log('home:', home.status, 'len', home.body.length);
fs.writeFileSync('/tmp/ms_home3.html', home.body);
// look for search input & livewire
const t = home.body;
console.log('livewire:', (t.match(/wire:/g) || []).length, '| alpine x-data:', (t.match(/x-data/g) || []).length);
// search UI hints
for (const pat of ['search', 'autocomplete', 'live-search', 'query']) {
  const ms = [...t.matchAll(new RegExp('.{80}' + pat + '.{120}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
  console.log(`=== ${pat} (${ms.length}) ===`);
  [...new Set(ms)].slice(0, 3).forEach(x => console.log('  ', x.slice(0, 190)));
}
