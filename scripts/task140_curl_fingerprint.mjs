// Task 140 — does a real curl TLS fingerprint pass the 4animo gate with Referer?
// (Stremio's player is libcurl-based → this decides device-direct viability)
import { execSync } from 'child_process';
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function gsGet(url, headers) {
  const res = await gotScraping.get(url, { headers, timeout: { request: 20000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  return { status: res.statusCode, text: res.body.toString() };
}
const EMBED_HEADERS = { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.7' };
const embedUrl = 'https://cdn.4animo.xyz/embed/a-1/4439/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1';
const page = await gsGet(embedUrl, EMBED_HEADERS);
const tokenMatch = page.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
const srcRes = await gsGet(`https://cdn.4animo.xyz/stream/getSources?t=${tokenMatch[1]}`, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': embedUrl });
const masterPath = JSON.parse(srcRes.text)?.sources?.[0]?.file;
const masterUrl = masterPath.startsWith('http') ? masterPath : `https://cdn.4animo.xyz/${masterPath.replace(/^\/+/, '')}`;
const referer = embedUrl;

// curl with Referer + browser UA (fingerprint = curl = Stremio-like)
const out = execSync(`curl -s -o /tmp/animo_master_curl.txt -w "%{http_code}" --max-time 20 -H "Referer: ${referer}" -H "User-Agent: ${UA}" "${masterUrl}"`, { encoding: 'utf8' });
const fs = await import('fs');
const body = fs.readFileSync('/tmp/animo_master_curl.txt', 'utf8');
console.log(`curl+Referer: ${out} EXTM3U=${body.trimStart().startsWith('#EXTM3U')}`);
console.log(body.slice(0, 120).replace(/\n/g, ' | '));
// curl bare (no headers at all)
const out2 = execSync(`curl -s -o /tmp/animo_master_curl2.txt -w "%{http_code}" --max-time 20 "${masterUrl}"`, { encoding: 'utf8' });
console.log(`curl bare: ${out2}`);
