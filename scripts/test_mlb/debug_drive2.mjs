// Debug 2: what status does the POST get? + got-scraping POST test
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

const fetcherMod = await import('/home/z/my-project/phoenix-analysis/src/utils/Fetcher.js');
const fetcher = new fetcherMod.Fetcher(console);
const ctx = { hostUrl: new URL('http://127.0.0.1:7758'), id: 'debug', ip: '127.0.0.1', config: {} };

const driveUrl = 'https://kitecloud.me/drive/E6iNglH_h0z7oeMWJsO0ve2c2tbZkGNJ-359ooVcZxgm0M5whMQwhjrN6ACui5tF7SoHa0rKiYyxCPLflBoutQ';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 1. Raw https.request status
try {
  await fetcher.fetch(ctx, new URL(driveUrl), {
    method: 'POST', data: 'get_10gbps_link=1',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': driveUrl, 'Origin': 'https://kitecloud.me' },
    maxRedirects: 0, timeout: 12000,
  });
} catch (e) {
  console.log('https.request POST → status:', e.status, e.statusText, '| cf-mitigated:', e.headers?.['cf-mitigated'], '| server:', e.headers?.server);
}

// 2. got-scraping POST with followRedirect false
const { gotScraping } = await import('got-scraping');
try {
  const resp = await gotScraping.post(driveUrl, {
    body: 'get_10gbps_link=1',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': driveUrl, 'Origin': 'https://kitecloud.me' },
    timeout: { request: 15000 },
    throwHttpErrors: false,
    followRedirect: false,
  });
  console.log('got-scraping POST → status:', resp.statusCode, '| location:', (resp.headers.location || '').slice(0, 80));
} catch (e) {
  console.log('got-scraping POST FAILED:', e?.message?.slice(0, 100));
}
