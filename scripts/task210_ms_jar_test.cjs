#!/usr/bin/env node
// Task 210 — browser-mimic: got + tough-cookie jar, page GET then Livewire POST
(async () => {
  const got = (await import('got')).got;
  const { CookieJar } = await import('tough-cookie');
  const jar = new CookieJar();
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
  const H = { 'user-agent': UA, 'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' };
  const label = (b) => (b.startsWith('{') ? 'JSON' : b.includes('One moment') ? 'WAIT' : b.includes('wsidchk') ? 'CHAL' : 'HTML');

  // browser navigation: root → search page (jar accumulates everything)
  const g0 = await got('https://multishows.top/', { headers: H, cookieJar: jar, throwHttpErrors: false, followRedirect: true, timeout: { request: 25000 } });
  console.log('ROOT:', g0.statusCode, label(String(g0.body)), '| jar:', (await jar.getCookies('https://multishows.top')).map(c => c.key).join(','));

  const g1 = await got('https://multishows.top/search/Inception', { headers: H, cookieJar: jar, throwHttpErrors: false, followRedirect: true, timeout: { request: 25000 } });
  const html = String(g1.body);
  console.log('SEARCH:', g1.statusCode, label(html), '| jar:', (await jar.getCookies('https://multishows.top')).map(c => c.key).join(','));

  if (label(html) !== 'HTML') { console.log('gated — stop'); return; }
  const csrf = (html.match(/livewireScriptConfig\s*=\s*\{[^}]*"csrf":"([^"]+)"/) || [])[1];
  let qs = null;
  for (const m of html.matchAll(/wire:snapshot="([^"]+)"/g)) {
    const dec = m[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
    try { const s = JSON.parse(dec); if (s.data && 'q' in s.data) { qs = s; break; } } catch { }
  }
  console.log('csrf:', !!csrf, 'qsnap:', !!qs);
  if (!qs) return;

  const payload = { _token: csrf, components: [{ snapshot: JSON.stringify(qs), updates: { q: 'Inception' }, calls: [] }] };
  const p1 = await got('https://multishows.top/livewire/update', {
    method: 'POST',
    headers: { ...H, 'accept': '*/*', 'content-type': 'application/json', 'x-csrf-token': csrf, 'x-livewire': '3', referer: 'https://multishows.top/search/Inception', origin: 'https://multishows.top' },
    cookieJar: jar,
    body: JSON.stringify(payload),
    throwHttpErrors: false,
    followRedirect: false,
    timeout: { request: 25000 },
  });
  const b = String(p1.body);
  console.log('POST#1:', p1.statusCode, b.length, label(b));
  if (label(b) === 'JSON') {
    const j = JSON.parse(b);
    const h = j.components?.[0]?.effects?.html;
    console.log('effects.html:', h ? h.length : 0, 'B');
  } else {
    // browser contract: wait + reload — replay the POST after 5.5s
    await new Promise(r => setTimeout(r, 5500));
    const p2 = await got('https://multishows.top/livewire/update', {
      method: 'POST',
      headers: { ...H, 'accept': '*/*', 'content-type': 'application/json', 'x-csrf-token': csrf, 'x-livewire': '3', referer: 'https://multishows.top/search/Inception', origin: 'https://multishows.top' },
      cookieJar: jar,
      body: JSON.stringify(payload),
      throwHttpErrors: false,
      followRedirect: false,
      timeout: { request: 25000 },
    });
    const b2 = String(p2.body);
    console.log('POST#2:', p2.statusCode, b2.length, label(b2));
    if (label(b2) === 'JSON') {
      const j = JSON.parse(b2);
      const h = j.components?.[0]?.effects?.html;
      console.log('effects.html:', h ? h.length : 0, 'B');
    }
  }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
