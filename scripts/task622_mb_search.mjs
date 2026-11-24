// Task 622 — replicate moviebox findItems API call exactly
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const API = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';

const r0 = await gotScraping.post(`${API}/subject/search-suggest`, {
  headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({ keyword: 'a', perPage: 1 }),
  timeout: { request: 15000 }, throwHttpErrors: false,
});
console.log('mint:', r0.statusCode, 'x-user?', !!r0.headers['x-user']);
const jwt = r0.headers['x-user'] ? JSON.parse(r0.headers['x-user']).token : null;
console.log('jwt:', jwt ? jwt.slice(0, 25) + '...' : 'NULL');

for (const [body, label] of [
  [{ keyword: 'Iron Man', page: 1, perPage: 20, subjectType: 1 }, 'movie search'],
  [{ keyword: 'Iron Man', page: 1, perPage: 20, subjectType: 0 }, 'subjectType 0'],
  [{ keyword: 'Iron Man', page: 1, perPage: 20 }, 'no subjectType'],
]) {
  const r = await gotScraping.post(`${API}/subject/search`, {
    headers: {
      'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json',
      'Authorization': `Bearer ${jwt}`,
      'X-Client-Info': JSON.stringify({ timezone: 'UTC' }),
      'X-Request-Lang': 'en',
    },
    body: JSON.stringify(body),
    timeout: { request: 15000 }, throwHttpErrors: false,
  });
  let n = 0, first = null;
  try { const d = JSON.parse(r.body); n = d?.data?.items?.length || 0; first = d?.data?.items?.[0]?.title; } catch {}
  console.log(`${label}: status=${r.statusCode} items=${n} first="${first}" body[0..120]=${String(r.body).slice(0, 120)}`);
}
process.exit(0);
