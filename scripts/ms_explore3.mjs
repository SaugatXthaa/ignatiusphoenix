import { msGet } from './ms_client.mjs';
import fs from 'fs';
// Search page
const s = await msGet('/search?q=inception');
console.log('search:', s.status, 'len', s.body.length);
fs.writeFileSync('/tmp/ms_search.html', s.body);
const rows = [...new Set([...s.body.matchAll(/href="(\/(?:movie|tv-show)\/[^"]+)"/g)].map(m => m[1]))];
console.log('search links:', rows.slice(0, 10));
