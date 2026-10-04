import { msGet, msPost } from './ms_client3.mjs';
import fs from 'fs';
const ep = fs.readFileSync('/tmp/ms_ep11.html', 'utf8');
const blocks = [...ep.matchAll(/wire:snapshot="([^"]+)"[^>]*wire:id="([^"]+)"/g)];
let snap = null, wid = null;
for (const b of blocks) {
  const s = b[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  if (s.includes('watch-component')) { snap = s; wid = b[2]; break; }
}
console.log('watch-component id:', wid);
const parsed = JSON.parse(snap);
console.log('data keys:', Object.keys(parsed.data));
console.log('data:', JSON.stringify(parsed.data).slice(0, 400));
const csrf = (ep.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1];
const methods = ['stream', 'loadStreams', 'getSources', 'server', 'selectStream', 'mountStreams', '$refresh'];
for (const m of methods) {
  const body = { _token: csrf, components: [{ snapshot: snap, updates: {}, calls: [{ method: m, params: m === 'stream' ? ['0'] : [] }] }] };
  const r = await msPost('/livewire/update', body, { headers: { 'x-csrf-token': csrf, 'x-livewire': '', 'accept': 'application/json', referer: 'https://multishows.top/episode/frieren-beyond-journey-s-end/1-1' } });
  const hasVids = typeof r.body === 'string' && r.body.includes('embed/');
  console.log(`call ${m}: ${r.status} len=${typeof r.body === 'string' ? r.body.length : 0} embed-refs=${hasVids}`);
  if (hasVids) {
    fs.writeFileSync('/tmp/ms_ep_streams.json', r.body);
    const mm = [...r.body.matchAll(/https:\/\/multishows\.top\/embed\/(\d+)/g)].map(x => x[1]);
    console.log('embed ids:', [...new Set(mm)]);
    break;
  }
}
