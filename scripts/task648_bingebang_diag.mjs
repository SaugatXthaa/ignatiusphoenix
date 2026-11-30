#!/usr/bin/env node
// Task 648 — Bingebang challenge-class diagnosis: UA/header matrix via curl TLS.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileP = promisify(execFile);

const URL_B = 'https://bingebang.sx/api/search/multi?query=Inception';
const URL_H = 'https://bingebang.sx/';

const variants = [
  ['SHORT_UA bare', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }],
  ['SHORT_UA+Accept+Lang', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9' }],
  ['FULL_UA homepage', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' }],
  ['SHORT_UA homepage', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }],
];

for (const [name, headers] of variants) {
  const url = name.includes('homepage') ? URL_H : URL_B;
  const args = ['-sS', '--max-time', '25', '-w', '\\n__HTTP__%{http_code}', url];
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  try {
    const { stdout } = await execFileP('curl', args, { timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
    const m = /__HTTP__(\d+)/.exec(stdout);
    const body = stdout.replace(/\n__HTTP__\d+/, '');
    const cf = /Just a moment|challenge-platform|cf-mitigated/i.test(body);
    console.log(`${name}: http=${m ? m[1] : '?'} ${body.length}b ${cf ? 'CHALLENGE' : 'CLEAN'} | head: ${body.slice(0, 90).replace(/\n/g, ' ')}`);
  } catch (e) {
    console.log(`${name}: FAIL ${String(e?.message || e).slice(0, 80)}`);
  }
}
