#!/usr/bin/env node
// Task 570 — full playimdb API payload + master-host playability check.
import { gotScraping } from 'got-scraping';
import { execFileSync } from 'child_process';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = {
  Origin: 'https://nextgencloudfabric.com',
  Referer: 'https://nextgencloudfabric.com/',
  'User-Agent': UA,
};

const r = await gotScraping({
  url: 'https://streamdata.vaplayer.ru/api.php?tmdb=27205&type=movie',
  headers: H, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 },
});
const j = JSON.parse(String(r.body || ''));
console.log('status_code:', j.status_code, ' default_subs:', (j.default_subs || []).length);
console.log('title:', j.data?.title, ' imdb:', j.data?.imdb_id);
console.log('file_name:', j.data?.file_name);
console.log('stream_urls:', JSON.stringify(j.data?.stream_urls, null, 1));

// playability: Range GET 0-1023 on the first two mirrors
const urls = (j.data?.stream_urls || []).slice(0, 2);
for (const u of urls) {
  const host = new URL(u).host;
  try {
    const rr = await gotScraping({
      url: u, method: 'GET', headers: { ...H, Range: 'bytes=0-1023', Referer: 'https://nextgencloudfabric.com/' },
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      throwHttpErrors: false, timeout: { request: 20000 },
    });
    const buf = rr.rawBody || Buffer.from([]);
    const isMp4 = buf.length > 12 && buf.slice(4, 8).toString() === 'ftyp';
    const isTs = buf.length > 0 && buf[0] === 0x47;
    const isM3u8 = buf.slice(0, 7).toString().includes('#EXTM3U');
    console.log(`mirror ${host}: ${rr.statusCode} ${buf.length}B mp4=${isMp4} ts=${isTs} m3u8=${isM3u8} ct=${String(rr.headers['content-type'] || '').slice(0, 40)}`);
  } catch (e) {
    console.log(`mirror ${host}: ERR ${String(e.message).slice(0, 80)}`);
  }
}

// TV shape too
const tv = await gotScraping({
  url: 'https://streamdata.vaplayer.ru/api.php?tmdb=1399&type=tv&s=1&e=1',
  headers: H, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 },
});
try {
  const tj = JSON.parse(String(tv.body || ''));
  console.log('\nTV GoT S1E1:', tj.status_code, tj.data?.title, 'urls:', (tj.data?.stream_urls || []).length, 'file:', String(tj.data?.file_name || '').slice(0, 80));
} catch { console.log('\nTV GoT:', tv.statusCode, String(tv.body || '').slice(0, 150)); }
