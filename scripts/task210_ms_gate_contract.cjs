#!/usr/bin/env node
// Task 210 — find the wait-gate pass contract using the module's client (got v14)
(async () => {
  const got = (await import('got')).got;
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
  const H = { 'user-agent': UA, 'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' };
  const jar = new Map();
  const cookieLine = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const absorb = (res) => {
    for (const c of (res.headers['set-cookie'] || [])) {
      const pair = String(c).split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  };
  const label = (b) => (b.startsWith('{') ? 'JSON' : b.includes('One moment') ? 'WAIT' : b.includes('wsidchk') ? 'CHAL' : 'HTML');

  console.log('== GET #1 ==');
  const g1 = await got('https://multishows.top/search/Inception', { headers: H, throwHttpErrors: false, timeout: { request: 25000 } });
  absorb(g1);
  console.log(g1.statusCode, String(g1.body).length, label(String(g1.body)), 'jar:', jar.size);

  console.log('== wait 5.5s, GET #2 ==');
  await new Promise(r => setTimeout(r, 5500));
  const g2 = await got('https://multishows.top/search/Inception', { headers: { ...H, ...(jar.size && { cookie: cookieLine() }) }, throwHttpErrors: false, timeout: { request: 25000 } });
  absorb(g2);
  console.log(g2.statusCode, String(g2.body).length, label(String(g2.body)), 'jar:', jar.size);

  if (label(String(g2.body)) === 'HTML') {
    const html = String(g2.body);
    const csrf = (html.match(/livewireScriptConfig\s*=\s*\{[^}]*"csrf":"([^"]+)"/) || [])[1];
    let qs = null;
    for (const m of html.matchAll(/wire:snapshot="([^"]+)"/g)) {
      const dec = m[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
      try { const s = JSON.parse(dec); if (s.data && 'q' in s.data) { qs = s; break; } } catch { }
    }
    console.log('csrf:', !!csrf, 'qsnap:', !!qs);
    if (!qs) return;
    const payload = { _token: csrf, components: [{ snapshot: JSON.stringify(qs), updates: { q: 'Inception' }, calls: [] }] };
    console.log('== POST #1 (immediate) ==');
    const p1 = await got('https://multishows.top/livewire/update', {
      method: 'POST', headers: { ...H, 'content-type': 'application/json', 'x-csrf-token': csrf, 'x-livewire': '3', referer: 'https://multishows.top/search/Inception', origin: 'https://multishows.top', ...(jar.size && { cookie: cookieLine() }) }, body: JSON.stringify(payload), throwHttpErrors: false, timeout: { request: 25000 },
    });
    absorb(p1);
    console.log(p1.statusCode, String(p1.body).length, label(String(p1.body)), 'jar:', jar.size);
    if (label(String(p1.body)) !== 'JSON') {
      console.log('== wait 5.5s, POST #2 ==');
      await new Promise(r => setTimeout(r, 5500));
      const p2 = await got('https://multishows.top/livewire/update', {
        method: 'POST', headers: { ...H, 'content-type': 'application/json', 'x-csrf-token': csrf, 'x-livewire': '3', referer: 'https://multishows.top/search/Inception', origin: 'https://multishows.top', ...(jar.size && { cookie: cookieLine() }) }, body: JSON.stringify(payload), throwHttpErrors: false, timeout: { request: 25000 },
      });
      absorb(p2);
      const b = String(p2.body);
      console.log(p2.statusCode, b.length, label(b), 'jar:', jar.size);
      if (label(b) === 'JSON') {
        const j = JSON.parse(b);
        const h = j.components?.[0]?.effects?.html;
        console.log('effects.html:', h ? h.length : 0, 'B');
      }
    }
  }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
