#!/usr/bin/env node
// Task 257 — probe cinecloud /w/ and /f/ pages directly for a live fileId
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ids = process.argv.slice(2);
for (const id of ids) {
  for (const path of ['w', 'f']) {
    const url = `https://new5.cinecloud.site/${path}/${id}`;
    const t0 = Date.now();
    try {
      const r = await gotScraping(url, {
        headers: { 'User-Agent': UA, Referer: 'https://cinefreak.net/' },
        timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: true,
      });
      const body = typeof r.body === 'string' ? r.body : '';
      const hasVd = /vd|video-downloads\.googleusercontent/.test(body);
      const challenge = /Just a moment|challenge-platform/.test(body.slice(0, 3000));
      console.log(`${url} → ${r.statusCode} ${((Date.now() - t0) / 1000).toFixed(1)}s len=${body.length} vdMatch=${hasVd} challenge=${challenge}`);
      const m = body.match(/https:\/\/video-downloads\.googleusercontent\.com\/[A-Za-z0-9_\-]+/);
      if (m) console.log('   DIRECT:', m[0].slice(0, 100));
      else if (body.length < 600) console.log('   body:', body.slice(0, 200).replace(/\s+/g, ' '));
    } catch (e) {
      console.log(`${url} → ERR ${String(e?.message || e).slice(0, 90)}`);
    }
  }
}
