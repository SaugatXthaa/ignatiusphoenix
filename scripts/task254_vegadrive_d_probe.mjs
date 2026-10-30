#!/usr/bin/env node
// Task 254 — follow vegadrive /d/{id}/{server} routes
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://one.vegadrive.me';
const id = 'Nk6zyrnQlRm8YWSq8ZsOtztqdUcjhYAcism1b4wcrmj8jjoo';
const H = { 'user-agent': UA, referer: `${BASE}/s/${id}` };

for (const server of ['gofile', 'buzzheavier', 'vikingfile', 'skydrop', 'transferit']) {
  try {
    const r = await gotScraping({
      url: `${BASE}/d/${id}/${server}`,
      headers: H, followRedirect: false,
      timeout: { request: 20000 }, throwHttpErrors: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    console.log(`\n== /d/${server}: HTTP ${r.statusCode} loc=${(r.headers.location || '').slice(0, 110)}`);
    const body = String(r.body || '');
    if (r.statusCode === 200) {
      // look for js redirect or link
      const m = body.match(/(?:window\.location(?:\.href)?\s*=\s*|http-equiv="refresh"[^>]*url=|href=")([^"']{8,140})["']/i);
      if (m) console.log('   redirect-ish:', m[1].slice(0, 130));
      const t = body.match(/<title>([^<]*)<\/title>/i);
      if (t) console.log('   title:', t[1].slice(0, 100));
    }
  } catch (e) {
    console.log(`\n== /d/${server}: ERR ${e.code || e.message}`);
  }
}
