// Task 622 — inspect subjectType values on moviebox search results
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const API = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';

const r0 = await gotScraping.post(`${API}/subject/search-suggest`, {
  headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({ keyword: 'a', perPage: 1 }),
  timeout: { request: 15000 }, throwHttpErrors: false,
});
const jwt = JSON.parse(r0.headers['x-user']).token;

const q = async (body) => {
  const r = await gotScraping.post(`${API}/subject/search`, {
    headers: {
      'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json',
      'Authorization': `Bearer ${jwt}`,
      'X-Client-Info': JSON.stringify({ timezone: 'UTC' }), 'X-Request-Lang': 'en',
    },
    body: JSON.stringify(body), timeout: { request: 15000 }, throwHttpErrors: false,
  });
  return JSON.parse(r.body);
};

const d = await q({ keyword: 'Iron Man', page: 1, perPage: 20 });
console.log('unfiltered items (subjectType, title, releaseDate, id):');
for (const it of d.data.items.slice(0, 12)) {
  console.log('  ', it.subjectType, '|', it.title, '|', it.releaseDate, '|', it.subjectId, '|', String(it.detailPath).slice(0, 50));
}
// series check: Frieren
const d2 = await q({ keyword: 'Frieren', page: 1, perPage: 20 });
console.log('\nFrieren unfiltered:');
for (const it of d2.data.items.slice(0, 8)) {
  console.log('  ', it.subjectType, '|', it.title, '|', it.releaseDate, '|', it.subjectId);
}
process.exit(0);
