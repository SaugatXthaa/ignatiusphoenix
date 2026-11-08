#!/usr/bin/env node
// Task 498 floor drive — the global real-formats law (§10 staticAudioFace
// REPLACE branch + buildStreamResults staticCountryCodes marker).
// Run: node scripts/task498_unit.mjs   (exit 0 = all green)
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { buildStreamResults } from '../src/source/nuvioHelpers.js';

let fails = 0;
const ok = (cond, name, got) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  got=${JSON.stringify(got)}`}`);
  if (!cond) fails++;
};
const face = (m) => m.countryCodes;
const em = (meta, href = 'https://cdn.example/v.mkv') => {
  const u = { url: new URL(href), format: 'mp4', meta: { ...meta } };
  enrichMeta(u);
  return u.meta;
};

// 1) REPLACE: static face + Hindi-only release → profile extras dropped
const m1 = em({
  countryCodes: ['multi', 'hi', 'en'], staticAudioFace: true,
  title: 'Animal 2023 Hindi 1080p WEB-DL',
});
ok(JSON.stringify(face(m1)) === JSON.stringify(['multi', 'hi']), '1 static face + Hindi title → replaced', face(m1));

// 2) REPLACE: dual south-Indian release → both tokens, no hi/en extras
const m2 = em({
  countryCodes: ['multi', 'hi', 'en'], staticAudioFace: true,
  title: 'RRR 2022 Tamil Telugu 2160p WEB-DL Tamil',
});
ok(JSON.stringify(face(m2)) === JSON.stringify(['multi', 'ta', 'te']), '2 static face + Tamil/Telugu → replaced', face(m2));

// 3) FALLBACK: static face + tokenless title → profile byte-identical
const m3 = em({
  countryCodes: ['multi', 'hi', 'en'], staticAudioFace: true,
  title: 'Dune Part Two 2024 1080p AMZN WEB-DL DDP5.1',
});
ok(JSON.stringify(face(m3)) === JSON.stringify(['multi', 'hi', 'en']), '3 static face + no tokens → profile stands', face(m3));

// 4) MEASURED WINS: length≥2 face WITHOUT the marker is untouched even with tokens
const m4 = em({
  countryCodes: ['multi', 'hi', 'ta', 'te', 'en'],
  title: 'RRR 2022 Tamil Telugu 2160p',
});
ok(JSON.stringify(face(m4)) === JSON.stringify(['multi', 'hi', 'ta', 'te', 'en']), '4 measured face (no marker) untouched', face(m4));

// 5) LEGACY ADD law unchanged: [de] + English token
const m5 = em({ countryCodes: ['de'], title: 'Inception 2010 English 1080p BluRay' });
ok(face(m5).includes('de') && face(m5).includes('en'), '5 legacy [de] add-branch still fires', face(m5));

// 6) IDEMPOTENCY: enrichMeta twice on a replaced meta converges
const raw = { url: new URL('https://cdn.example/x.mkv'), format: 'mp4', meta: { countryCodes: ['multi', 'hi', 'en'], staticAudioFace: true, title: 'Machine 2017 Hindi 720p HDRip' } };
enrichMeta(raw); enrichMeta(raw);
ok(JSON.stringify(face(raw.meta)) === JSON.stringify(['multi', 'hi']), '6 idempotent re-entry', face(raw.meta));

// 7) helper marker: staticCountryCodes:true + no audioTracks → staticAudioFace on meta
const r7 = buildStreamResults({
  streams: [{ url: 'https://cdn.example/a.mkv', quality: '1080p', title: 'Movie.2024.1080p.Hindi.WEB-DL' }],
  title: 'Movie 2024', sourceId: 'x', sourceLabel: 'X',
  countryCodes: ['multi', 'hi', 'en'], staticCountryCodes: true,
});
ok(r7.length === 1 && r7[0].meta.staticAudioFace === true, '7 helper sets staticAudioFace on fallback face', r7[0]?.meta?.staticAudioFace);
const f7 = em(r7[0].meta);
ok(JSON.stringify(face(f7)) === JSON.stringify(['multi', 'hi']), '7b and §10 then replaces it', face(f7));

// 8) helper: explicit audioTracks = measured → NO marker even when opted in
const r8 = buildStreamResults({
  streams: [{ url: 'https://cdn.example/b.mkv', quality: '1080p', audioTracks: ['Hindi', 'Tamil'] }],
  title: 'Movie 2024', sourceId: 'x', sourceLabel: 'X',
  countryCodes: ['multi', 'hi', 'en'], staticCountryCodes: true,
});
ok(r8[0].meta.staticAudioFace === undefined, '8 measured audioTracks face never marked', r8[0]?.meta?.staticAudioFace);
ok(JSON.stringify(face(r8[0].meta)) === JSON.stringify(['multi', 'hi', 'ta']), '8b measured face derives from tracks', face(r8[0].meta));

// 9) helper default: no flag → no marker (Cineby measured-param case safe)
const r9 = buildStreamResults({
  streams: [{ url: 'https://cdn.example/c.mkv', quality: '1080p' }],
  title: 'Movie 2024', sourceId: 'x', sourceLabel: 'X',
  countryCodes: ['multi', 'ja'],
});
ok(r9[0].meta.staticAudioFace === undefined, '9 default caller (measured param) unmarked', r9[0]?.meta?.staticAudioFace);
ok(JSON.stringify(face(r9[0].meta)) === JSON.stringify(['multi', 'ja']), '9b measured param face intact', face(r9[0].meta));

// 10) the AniSnatch enum fix: no undefined codes leak into faces
const r10 = buildStreamResults({
  streams: [{ url: 'https://cdn.example/d.mkv', quality: '1080p' }],
  title: 'Ep 1', sourceId: 'anisnatch', sourceLabel: 'AniSnatch',
  countryCodes: ['multi', 'en', 'ja'],
});
ok(face(r10[0].meta).every((c) => typeof c === 'string'), '10 no undefined code in face', face(r10[0].meta));

console.log(fails === 0 ? '\nALL GREEN' : `\n${fails} FAILURE(S)`);
process.exit(fails === 0 ? 0 : 1);
