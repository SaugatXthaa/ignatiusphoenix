// Task 185 — prod verification with an explicit {subSource}-rendering template.
// Reproduces the user's custom-template Source line: their template renders
// "Source: {source.name}{subSource}" — pre-fix, every /range-proxy card showed
// "MoviesDrive Ignatiusphoenix-5zrn" / "4KHDHub.one Ignatiusphoenix-5zrn".
// Post-fix, subSource must be EMPTY on self-routed cards and still show real
// upstream hosts where meaningful (positive control).
import zlib from 'zlib';

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';

function seg(obj) {
  const json = JSON.stringify(obj);
  const deflated = zlib.deflateRawSync(Buffer.from(json));
  return 'z' + deflated.toString('base64url');
}

const cfg = {
  source_fourkhdhubone: 'on', source_moviesdrivev2: 'on',
  res_2160: 'on', res_1080: 'on', res_720: 'on', res_480: 'on', res_360: 'on',
  min_size_gb: 0, max_size_gb: 200,
  formatter_name: '{source.name}{subSource[" · SRC: {subSource}"||""]}',
  formatter_description: '{stream.title}',
};
const segStr = seg(cfg);
const url = `${BASE}/${encodeURIComponent(segStr)}/stream/movie/tt22084616.json`;

const r = await fetch(url);
const d = await r.json();
const streams = d.streams || [];
console.log('total cards:', streams.length);

let selfHost = 0, emptySub = 0, realSub = 0, samples = [];
for (const s of streams) {
  const m = /\[(.*)\]$/.exec(s.name || '');
  const sub = m ? m[1].trim() : null;
  if (sub === '') emptySub++;
  else if (sub) {
    realSub++;
    if (sub.toLowerCase().includes('ignatiusphoenix')) { selfHost++; samples.push(s.name); }
    else samples.push(s.name);
  }
}
console.log('cards with EMPTY subSource (self-routed/unknown):', emptySub);
console.log('cards with a REAL subSource (upstream host):', realSub);
console.log('cards with SELF-HOST subSource (the bug):', selfHost);
console.log('sample rendered names:');
for (const n of samples.slice(0, 12)) console.log('  ', n);
process.exit(selfHost === 0 ? 0 : 1);
