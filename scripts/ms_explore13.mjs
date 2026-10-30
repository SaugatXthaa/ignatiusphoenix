import { msGet } from './ms_client2.mjs';
import fs from 'fs';
const r = await msGet('/embed/22356', { headers: { accept: '*/*' } });
console.log('embed/22356:', r.status, 'len', r.body.length);
fs.writeFileSync('/tmp/ms_embed_22356.html', r.body);
const body = r.body.slice(r.body.indexOf('<body'));
console.log(body.slice(0, 2500).replace(/\s+/g, ' '));
