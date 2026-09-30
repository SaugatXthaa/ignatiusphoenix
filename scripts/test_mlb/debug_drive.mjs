// Debug: call resolveDrive directly with the real addon Fetcher
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('/home/z/my-project/phoenix-analysis/src/nuvio/movielinkbd.cjs');

// Build the addon's Fetcher the way src/index.js does
const fetcherMod = await import('/home/z/my-project/phoenix-analysis/src/utils/Fetcher.js');
const fetcher = new fetcherMod.Fetcher(console);
const ctx = { hostUrl: new URL('http://127.0.0.1:7758'), id: 'debug', ip: '127.0.0.1', config: {} };

const driveUrl = 'https://kitecloud.me/drive/E6iNglH_h0z7oeMWJsO0ve2c2tbZkGNJ-359ooVcZxgm0M5whMQwhjrN6ACui5tF7SoHa0rKiYyxCPLflBoutQ';
try {
  const res = await fetcher.fetch(ctx, new URL(driveUrl), {
    method: 'POST',
    data: 'get_10gbps_link=1',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Referer': driveUrl,
      'Origin': 'https://kitecloud.me',
    },
    maxRedirects: 0,
    timeout: 12000,
  });
  console.log('STATUS:', res.status);
  console.log('HEADERS location:', res.headers?.location?.slice(0, 100));
  console.log('BODY first 200:', (res.data || '').slice(0, 200));
} catch (e) {
  console.log('THREW: type=', typeof e, 'name=', e?.name, 'message=', String(e?.message).slice(0, 100));
  console.log('e?.message type:', typeof e?.message);
  console.log('full:', JSON.stringify(Object.getOwnPropertyNames(e || {})));
}
