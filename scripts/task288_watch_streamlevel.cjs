// Task 288 — final watch-item check at the /stream level (post-extractor URLs)
const { execFile } = require('child_process');
const P = 'https://ignatiusphoenix-r82q.onrender.com';

function curlJson(url, timeoutMs = 90000) {
  return new Promise((resolve) => {
    execFile('curl', ['-s', '--max-time', Math.ceil(timeoutMs / 1000), url], { timeout: timeoutMs + 10000, maxBuffer: 20 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(String(stdout))); } catch { resolve(null); }
    });
  });
}

(async () => {
  const j = await curlJson(`${P}/stream/movie/tmdb:27205.json?source_fourkhdhubone=on&source_cinewave=on`);
  if (!j) { console.log('stream response: NON-JSON'); return; }
  const streams = j.streams || [];
  console.log('total /stream entries:', streams.length);
  const bySrc = {};
  for (const s of streams) {
    const t = String(s.title || s.name || '');
    const src = /4KHDHub/i.test(t) || /4KHDHub/i.test(String(s.name || '')) ? '4KHDHub' : (/CineWave|HubDrive|HubCloud/i.test(t) ? 'CineWave-family' : 'other');
    bySrc[src] = (bySrc[src] || 0) + 1;
  }
  console.log('by family:', JSON.stringify(bySrc));
  // pick one 4K entry and check its final URL media magic through rawfetch
  const cand = streams.find(s => /4K|2160/i.test(String(s.title || '')));
  if (!cand) { console.log('no 4K entry'); return; }
  const u = cand.url;
  console.log('sample 4K entry url:', String(u).slice(0, 130));
  const head = await new Promise((resolve) => {
    execFile('curl', ['-s', '--max-time', '45', P + '/debug/rawfetch?url=' + encodeURIComponent(u) + '&maxbytes=2048&range=bytes%3D0-255'], { timeout: 60000, encoding: 'buffer', maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => resolve(err ? Buffer.alloc(0) : stdout));
  });
  const txt = head.toString('utf8');
  let h = txt;
  try { h = JSON.parse(txt).head || txt; } catch { /* raw */ }
  const bin = Buffer.from(h.slice(0, 64), 'latin1');
  console.log('magic checks — m3u8:', h.startsWith('#EXTM3U'), '| ebml:', bin.subarray(0, 4).toString('hex') === '1a45dfa3', '| ts:', bin[0] === 0x47, '| ftyp:', h.slice(4, 8) === 'ftyp', '| html:', /^\s*<(!doctype|html)/i.test(h));
  console.log('head:', JSON.stringify(h.slice(0, 110)));
})();
