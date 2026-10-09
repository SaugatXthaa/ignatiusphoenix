#!/bin/bash
cd /home/z/my-project/phoenix-analysis
pkill -f "node src/index.js" 2>/dev/null; sleep 1
setsid nohup env PORT=7100 node src/index.js > /tmp/boot_fmt2.log 2>&1 < /dev/null & disown
for i in $(seq 1 15); do sleep 1; curl -s -m 2 localhost:7100/health >/dev/null 2>&1 && break; done
cat > /tmp/one_card2.mjs << 'NODEEOF'
import zlib from 'zlib';
import fs from 'fs';
const src = fs.readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
const start = src.indexOf('const FORMATTER_PRESETS');
const block = src.slice(start, src.indexOf('\n};', start) + 3);
const PRESETS = new Function(`${block}\nreturn FORMATTER_PRESETS;`)();
const seg = (config) => 'z' + zlib.deflateRawSync(JSON.stringify(config)).toString('base64url');
const cfg = {
  source_stellar: 'on',
  formatter_name: PRESETS.torrentio.name,
  formatter_description: PRESETS.torrentio.description,
};
const r = await fetch(`http://localhost:7100/${encodeURIComponent(seg(cfg))}/stream/movie/tt1375666.json`);
const d = await r.json();
const streams = d.streams || [];
console.log('stellar cards:', streams.length);
const s = streams[0];
console.log('name:', JSON.stringify(s.name));
console.log('title:', JSON.stringify(s.title).slice(0, 300));
console.log('videoSize:', s.behaviorHints?.videoSize);
NODEEOF
node /tmp/one_card2.mjs 2>&1 | head -12
echo "===matrix preset round w/ correct shape==="
sed -i "s|const cfg = { formatter: PRESETS.torrentio };|const cfg = { source_stellar: 'on', formatter_name: PRESETS.torrentio.name, formatter_description: PRESETS.torrentio.description };|" scripts/task222_matrix_detail.mjs
node scripts/task222_matrix_detail.mjs 2>&1 | head -14
