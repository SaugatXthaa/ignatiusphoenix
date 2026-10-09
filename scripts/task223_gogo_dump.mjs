// Task 223 B1c — dump gogoanime.by homepage + probe classic gogo ajax endpoints.
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, ajax) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(ajax ? { 'X-Requested-With': 'XMLHttpRequest' } : {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

const home = await g('https://gogoanime.by/');
fs.writeFileSync('/tmp/gogo_home.html', home.body);
console.log('home saved', home.status, home.body.length);
