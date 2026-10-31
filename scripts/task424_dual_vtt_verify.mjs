// Task 424 probe — fetch the Moana DUAL track from prod and byte-verify the merged VTT.
import { execSync } from 'node:child_process';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
// 1. get the subtitle list (plain face, owner-default — keyed providers firing)
const res = await fetch(`${BASE}/subtitles/movie/tmdb:1108427.json`);
const j = await res.json();
console.log('debug:', res.headers.get('x-phoenix-subs-debug'));
const subs = j.subtitles || [];
const dual = subs.find((s) => s.dual === true || String(s.lang).includes('+') || /dual/i.test(String(s.label || '')));
if (!dual) { console.log('NO DUAL TRACK IN RESPONSE'); process.exit(1); }
console.log('dual track:', JSON.stringify({ id: dual.id, lang: dual.lang, label: dual.label, dual: dual.dual }));
console.log('dual url:', String(dual.url).slice(0, 140));

// 2. fetch the VTT bytes
const t0 = Date.now();
const vres = await fetch(dual.url);
const text = await vres.text();
const ms = Date.now() - t0;
console.log(`\nVTT fetch: HTTP ${vres.status} in ${ms}ms; bytes=${Buffer.byteLength(text)}`);
const errHeader = vres.headers.get('x-subtitle-error');
if (errHeader) console.log('X-Subtitle-Error:', errHeader);

// 3. content analysis
const cues = (text.match(/-->[\s\S]*?(?=\n\n|$)/g) || []).length;
const koChars = (text.match(/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/g) || []).length;
const latin = (text.match(/[A-Za-z]/g) || []).length;
console.log(`cues=${cues}; hangul_chars=${koChars}; latin_chars=${latin}`);
const bTag = /<b>/i.test(text), fontTag = /<font/i.test(text);
console.log(`merge markup: <b>=${bTag} <font>=${fontTag}`);
// sample cues
const lines = text.split('\n').filter((l) => l.trim() && !/-->/.test(l) && !/^(WEBVTT|NOTE|Kind:|Language:)/i.test(l) && !/^\d+$/.test(l.trim()));
console.log('\nsample lines:');
for (const l of lines.slice(0, 8)) console.log('  ', l.slice(0, 100));
// first 1200 raw chars
console.log('\nraw head:\n' + text.slice(0, 600).replace(/\n/g, ' ⏎ '));
