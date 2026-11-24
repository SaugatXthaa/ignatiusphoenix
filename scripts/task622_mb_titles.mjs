// Task 622 — moviebox health check on titles the site actually carries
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
  try { return JSON.parse(r.body); } catch { return null; }
};

const titles = ['Obsession', 'Deadpool', 'Oppenheimer', 'Dune', 'Interstellar', 'Breaking Bad', 'One Piece'];
for (const t of titles) {
  const d = await q({ keyword: t, page: 1, perPage: 20 });
  const items = d?.data?.items || [];
  const exact = items.filter(it => it.title.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim().startsWith(t.toLowerCase()));
  console.log(`${t}: total=${d?.data?.pager?.totalCount} exact-ish=${exact.length} first="${items[0]?.title} (${items[0]?.releaseDate})" st=${items[0]?.subjectType}`);
}
process.exit(0);
