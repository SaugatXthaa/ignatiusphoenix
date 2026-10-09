// Task 223 B1e — player page anatomy: find the decryption routine + ajax chain.
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, referer) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

const encUrl = 'https://gogoanime.by/player/?source=embed&url=V3oraS9OdVNOdFNoTUZuWm9qa1FrQys3VS9Udzg0Y2REM2JtUThONEZzNzNaT1I1SGpzOEpvdXlWRGJBS05QU2ZaV3g4ZnhEdmlvR0luK2grbjNpTnlGR3pxSExZNHcrNjU5NlN0NGRPejJ6UHFFMnpYNUxTMUJGSDc4eDZsMC9VQytlTDV1MXBJL1djS29zbysrTDZ3PT0%3D';
const p = await g(encUrl, 'https://gogoanime.by/one-piece-1-episode-1-english-subbed/');
fs.writeFileSync('/tmp/gogo_player.html', p.body);
console.log('player page:', p.status, p.body.length);

// inline scripts that reference the url param / decrypt / ajax
const scripts = [...p.body.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.trim().length > 30);
console.log('inline scripts:', scripts.length);
for (const [i, s] of scripts.entries()) {
  const interesting = /atob|CryptoJS|decrypt|url|ajax|iframe|source|fetch|XMLHttp/i.test(s);
  if (!interesting) continue;
  console.log(`--- inline script #${i} (${s.length}b) ---`);
  console.log(s.trim().slice(0, 1600).replace(/\n{2,}/g, '\n'));
}
// external scripts on the player page
const ext = [...new Set([...p.body.matchAll(/src=["']([^"']+\.js[^"']*)["']/g)].map((m) => m[1]))];
console.log('external scripts:', ext.join(' | '));
