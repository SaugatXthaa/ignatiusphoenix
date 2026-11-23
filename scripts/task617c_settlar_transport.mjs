// Task 617c diagnosis: replicate the addon's exact transport chain (gsGet)
// for mint+validate, then probe cross-transport fetches to isolate the 404.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SITE = 'https://ani.pm';

async function gsGet(url, headers, timeoutMs = 20000) {
  const res = await gotScraping.get(url, {
    headers,
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, text: res.body.toString(), hdrs: res.headers };
}

const boot = await gsGet(`${SITE}/api/anime/playback-bootstrap/anilist/8687?ep=1&lang=sub`, { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*' });
const bootJson = JSON.parse(boot.text);
const sel = bootJson.settlarSelection;
const sess = await gsGet(`${SITE}/api/anime/settlar/session?selection=${encodeURIComponent(sel)}&provider=anipm&ep=1&channel=sub&telemetry=0`, { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*' });
const sessJson = JSON.parse(sess.text);
const embedUrl = sessJson.embedUrl;
const t = new URL(embedUrl).searchParams.get('t');
const embed = await gsGet(`https://embed.settlar.io/api/embed/session?t=${encodeURIComponent(t)}`, { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Referer': embedUrl });
const embedJson = JSON.parse(embed.text);
const master = embedJson.source;
console.log('minted master:', master.slice(0, 70));

// VALIDATION fetch — the addon's resolveChain law (gsGet with headerGeneratorOptions)
const val = await gsGet(master, { 'User-Agent': UA, 'Accept': '*/*' });
console.log('validation fetch (gsGet, generated UA):', val.status, val.text.slice(0, 8).replace(/\n/g, ''));


await new Promise((r) => setTimeout(r, 12000));  // the addon probe's realistic gap
// fetch 1: got-scraping with the ADDON's default fixed UA (the /proxy proxyHeaders shape)
const r1 = await gotScraping.get(master, { headers: { 'User-Agent': UA, 'Accept': '*/*' }, timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: true });
console.log('fetch1 got/fixed-UA:', r1.statusCode, r1.body.toString().slice(0, 8).replace(/\n/g, ''));

// fetch 2: plain curl-equivalent (node fetch, minimal UA)
const r2 = await fetch(master, { headers: { 'User-Agent': UA } });
console.log('fetch2 node-fetch/UA:', r2.status, (await r2.text()).slice(0, 8).replace(/\n/g, ''));

// fetch 3: got again
const r3 = await gotScraping.get(master, { headers: { 'User-Agent': UA, 'Accept': '*/*' }, timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: true });
console.log('fetch3 got again:', r3.statusCode, r3.body.toString().slice(0, 8).replace(/\n/g, ''));
