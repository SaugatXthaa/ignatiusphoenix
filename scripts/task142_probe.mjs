#!/usr/bin/env node
// Task 142 probe — render the user's uploaded formatter (2).json through the
// engine exactly as formatStream does, and surface EVERY failing token.
import { readFileSync } from 'fs';
import { renderTemplate, fieldsForStream } from '/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs';

const cfg = JSON.parse(readFileSync('/home/z/my-project/upload/formatter (2).json', 'utf8'));
console.log('keys:', Object.keys(cfg), 'name len:', cfg.name?.length, 'desc len:', cfg.description?.length);

// Rich sample meta mirroring the preview's 4K REMUX scenario
const meta = {
  title: 'Dune Part Two', year: 2024, height: 2160, sourceType: 'BluRay Remux',
  codec: 'HEVC', audioCodec: 'TrueHD', audioChannels: '5.1', hdr: 'DV,HDR10',
  bitDepth: '10-bit', container: 'MP4', bitrateMbps: 20.4, bytes: 48070000000,
  countryCodes: ['en', 'hi'], releaseGroup: 'FRAM', visualTags: ['IMAX', 'UHD'],
  sourceLabel: '4KHDHub', sourceId: 'fourkhdhubone', edition: 'IMAX',
  filename: 'Dune.Part.Two.2024.2160p.BluRay.Remux.HEVC.TrueHD.5.1-FRAM.mkv',
  languages: ['English', 'Hindi'], audioTags: ['TrueHD', 'Atmos'],
  quality: 'Remux', resolution: '2160p', encode: 'HEVC',
  size: 48070000000, duration: 10320, type: 'http',
  regexMatched: 'T2', seasons: null, episodes: null,
};
const stream = { name: '[RD💻 Web Link ] 4K🔥UHD [PhoeniX]', title: 'Dune Part Two\n2160p · BluRay Remux · HEVC' };

const values = fieldsForStream(meta, stream, 'PhoeniX', {
  config: {}, requestType: 'movie', requestId: 'tt15239678',
});

// which tokens does the engine know?
const tokenRe = /\{(stream|service|addon|source|metadata|user|debug|tools)\.[a-zA-Z0-9_]+/g;
const unknown = new Set();
for (const tpl of [cfg.name, cfg.description]) {
  for (const m of String(tpl).matchAll(tokenRe)) {
    const [section, prop] = [m[1], m[0].slice(1).split('.')[1]];
    const known = values[section] && Object.prototype.hasOwnProperty.call(values[section], prop);
    if (!known) unknown.add(m[0].slice(1));
  }
}
console.log('\nunknown section.field tokens:', [...unknown]);

// render each, detect unrendered markers
const MARK = /\{(?:invalid_expression|unknown_variableType|unknown_propertyName|unknown_[a-z]+_modifier|cannot_coerce_boolean|unrenderable_list|unable_to_compare)[^}]*\}/g;
for (const key of ['name', 'description']) {
  const tpl = String(cfg[key] || '');
  let out;
  try {
    out = renderTemplate(tpl, values);
  } catch (e) {
    console.log(`\n=== ${key}: RENDER THREW ===\n${e.message}\n${e.stack.split('\n').slice(0, 4).join('\n')}`);
    continue;
  }
  const marks = out.match(MARK) || [];
  console.log(`\n=== ${key} rendered (len ${out.length}, ${marks.length} error markers) ===`);
  console.log(out.slice(0, 900).replace(/\n/g, '\\n'));
  if (marks.length) console.log('MARKERS:', [...new Set(marks)].slice(0, 12));
}
