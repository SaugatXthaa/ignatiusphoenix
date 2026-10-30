#!/usr/bin/env node
// Task 258 — filmu.in API chain verification (the cineby-family revival candidate)
import { gotScraping } from 'got-scraping';
import { execFile } from 'child_process';

const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function curl(url, { referer, maxTime = 25 } = {}) {
  return new Promise((resolve) => {
    const args = ['-sS', '--max-time', String(maxTime), '--compressed', '-w', '\\n__M__:%{http_code}:%{time_total}', '-H', `User-Agent: ${CHROME_UA}`, '-H', 'Accept: application/json,text/*;q=0.9'];
    if (referer) args.push('-H', `Referer: ${referer}`);
    args.push(url);
    execFile('curl', args, { timeout: (maxTime + 10) * 1000, maxBuffer: 30 * 1024 * 1024 }, (err, stdout) => {
      const m = stdout.match(/\n__M__:(\d+):([\d.]+)\s*$/);
      resolve({ status: m ? +m[1] : 0, t: m ? +m[2] : 0, body: stdout.replace(/\n__M__:[\d:.]+\s*$/, '') });
    });
  });
}

async function got(url, { referer } = {}) {
  const t0 = Date.now();
  try {
    const r = await gotScraping({ url, headers: { 'user-agent': CHROME_UA, accept: 'application/json', ...(referer ? { referer } : {}) }, throwHttpErrors: false, timeout: { request: 25000 }, https: { rejectUnauthorized: false } });
    return { status: r.statusCode, t: (Date.now() - t0) / 1000, body: typeof r.body === 'string' ? r.body : '' };
  } catch (e) { return { status: 0, t: (Date.now() - t0) / 1000, body: String(e?.message).slice(0, 100) }; }
}

function summarize(tag, r) {
  let info = '';
  try {
    const j = JSON.parse(r.body);
    if (j.streams) info = `ok=${j.ok} serverKeys=[${Object.keys(j.streams).join(',')}] counts=${Object.entries(j.streams).map(([k, v]) => `${k}:${v.length}`).join(' ')}`;
    else if (j.results) info = `results=${j.results.length}`;
    else info = `keys=[${Object.keys(j).slice(0, 8).join(',')}]`;
    const first = j.streams?.AllMovieLand?.[0] || j.results?.[0];
    if (first) info += ` | first: ${(first.url || first.title || '').slice(0, 90)}`;
  } catch { info = r.body.replace(/\s+/g, ' ').slice(0, 80); }
  console.log(`${tag.padEnd(28)} ${String(r.status).padEnd(3)} ${r.t.toFixed(1)}s ${info}`);
}

// 1. movieapi4 imdb streams — Inception movie
for (const [label, fn] of [['curl', (u, o) => curl(u, o)], ['got', (u, o) => got(u, o)]]) {
  summarize(`${label} imdb/streams/tt1375666`, await fn('https://movieapi4.filmu.in/imdb/streams/tt1375666', { referer: 'https://embed.filmu.in/' }));
}
// series probe: Breaking Bad S1E1
summarize('curl imdb/streams/tt0903747 s1e1', await curl('https://movieapi4.filmu.in/imdb/streams/tt0903747?season=1&episode=1', { referer: 'https://embed.filmu.in/' }));
// Frieren series
summarize('curl imdb/streams/tt22248376 s1e1', await curl('https://movieapi4.filmu.in/imdb/streams/tt22248376?season=1&episode=1', { referer: 'https://embed.filmu.in/' }));

// 2. maxplayer railway search+streams
summarize('railway search inception', await curl('https://filmu-maxplayer-production.up.railway.app/search?q=inception'));
// 3. rest/api proxy host candidates ($t): probe known filmu api hosts
for (const h of ['https://api.filmu.in', 'https://api2.filmu08.workers.dev', 'https://box.filmu.in', 'https://prime.filmu.in', 'https://server2.filmu.in']) {
  const r = await curl(`${h}/rest/api/servers?id=27205&epNum=0`);
  let info;
  try { const j = JSON.parse(r.body); info = `keys=[${Object.keys(j).slice(0, 6).join(',')}]`; } catch { info = r.body.replace(/\s+/g, ' ').slice(0, 60); }
  console.log(`${h.padEnd(36)} ${String(r.status).padEnd(3)} ${r.t.toFixed(1)}s ${info}`);
}
