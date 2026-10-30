// Task 285 — MovieBox: does /subject/search work WITHOUT Authorization?
// (play already measured: 200 with no-Auth and garbage-Auth)
import { gotScraping } from 'got-scraping';

const API = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

for (const [tag, extra] of [
  ['search NO-AUTH', {}],
  ['search GARBAGE-AUTH', { Authorization: 'Bearer garbage.token.sig' }],
]) {
  const r = await gotScraping.post(`${API}/subject/search`, {
    headers: {
      'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json',
      'X-Client-Info': JSON.stringify({ timezone: 'UTC' }), 'X-Request-Lang': 'en',
      ...extra,
    },
    body: JSON.stringify({ keyword: 'Inception', page: 1, perPage: 3, subjectType: 1 }),
    timeout: { request: 20000 }, throwHttpErrors: false,
  });
  let items = null;
  try { items = JSON.parse(r.body)?.data?.items?.length; } catch { /* */ }
  console.log(`[${r.statusCode}] ${tag} → items=${items} x-user=${!!r.headers['x-user']} body=${r.body.slice(0, 120).replace(/\s+/g, ' ')}`);
}
