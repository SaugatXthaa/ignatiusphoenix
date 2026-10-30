#!/usr/bin/env node
// Task 188 — regenerate task181_unit's live-captured fixtures:
//   1. scripts/task181_veev_gi_response.json  (veev gi API JSON, file.dv payload)
//   2. /tmp/coflix_info.hex                   (coflix AES envelope hex body)
// Doubles as the Wave-3 watch: proves veev/coflix upstream state RIGHT NOW.
// Flow mirrors src/extractor/Veev.js extractInternal exactly (no shortcuts).

import fs from 'fs';
import { gotScraping } from 'got-scraping';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VEEV_FILE_CODE = process.argv[2] || 'h9f6gi2zng1l'; // Task 181 Inception code
const VEEV_HOST = 'veev.to';

// Classic LZW string decompress (verbatim port from Veev.js)
function lzwDecode(j) {
  const k = (j + '').split('');
  let C = k[0], M = C;
  const U = [C];
  const D = {};
  let y = 256;
  for (let G = 1; G < k.length; G++) {
    const Y = k[G].charCodeAt(0);
    let I;
    if (Y < 256) I = k[G];
    else if (D[Y]) I = D[Y];
    else I = M + C;
    U.push(I);
    C = I.charAt(0);
    D[y] = M + C;
    y++;
    M = I;
  }
  return U.join('');
}

// ── 1. veev ────────────────────────────────────────────────────────────────
let veevOk = false;
try {
  const page = await gotScraping.get(`https://${VEEV_HOST}/e/${VEEV_FILE_CODE}`, {
    headers: { 'User-Agent': BROWSER_UA, Referer: 'https://movix.cash/', Accept: 'text/html,*/*' },
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  console.log(`veev page: ${page.statusCode}, bytes ${page.body?.length || 0}`);
  const fcMatch = (page.body || '').match(/window\._vvto\[[^\]]*\]\s*=\s*"([^"]+)"/);
  if (!fcMatch?.[1]) throw new Error('no fc token on page (page dead or moved)');
  const ch = lzwDecode(fcMatch[1]);
  const giUrl = `https://${VEEV_HOST}/dl?op=player_api&cmd=gi&file_code=${encodeURIComponent(VEEV_FILE_CODE)}`
    + `&r=${encodeURIComponent(String(Math.floor(Math.random() * 1e13)))}`
    + `&ch=${encodeURIComponent(ch)}&ie=1`;
  const gi = await gotScraping.get(giUrl, {
    headers: {
      'User-Agent': BROWSER_UA, Referer: `https://${VEEV_HOST}/e/${VEEV_FILE_CODE}`,
      Accept: 'application/json, text/plain, */*', 'X-Requested-With': 'XMLHttpRequest',
    },
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  const json = JSON.parse(gi.body || '{}');
  console.log(`veev gi: status=${json?.status} file_status=${json?.file?.file_status} dv=${Array.isArray(json?.file?.dv) ? json.file.dv.length : 'none'}`);
  if (json?.file?.dv?.length) {
    fs.writeFileSync(new URL('./task181_veev_gi_response.json', import.meta.url), JSON.stringify(json, null, 2));
    veevOk = true;
    console.log('veev fixture WRITTEN (upstream ALIVE)');
  } else {
    console.log('veev gi reachable but no dv payload — file dead/premium-only, fixture NOT refreshed');
  }
} catch (e) {
  console.log('veev FIXTURE FAILED:', e?.message || e);
}

// ── 2. coflix ──────────────────────────────────────────────────────────────
let coflixOk = false;
try {
  // info endpoint is hash-independent (serves ad config for any id — Task 181 RE)
  const info = await gotScraping.get('https://coflix.upn.one/api/v1/info?id=5fu6uu', {
    headers: { 'User-Agent': BROWSER_UA, Accept: '*/*', Referer: 'https://coflix.upn.one/' },
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  console.log(`coflix info: ${info.statusCode}, hex bytes ${(info.body || '').length}`);
  if (info.statusCode === 200 && /^[0-9a-f\s]+$/i.test((info.body || '').slice(0, 64))) {
    fs.writeFileSync('/tmp/coflix_info.hex', info.body);
    coflixOk = true;
    console.log('coflix fixture WRITTEN (info tier alive; video tier is the dead-hash class)');
  } else {
    console.log('coflix info not hex/200 — upstream moved? first 60:', String(info.body || '').slice(0, 60));
  }
} catch (e) {
  console.log('coflix FIXTURE FAILED:', e?.message || e);
}

console.log(`\nverdict: veev=${veevOk ? 'ALIVE+fixture' : 'down-or-dead'} coflix=${coflixOk ? 'info-tier+fixture' : 'down'}`);
process.exit(veevOk && coflixOk ? 0 : 1);
