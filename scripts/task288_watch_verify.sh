#!/bin/bash
# Task 288 — 4khdhub/CineWave watch-item re-verification on prod (v2)
# - correct Barbie id (346698)
# - playability probes ride PROD's egress via /debug/rawfetch?range= (the
#   documented sandbox class: workers.dev direct fetches hang/serve HTML here)
P=https://ignatiusphoenix-r82q.onrender.com
probe() {
  local src=$1 id=$2 label=$3
  local out=/tmp/t288w_${src}_${label}.json
  curl -s "$P/debug/source/$src?id=$id&type=movie&full=1&wait=4000" --max-time 90 > "$out"
  node -e "
let j; try { j = JSON.parse(require('fs').readFileSync('$out','utf8')); } catch { console.log('$src [$label]: NON-JSON response'); process.exit(0); }
const r=j.results||[];
console.log('$src [$label]: cards=' + r.length + ' in ' + j.durationMs + 'ms');
r.slice(0,3).forEach(c=>{ const m=c.meta||{}; console.log('   ', m.height || '?', '|', String(m.title||'').slice(0,85)); });
if (!r.length) (j.logs||[]).slice(-2).forEach(l=>console.log('    L:', l));
"
}

probe fourkhdhubone tmdb:27205 inception
probe fourkhdhubone tmdb:346698 barbie
probe cinewave tmdb:27205 inception
probe cinewave tmdb:346698 barbie

echo "=== playability via PROD rawfetch (Range 0-255) ==="
node -e "
const { execFile } = require('child_process');
(async () => {
  const P = 'https://ignatiusphoenix-r82q.onrender.com';
  for (const [src, file, label] of [['cinewave','/tmp/t288w_cinewave_inception.json','CineWave'], ['fourkhdhubone','/tmp/t288w_fourkhdhubone_inception.json','4KHDHub']]) {
    try {
      const j = JSON.parse(require('fs').readFileSync(file,'utf8'));
      const r = j.results || [];
      const cands = r.filter(c => c.meta && /4K|2160|1080/i.test(String(c.meta.title||''))).slice(0,2);
      if (!cands.length) { console.log(label, 'play: no candidates'); continue; }
      for (const c of cands) {
        const u = c.url && (c.url.href || c.url);
        if (!u) continue;
        const t0 = Date.now();
        const out = await new Promise((resolve) => {
          execFile('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{size_download}', '--max-time', '45', '-r', 'bytes=0-255', P + '/debug/rawfetch?url=' + encodeURIComponent(u) + '&maxbytes=4096&range=bytes%3D0-255'], { timeout: 60000 }, (err, stdout) => {
            resolve(err ? 'ERR ' + err.message.slice(0,60) : String(stdout));
          });
        });
        // fetch the head bytes separately to check magic
        const head = await new Promise((resolve) => {
          execFile('curl', ['-s', '--max-time', '45', '-r', 'bytes=0-255', P + '/debug/rawfetch?url=' + encodeURIComponent(u) + '&maxbytes=4096&range=bytes%3D0-255'], { timeout: 60000, encoding: 'buffer', maxBuffer: 10*1024*1024 }, (err, stdout) => resolve(err ? Buffer.alloc(0) : stdout));
        });
        const body = head.toString('utf8');
        const j2 = (() => { try { return JSON.parse(body); } catch { return null; } })();
        const h = j2 && j2.head ? j2.head : body;
        const bin = Buffer.from(h.slice(0, 64), 'latin1');
        const m3u8 = h.startsWith('#EXTM3U');
        const ebml = bin.subarray(0,4).toString('hex') === '1a45dfa3';
        const ts = bin[0] === 0x47;
        const mp4 = h.slice(4,8) === 'ftyp';
        console.log(label, 'play:', out, 'in', Date.now()-t0+'ms', '| m3u8:', m3u8, '| ebml:', ebml, '| ts:', ts, '| ftyp:', mp4, '|', String(c.meta.title||'').slice(0,55));
      }
    } catch (e) { console.log(label, 'ERR:', e.message.slice(0, 100)); }
  }
})();
"
echo DONE
