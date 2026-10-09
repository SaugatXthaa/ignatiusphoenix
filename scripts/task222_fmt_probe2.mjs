import zlib from 'zlib';
import fs from 'fs';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const formatter = require_('/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs');
const { decodeSegment } = require_('/home/z/my-project/phoenix-analysis/src/utils/addonConfig.cjs');
const src = fs.readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
const start = src.indexOf('const FORMATTER_PRESETS');
const block = src.slice(start, src.indexOf('\n};', start) + 3);
const PRESETS = new Function(`${block}\nreturn FORMATTER_PRESETS;`)();
// decode the segment EXACTLY like the live route does (rawConfig from segment)
const seg = 'z' + zlib.deflateRawSync(JSON.stringify({ formatter: PRESETS.torrentio })).toString('base64url');
const raw = decodeSegment ? decodeSegment(seg) : null;
console.log('decoded config keys:', raw && Object.keys(raw));
console.log('formatterName set:', Boolean(raw?.formatterName), '| formatterDescription set:', Boolean(raw?.formatterDescription), '| hasAny:', raw?.hasAny);
const meta = { sourceId: 'stellar', sourceLabel: 'Stellar', height: 2160, bytes: 70813273293, extractorLabel: 'HubCloud (Direct)' };
const out = formatter.formatStream({
  nameTemplate: raw?.formatterName,
  descriptionTemplate: raw?.formatterDescription,
  meta,
  stream: { name: '🐦‍🔥 PhoeniX · 4K · Stellar · HubCloud (Direct)', title: 'Inception (2010)\n2160p · BluRay Remux\n💾 65.95GB\nAudio: 🇺🇸 English\n🔗 HubCloud (Direct) from Stellar' },
  addonName: 'PhoeniX',
  config: raw,
  requestId: 'tt1375666', requestType: 'movie',
  url: 'https://x.test/file.mkv',
});
console.log('rendered name:', JSON.stringify(out.name));
console.log('rendered desc:', JSON.stringify(out.description).slice(0, 300));
