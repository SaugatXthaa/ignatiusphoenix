#!/usr/bin/env node
// Task 210 — manual Livewire flow with full body dumps (debug harness)
(async () => {
  const mod = require('/home/z/my-project/phoenix-analysis/src/nuvio/multishows.cjs');
  const { gotScraping } = await import('got-scraping');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
  const H = { 'user-agent': UA, 'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' };

  // warm the module session
  await mod.fetchSitePage('/');

  const r1 = await gotScraping('https://multishows.top/search/Inception', { headers: H, throwHttpErrors: false, http2: true, timeout: { request: 25000 }, followRedirect: true });
  const html = String(r1.body || '');
  const set1 = (r1.headers['set-cookie'] || []).map(c => String(c).split(';')[0]);
  console.log('page:', r1.statusCode, html.length, 'B | set-cookie:', set1.map(c => c.split('=')[0]).join(',') || '(none)');

  const csrf = (html.match(/livewireScriptConfig\s*=\s*\{[^}]*"csrf":"([^"]+)"/) || [])[1];
  let qs = null;
  for (const m of html.matchAll(/wire:snapshot="([^"]+)"/g)) {
    const dec = m[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
    try { const s = JSON.parse(dec); if (s.data && 'q' in s.data) { qs = s; break; } } catch { }
  }
  console.log('csrf:', !!csrf, 'qsnap:', !!qs, '| wait-page?', html.includes('One moment'));
  if (!qs) return;

  const payload = { _token: csrf, components: [{ snapshot: JSON.stringify(qs), updates: { q: 'Inception' }, calls: [] }] };
  const cookies = set1;
  const H2 = { ...H, 'content-type': 'application/json', 'x-csrf-token': csrf, 'x-livewire': '3', referer: 'https://multishows.top/search/Inception', origin: 'https://multishows.top', ...(cookies.length ? { cookie: cookies.join('; ') } : {}) };

  const r2 = await gotScraping('https://multishows.top/livewire/update', { method: 'POST', headers: H2, body: JSON.stringify(payload), throwHttpErrors: false, http2: true, timeout: { request: 25000 }, followRedirect: false });
  const b2 = String(r2.body || '');
  console.log('POST#1:', r2.statusCode, b2.length, 'B | wait?', b2.includes('One moment'), '| json?', b2.startsWith('{'));
  const set2 = (r2.headers['set-cookie'] || []).map(c => String(c).split(';')[0]);
  console.log('  set-cookie:', set2.map(c => c.split('=')[0]).join(',') || '(none)');

  if (!b2.startsWith('{')) {
    await new Promise(r => setTimeout(r, 6000));
    const ck3 = set2.length ? set2 : cookies;
    const r3 = await gotScraping('https://multishows.top/livewire/update', { method: 'POST', headers: { ...H2, ...(ck3.length ? { cookie: ck3.join('; ') } : {}) }, body: JSON.stringify(payload), throwHttpErrors: false, http2: true, timeout: { request: 25000 }, followRedirect: false });
    const b3 = String(r3.body || '');
    console.log('POST#2:', r3.statusCode, b3.length, 'B | wait?', b3.includes('One moment'), '| json?', b3.startsWith('{'));
    if (b3.startsWith('{')) {
      const j = JSON.parse(b3);
      const h = j.components?.[0]?.effects?.html;
      console.log('html len:', h ? h.length : 0);
      const cards = mod.parseSearchCards(h || '');
      console.log('cards:', cards.length, cards.slice(0, 4).map(c => c.slug).join(' | '));
    } else {
      console.log('  body head:', JSON.stringify(b3.slice(0, 250)));
    }
  }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
