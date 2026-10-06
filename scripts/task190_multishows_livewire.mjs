import { createRequire } from 'module';
const require = createRequire(import.meta.url);
// Task 190v — Livewire probe: the search page is now a Livewire component
// (wire:snapshot embedded, results via POST /livewire/update). Extract the
// snapshot + CSRF, POST the update, and check the rendered HTML for cards.
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE_HEADERS = { 'User-Agent': UA, Accept: 'text/html,*/*' };
const mod = require('../src/nuvio/multishows.cjs');

function decodeEntities(s) { return String(s).replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }

(async () => {
  // clearance
  const first = await gotScraping({ url: 'https://multishows.top/', headers: BASE_HEADERS, throwHttpErrors: false, timeout: { request: 12000 } });
  const q = mod.buildChallengeQuery(String(first.body || ''));
  const t = q.action + '?' + new URLSearchParams(q.fields).toString();
  const res = await gotScraping({ url: t, headers: { ...BASE_HEADERS, referer: 'https://multishows.top/' }, throwHttpErrors: false, followRedirect: false, timeout: { request: 12000 } });
  const jarParts = new Set();
  for (const c of (res.headers['set-cookie'] || [])) jarParts.add(String(c).split(';')[0]);
  const cookie = [...jarParts].join('; ');
  console.log('clearance:', cookie.split('=')[0]);

  const page = await gotScraping({ url: 'https://multishows.top/search/Inception', headers: { ...BASE_HEADERS, cookie }, throwHttpErrors: false, timeout: { request: 15000 } });
  const html = String(page.body || '');
  for (const c of (page.headers['set-cookie'] || [])) jarParts.add(String(c).split(';')[0]);
  const jar = [...jarParts].join('; ');

  // snapshot + csrf
  const snapM = html.match(/wire:snapshot="([^"]+)"/);
  const csrfM = html.match(/name="csrf-token" content="([^"]+)"/) || html.match(/"csrf(?:-token)?":"([^"]+)"/) || html.match(/data-csrf="([^"]+)"/);
  if (!snapM) { console.log('no wire:snapshot — protocol differs'); process.exit(1); }
  const snapshot = decodeEntities(snapM[1]);
  const csrf = csrfM ? decodeEntities(csrfM[1]) : null;
  console.log('snapshot:', snapshot.length + 'B', 'csrf:', csrf ? csrf.slice(0, 12) + '…' : 'none');
  const snap = JSON.parse(snapshot);
  console.log('component:', snap.memo?.name || 'unknown');

  // POST /livewire/update
  const payload = {
    _token: csrf || '',
    components: [{ snapshot, updates: {}, calls: [] }],
  };
  const upd = await gotScraping({
    url: 'https://multishows.top/livewire/update',
    method: 'POST',
    headers: {
      'User-Agent': UA, 'Content-Type': 'application/json', Accept: '*/*',
      cookie: jar,
      ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}),
      referer: 'https://multishows.top/search/Inception',
      'X-Livewire': '',
    },
    body: JSON.stringify(payload),
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  console.log('livewire/update:', upd.statusCode);
  const body = String(upd.body || '');
  console.log('resp head:', body.slice(0, 200).replace(/\s+/g, ' '));
  try {
    const j = JSON.parse(body);
    const comp = j.components?.[0];
    const out = comp?.effects?.html || comp?.html || '';
    console.log('html len:', out.length);
    const cards = mod.parseSearchCards(out);
    console.log('parseSearchCards on livewire html:', cards.length, JSON.stringify(cards.slice(0, 3)));
    if (!cards.length) console.log('html head:', out.slice(0, 500).replace(/\s+/g, ' '));
  } catch (e) { console.log('non-JSON response:', body.slice(0, 300)); }
  process.exit(0);
})();
