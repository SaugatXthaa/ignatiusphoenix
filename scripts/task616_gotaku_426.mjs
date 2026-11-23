// Task 616: characterize gotaku 426 on the episodes endpoint.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://gotaku.to/api/v1/titles/vbhgad/episodes?k=9';

async function t(label, headers, extra) {
  try {
    const res = await fetch(BASE, { headers, ...extra, signal: AbortSignal.timeout(15000) });
    const body = await res.text();
    console.log(`${label}: HTTP ${res.status} len=${body.length} head=${JSON.stringify(body.slice(0, 120))}`);
  } catch (e) { console.log(`${label}: ERROR ${String(e.message || e).slice(0, 90)}`); }
}

(async () => {
  await t('plain fetch, UA only', { 'User-Agent': UA });
  await t('UA+Referer+Accept', { 'User-Agent': UA, Referer: 'https://gotaku.to/', Accept: 'application/json, text/plain, */*' });
  await t('UA+X-Requested-With', { 'User-Agent': UA, Referer: 'https://gotaku.to/', 'X-Requested-With': 'XMLHttpRequest' });
  await t('UA+sec-ch headers', {
    'User-Agent': UA, Referer: 'https://gotaku.to/',
    Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="131"',
    'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin',
  });
  // compare: search endpoint still OK?
  try {
    const res = await fetch('https://gotaku.to/api/v1/titles?q=frieren&limit=3', { headers: { 'User-Agent': UA, Referer: 'https://gotaku.to/' }, signal: AbortSignal.timeout(15000) });
    console.log('search control: HTTP', res.status);
  } catch (e) { console.log('search control ERROR:', e.message); }
})();
