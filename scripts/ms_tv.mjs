import { msGet } from './ms_client2.mjs';
import fs from 'fs';
// search for frieren via the site's search
const s = await msGet('/search?q=frieren');
console.log('search:', s.status, 'len', s.body.length);
fs.writeFileSync('/tmp/ms_search_frieren.html', s.body);
const links = [...new Set([...s.body.matchAll(/href="(\/(?:movie|tv-show|anime)\/[^"]+)"/g)].map(m => m[1]))];
console.log('links:', links.slice(0, 10));
// extract result metadata patterns
const titles = [...s.body.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map(m => m[1]);
console.log('h3 titles:', titles.slice(0, 8));
