#!/usr/bin/env node
// Task 257 — full imdbplay chain exactly as the addon runs it, with ip diagnostics
import { gotScraping } from 'got-scraping';
const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };

for (let round = 1; round <= 3; round++) {
  // step1: garageband → fresh embed URL
  const g = await gotScraping('https://proxy.garageband.rocks/vs_src.php?type=tv&id=tt0903747&season=1&episode=1', { headers: { ...H, Referer: 'https://proxy.garageband.rocks/' }, timeout: { request: 20000 }, throwHttpErrors: false });
  const embed = String(g.body || '').match(/"src":"([^"]+)"/)?.[1];
  if (!embed) { console.log(round, 'no embed'); continue; }
  // step2: embed page → CFG.playerUrl
  const e = await gotScraping(embed, { headers: { ...H, Referer: 'https://proxy.garageband.rocks/' }, timeout: { request: 20000 }, throwHttpErrors: false });
  const cfgM = String(e.body || '').match(/window\.CFG\s*=\s*(\{[\s\S]*?\});/);
  const cfg = cfgM ? JSON.parse(cfgM[1].replace(/\\u0026/g, '&')) : null;
  if (!cfg?.playerUrl) { console.log(round, 'no playerUrl'); continue; }
  const playerUrl = new URL(cfg.playerUrl, embed).href;
  // step3: player page → apiToken
  const p = await gotScraping(playerUrl, { headers: { ...H, Referer: embed }, timeout: { request: 20000 }, throwHttpErrors: false });
  const tok = String(p.body || '').match(/"apiToken":"([^"]+)"/)?.[1];
  if (!tok) { console.log(round, 'no apiToken; status', p.statusCode); continue; }
  let tokIp = '?';
  try { tokIp = JSON.parse(Buffer.from(tok.split('.')[0], 'base64url').toString()).ip; } catch { }
  // parity dummy then API
  try { await gotScraping('https://stellarconductornexus.com/', { headers: H, timeout: { request: 8000 }, throwHttpErrors: false }); } catch { }
  const api = 'https://data.vidsrc.sh/api.php?type=tv&imdb=tt0903747&season=1&episode=1&stream_urls';
  const r = await gotScraping(api + '&api_token=' + encodeURIComponent(tok), { headers: { ...H, Referer: playerUrl }, timeout: { request: 20000 }, throwHttpErrors: false });
  console.log(`round${round}: token.ip=${tokIp} → API ${r.statusCode} ${String(r.body || '').slice(0, 60)}`);
  await new Promise(res => setTimeout(res, 1200));
}
process.exit(0);
