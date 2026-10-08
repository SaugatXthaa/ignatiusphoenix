// Task 221: reproduce the /proxy 403 from INSIDE the repo (same node_modules,
// same import graph as the server) to see what differs from the standalone test.
const UP = 'https://h.plumbingservice.cc/q?q=IVoXFEhOCScSHx9QTExUPSwbfQxIOD0kOXQ3LB9mPwV1Gxh4RiEkNzw5KiQpAVU2FCE-GngEBhMCOS4ZAhMzEQghUmdBIykFKSI7BlctVRAXIz0VGTQWAycNBistZiAPPh0aGwFeUGVWH0EcUk5YY20YYAMVdH5nOnh5OE0bLAc_CgdEUFZDOxIbHBlZTBYlNAJ9AEQyK2shLmxhQ2sGEzMfC1hQVkM7EhscGVlMFiU0An0ARDIrayEuYT4S';
const headers = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': '*/*',
  'Referer': 'https://stellar.gdn/',
  'Origin': 'https://stellar.gdn',
};

// 1) plain undici fetch from repo cwd
try {
  const r = await fetch(UP, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  const body = await r.text();
  console.log('[repo undici]', r.status, '| m3u8:', body.includes('#EXTM3U'), '| len:', body.length);
} catch (e) { console.log('[repo undici] ERR', e.message); }

// 2) the repo Fetcher with rawBuffer (exactly what the proxy's plain attempt does)
try {
  const { Fetcher } = await import('../src/utils/Fetcher.js').catch(() => import('../src/utils/index.js'));
  const fetcher = new Fetcher(console);
  const plain = await fetcher.fetchWithTimeout(null, new URL(UP), { timeout: 15000, headers, rawBuffer: true });
  const data = Buffer.isBuffer(plain.data) ? plain.data : Buffer.from(String(plain.data || ''), 'utf8');
  console.log('[repo Fetcher]', plain.status, '| m3u8:', data.toString('utf8').includes('#EXTM3U'), '| len:', data.length);
} catch (e) { console.log('[repo Fetcher] ERR', e?.name, e?.message?.slice(0, 120)); }

// 3) got-scraping from repo (what the buffered branch's got GET does)
try {
  const { gotScraping } = await import('got-scraping');
  const r = await gotScraping.get(UP, {
    headers, timeout: { request: 15000 }, throwHttpErrors: false,
    followRedirect: true, responseType: 'buffer', retry: { limit: 0 }, http2: false,
  });
  console.log('[repo got-scraping]', r.statusCode, '| m3u8:', String(r.body).includes('#EXTM3U'), '| len:', String(r.body).length);
} catch (e) { console.log('[repo got-scraping] ERR', e?.message?.slice(0, 120)); }
