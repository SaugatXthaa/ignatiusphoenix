// Task 222: reproduce one failing matrix check with full detail
import zlib from 'zlib';
import fs from 'fs';
import path from 'path';
const ROOT = '/home/z/my-project/phoenix-analysis';
function loadPresets() {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'configure.js'), 'utf8');
  const start = src.indexOf('const FORMATTER_PRESETS');
  const end = src.indexOf('\n};', start);
  const block = src.slice(start, end + 3);
  return new Function(`${block}\nreturn FORMATTER_PRESETS;`)();
}
const PRESETS = loadPresets();
const seg = (config) => 'z' + zlib.deflateRawSync(JSON.stringify(config)).toString('base64url');
const cfg = { source_stellar: 'on', formatter_name: PRESETS.torrentio.name, formatter_description: PRESETS.torrentio.description };
const url = `http://localhost:7100/${encodeURIComponent(seg(cfg))}/stream/movie/tt1375666.json?source_stellar=on`;
const r = await fetch(url);
const d = await r.json();
const streams = d.streams || [];
console.log('stellar cards:', streams.length);
for (const s of streams.slice(0, 3)) {
  console.log('---');
  console.log('name:', JSON.stringify(s.name));
  console.log('desc:', JSON.stringify(s.description).slice(0, 260));
  console.log('videoSize:', s.behaviorHints?.videoSize);
}
