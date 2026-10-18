// Task 293 — Animo token-clamp regression pin (r32 correction):
// the REAL cdn.4animo.xyz getSources token is 302 chars — the original
// run-5 256 clamp rejected EVERY real token and zeroed the source (measured
// live: search 200 → slug ok → watch 200 → token ok → episodes 200 → embed
// 200 → getSources t=302 chars). The clamp is a garbage-guard, not a shape
// assert; this unit pins the observed-real token ACCEPTED and pathological
// payloads still refused.
import { readFileSync } from 'node:fs';

let PASS = 0, FAIL = 0;
const t = (name, ok, extra = '') => { ok ? PASS++ : FAIL++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`); };

const src = readFileSync('src/source/Animo.js', 'utf8');
const maxM = src.match(/const ANIMO_TOKEN_MAX = (\d+);/);
const reM = src.match(/const ANIMO_TOKEN_RE = \/\^\[A-Za-z0-9_.-\]\{(\d+),(\d+)\}\$\/;/);
t('clamp constants exist', !!maxM && !!reM, `max=${maxM?.[1]} re={${reM?.[1]},${reM?.[2]}}`);
const max = Number(maxM?.[1]);
const min = Number(reM?.[1]);
const reMax = Number(reM?.[2]);
const re = new RegExp(`^[A-Za-z0-9_.-]{${min},${reMax}}$`);

// the observed-real token class: 302 chars of the site's own alphabet
const REAL = 'A'.repeat(302);
t('302-char real token ACCEPTED', re.test(REAL) && REAL.length <= max, `max=${max}`);
// the AJAX_TOKEN class: 32 hex
t('32-char AJAX_TOKEN accepted', re.test('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'));
// garbage still refused: empty, too-short, newline-injection, 1100 chars, scheme chars
t('pathological payloads refused', !re.test('') && !re.test('short') && !re.test('a'.repeat(1100)) && !re.test('abc%20def') && !re.test('tok\neval'));
t('comment documents the 302 measurement', src.includes('the real getSources token is 302 chars'));

console.log(`\ntask293_animo_token_unit: ${PASS} pass / ${FAIL} fail`);
process.exit(FAIL ? 1 : 0);
