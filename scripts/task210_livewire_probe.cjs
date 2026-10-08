#!/usr/bin/env node
// Task 210 — probe MultiShows Livewire update protocol for search.
// The /search/<q> page now renders the component shell with q="" — results
// load via Livewire POST. This script extracts the wire:snapshot from the
// page and replays a $sync/updatedQ round-trip.
const BASE = 'https://multishows.top';

(async () => {
  // 1. fetch search page (plain got-scraping, session-less first try)
  const { gotScraping } = await import('got-scraping');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
  const headers = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  const page = await gotScraping({ url: `${BASE}/search/Inception`, headers, throwHttpErrors: false, http2: true, timeout: { request: 25000 } });
  const html = String(page.body || '');
  console.log('page status:', page.statusCode, 'len:', html.length);

  // 2. extract the snapshot that has the q property + csrf token
  const csrf = (html.match(/csrf-token" content="([^"]+)"/) || [])[1];
  console.log('csrf:', csrf ? csrf.slice(0, 8) + '…' : null);

  const snaps = [];
  for (const m of html.matchAll(/wire:snapshot="([^"]+)"/g)) {
    const dec = m[1]
      .replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    try { snaps.push(JSON.parse(dec)); } catch { }
  }
  console.log('parsed snapshots:', snaps.length);
  const searchComp = snaps.find((s) => s.data && 'q' in s.data);
  if (!searchComp) { console.log('no q-component snapshot found'); return; }
  console.log('component name:', searchComp.memo?.name, '| htmlHash:', searchComp.memo?.htmlHash);

  // 3. Livewire update call — sync q=Inception
  const payload = {
    _token: csrf,
    components: [{
      snapshot: JSON.stringify(searchComp),
      updates: { q: 'Inception' },
      calls: [],
    }],
  };
  const upd = await gotScraping({
    url: `${BASE}/livewire/update`,
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      'X-CSRF-TOKEN': csrf,
      'X-Livewire': '3',
      'Referer': `${BASE}/search/Inception`,
      'Origin': BASE,
    },
    json: payload,
    throwHttpErrors: false,
    http2: true,
    timeout: { request: 30000 },
  });
  const body = String(upd.body || '');
  console.log('update status:', upd.statusCode, 'len:', body.length);
  let j = null;
  try { j = JSON.parse(body); } catch { }
  if (!j) { console.log('non-JSON response:', body.slice(0, 300)); return; }
  const comp = j.components && j.components[0];
  const outHtml = comp && comp.effects && comp.effects.html;
  console.log('effects.html len:', outHtml ? outHtml.length : 0);
  if (outHtml) {
    const anchors = [...outHtml.matchAll(/href="https:\/\/multishows\.top\/(movie|tv-show)\/([a-z0-9-]+)"/g)].map((m) => m[1] + ':' + m[2]);
    console.log('result anchors:', [...new Set(anchors)].slice(0, 10).join(' | ') || '(none)');
  }
})().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
