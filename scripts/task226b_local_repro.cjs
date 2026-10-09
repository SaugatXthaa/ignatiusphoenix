// Task 226b: seed the USER's exact decoded config locally, then probe the
// local /stream path with it and inspect description rendering per card.
const zlib = require('zlib');
const http = require('http');

// Exact segment from the user's pasted URL (decode_user_segment.js source)
const segment = require('fs').readFileSync('/home/z/my-project/scripts/user_segment.txt', 'utf8').trim();
const json = zlib.inflateRawSync(Buffer.from(segment.slice(1), 'hex')).toString('utf8');
const cfg = JSON.parse(json);

function post(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: 'localhost', port: 7100, path, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => resolve({ status: res.statusCode, body: buf }));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
    req.write(data);
    req.end();
  });
}
function get(path, timeoutMs = 70000) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: 'localhost', port: 7100, path, method: 'GET' }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => resolve({ status: res.statusCode, body: buf }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.end();
  });
}

async function main() {
  const SID = cfg.sync_id || 'urepro226btest';
  cfg.sync_id = SID;
  const seeded = await post(`/api/config/${SID}`, cfg);
  console.log('seed:', seeded.status, seeded.body.slice(0, 80));

  const r = await get(`/s${SID}/stream/series/tmdb:37854:1:1.json`, 70000);
  console.log('stream status:', r.status);
  const d = JSON.parse(r.body);
  const streams = d.streams || [];
  console.log('streams:', streams.length);
  // NOTE: Stremio stream objects carry the description in `title` (not
  // `description`) — the earlier "100% blank" reading of this script was an
  // artifact of counting the wrong field (formatter renders into title).
  let blank = 0, withSrcLine = 0;
  const samples = [];
  for (const s of streams) {
    const desc = s.title || '';
    if (!desc.trim()) blank++;
    else {
      if (desc.includes('🛰')) withSrcLine++;
      if (samples.length < 6) samples.push(s);
    }
  }
  console.log('blank descriptions:', blank, '| with 🛰 line:', withSrcLine, '| non-blank:', streams.length - blank);
  for (const s of samples) {
    console.log('---', (s.name || '').slice(0, 40).replace(/\n/g, '/'));
    console.log('  desc len', (s.title || '').length, '| tail:', JSON.stringify((s.title || '').slice(-70)));
  }
}
main().catch((e) => { console.error('repro failed:', e.message); process.exit(1); });
