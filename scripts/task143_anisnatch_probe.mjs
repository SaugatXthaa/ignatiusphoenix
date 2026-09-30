#!/usr/bin/env node
// anisnatch direct probe — classify probe failures (403-gate vs real dead)
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('../src/nuvio/anisnatch.cjs');

// patch console to see scraper logs
const orig = console.log;
console.log = (...a) => { orig('[anisnatch]', ...a); };

const res = await mod.getStreams({ title: "Frieren: Beyond Journey's End", year: 2023 }, 'tv', 1, 1);
console.log('RESULT COUNT:', res.length);
for (const s of res.slice(0, 4)) console.log(' -', s.name, '|', String(s.url).slice(0, 90));
process.exit(0);
