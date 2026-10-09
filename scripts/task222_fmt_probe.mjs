// Task 222: render torrentio template against a REAL stellar meta — find the token that empties it
import zlib from 'zlib';
import fs from 'fs';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const formatter = require_('/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs');
const src = fs.readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
const start = src.indexOf('const FORMATTER_PRESETS');
const block = src.slice(start, src.indexOf('\n};', start) + 3);
const PRESETS = new Function(`${block}\nreturn FORMATTER_PRESETS;`)();
console.log('name template:', JSON.stringify(PRESETS.torrentio.name));
console.log('desc template:', JSON.stringify(PRESETS.torrentio.description).slice(0, 400));

// real stellar meta reconstruction from the shipped card
const meta = {
  sourceId: 'stellar', sourceLabel: 'Stellar',
  height: 2160, bytes: 70813273293,
  extractorLabel: 'HubCloud (Direct)',
  serverName: undefined,
};
const out = formatter.formatStream({
  nameTemplate: PRESETS.torrentio.name,
  descriptionTemplate: PRESETS.torrentio.description,
  meta,
  stream: { name: '🐦‍🔥 PhoeniX · 4K · Stellar · HubCloud (Direct)', title: 'native title' },
  addonName: 'PhoeniX',
  config: { hasAny: true },
  requestId: 'tt1375666', requestType: 'movie',
  url: 'https://x.test/file.mkv',
});
console.log('\nrendered name:', JSON.stringify(out.name));
console.log('rendered desc:', JSON.stringify(out.description).slice(0, 400));
