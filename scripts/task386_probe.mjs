// Task 386 probe: does validateTemplate flag unknown fields ({stream.server})?
// And is the user's exact uploaded format clean under the real engine?
import { readFileSync } from 'node:fs';
import { validateTemplate, formatCard } from '../src/utils/aioformatter/index.js';

const uploaded = JSON.parse(readFileSync('/home/z/my-project/upload/phoenix-format-mine-20261028-134718.json', 'utf8'));
console.log('== user format keys:', Object.keys(uploaded));
const name = uploaded.name || uploaded.formatter_name || '';
const desc = uploaded.description || uploaded.formatter_description || '';
console.log('name length:', name.length, '| desc length:', desc.length);

const dName = validateTemplate(name);
const dDesc = validateTemplate(desc);
console.log('validateTemplate(user name) diagnostics:', JSON.stringify(dName));
console.log('validateTemplate(user desc) diagnostics:', JSON.stringify(dDesc));

const bad1 = '{stream.server} • {addon.name}';
const bad2 = '{source.name}';
const bad3 = '{stream.resolution::=720p["HD"||""]';
console.log('validateTemplate({stream.server} pair):', JSON.stringify(validateTemplate(bad1)));
console.log('validateTemplate({source.name}):', JSON.stringify(validateTemplate(bad2)));
console.log('validateTemplate(unclosed):', JSON.stringify(validateTemplate(bad3)));

// render the user's pair through the adapter-equivalent direct call
try {
  const out = formatCard({
    nameTemplate: name,
    descriptionTemplate: desc,
    meta: { height: 2160, bytes: 51611776512, sourceLabel: '4KHDHub', title: 'Dune Part Two', year: '2024', sourceType: 'BluRay Remux', codec: 'HEVC', audioCodec: 'TrueHD', audioChannels: '5.1', hdr: 'Dolby Vision,HDR10+', filename: 'Dune.Part.Two.2024.2160p.BluRay.Remux.HEVC.DV.HDR10.TrueHD.5.1-GROUP.mkv', indexer: 'RARBG' },
    addonName: 'PhoeniX',
    url: 'https://dl.example.com/Dune.mkv',
    requestType: 'movie',
    requestId: 'tt15239678',
    service: { id: 'realdebrid', cached: true },
  });
  console.log('== rendered name:', JSON.stringify(out.name));
  console.log('== rendered description (first 400):', JSON.stringify(out.description.slice(0, 400)));
  console.log('contains invalid_expression:', out.name.includes('invalid_expression') || out.description.includes('invalid_expression'));
} catch (e) {
  console.log('formatCard threw (engine bug class):', String(e?.message || e));
}
