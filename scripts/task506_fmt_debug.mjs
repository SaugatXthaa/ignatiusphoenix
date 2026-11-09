#!/usr/bin/env node
// Task 506 — debug: does the owner's own template render the EXTENDED star?
import { readFileSync } from 'fs';
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { formatCard } from '../src/utils/aioformatter/index.js';
import { Format } from '../src/types.js';

const tmpl = JSON.parse(readFileSync('/home/z/my-project/upload/phoenix-format-mine-20261109-145007.json', 'utf8'));
const rel = 'Movie.2024.extended.edition.H.264-GRP';
const meta = enrichMeta({
  url: new URL('https://x.example/f.mkv'),
  format: Format.mp4,
  meta: { title: 'Probe (2024)', releaseName: rel, filename: rel },
}).meta;
console.log('meta.filename =', meta.filename);
console.log('meta.specialTags =', meta.specialTags);
console.log('meta.editions =', JSON.stringify(meta.editions));
const out = formatCard({
  nameTemplate: tmpl.name,
  descriptionTemplate: tmpl.description,
  meta,
  addonName: 'PhoeniX',
  addon: { name: 'PhoeniX', presetId: 'phoenix' },
  service: { id: 'realdebrid', cached: true },
  config: {},
  metadata: { name: 'Probe', year: '2024' },
  requestType: 'movie',
  requestId: 'tt1234567',
  url: 'https://x.example/f.mkv',
});
console.log('--- rendered name ---');
console.log(out.name);
console.log('--- rendered description ---');
console.log(out.description);
