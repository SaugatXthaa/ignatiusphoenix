// Task 222: CineLite retry — angles not tried in Task 221
// A) gate conditionality (routes/methods/UA)  B) alternate hosts  C) watch-page SSR  D) app API
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = (url, extra = {}) => gotScraping({
  url,
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  headers: { 'User-Agent': UA, Referer: 'https://cinelite.xyz/', Origin: 'https://cinelite.xyz' },
  throwHttpErrors: false,
  timeout: { request: 20000 },
  ...extra,
});
const show = (tag, r, n = 220) => console.log(tag, r.statusCode, String(r.body || '').length + 'b', '::', String(r.body || '').slice(0, n).replace(/\s+/g, ' '));

// A1) gate conditionality — which routes demand turnstile?
for (const u of [
  'https://cinelite.xyz/api/sources?tmdbId=27205&mediaType=movie',
  'https://cinelite.xyz/api/v1/sources?tmdbId=27205&mediaType=movie',
  'https://cinelite.xyz/api/servers?tmdbId=27205&mediaType=movie',
  'https://cinelite.xyz/api/health', 'https://cinelite.xyz/api/status',
  'https://cinelite.xyz/api/movies', 'https://cinelite.xyz/api/trending',
]) { try { show(u.replace('https://cinelite.xyz', '') + ':', await g(u)); } catch (e) { console.log(u, 'ERR', e.message.slice(0, 60)); } }

// A2) POST variant + alternate method
try { show('POST /api/sources:', await g('https://cinelite.xyz/api/sources', { method: 'POST', json: { tmdbId: 27205, mediaType: 'movie' }, headers: { 'Content-Type': 'application/json' } })); } catch (e) { console.log('post ERR', e.message.slice(0, 60)); }

// B) alternate hosts
for (const h of ['api.cinelite.xyz', 'backend.cinelite.xyz', 'cinelite.com', 'www.cinelite.xyz', 'app.cinelite.xyz']) {
  try { show(h + ':', await g(`https://${h}/api/sources?tmdbId=27205&mediaType=movie`, { headers: { Referer: 'https://cinelite.xyz/' } })); } catch (e) { console.log(h, 'ERR', e.message.slice(0, 50)); }
}
