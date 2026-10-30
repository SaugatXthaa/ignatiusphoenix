#!/usr/bin/env node
// Task 161f — verify verhdlink /api/embed-links: page → token → POST → sources
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const { gotScraping: gs } = await import('got-scraping');

async function pageToken(imdb) {
  const url = `https://verhdlink.cam/movie/${imdb}`;
  const r = await gs.get(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  const body = String(r.body || '');
  if (r.statusCode !== 200) return { status: r.statusCode, error: 'page ' + r.statusCode };
  const m = body.match(/token:\s*"([A-Za-z0-9._-]+)"/);
  if (!m) return { status: 200, error: 'no token in page' };
  // decode payload for sanity
  let payload = null;
  try { payload = Buffer.from(m[1].split('.')[0], 'base64').toString('utf8'); } catch {}
  // capture cookies for same-origin credentials
  const jar = [].concat(r.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
  return { status: 200, token: m[1], payload, jar };
}

async function embedLinks(imdb) {
  const p = await pageToken(imdb);
  console.log(`[${imdb}] page: ${p.status} token=${p.token ? 'OK' : 'MISSING'} payload=${p.payload || '-'} cookies=${p.jar ? 'yes' : 'no'}${p.error ? ' ERR:' + p.error : ''}`);
  if (!p.token) return null;
  const r = await gs.post('https://verhdlink.cam/api/embed-links', {
    headers: {
      'User-Agent': UA, 'Content-Type': 'application/json', Accept: '*/*',
      Referer: `https://verhdlink.cam/movie/${imdb}`,
      Origin: 'https://verhdlink.cam',
      ...(p.jar && { Cookie: p.jar }),
    },
    body: JSON.stringify({ type: 'movie', id: imdb, token: p.token }),
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  console.log(`  POST /api/embed-links → HTTP ${r.statusCode}`);
  let d = null;
  try { d = JSON.parse(r.body); } catch { console.log('  body:', String(r.body).slice(0, 200)); }
  if (!d) return null;
  console.log(`  ok=${d.ok} sources=${Array.isArray(d.sources) ? d.sources.length : 'n/a'}`);
  if (Array.isArray(d.sources)) {
    for (const s of d.sources.slice(0, 8)) {
      console.log(`    - ${String(s.name || '?').slice(0, 28)} ver=${s.version} url=${String(s.url).slice(0, 95)}`);
    }
    const hosts = {};
    for (const s of d.sources) { try { hosts[new URL(s.url).host] = (hosts[new URL(s.url).host] || 0) + 1; } catch {} }
    console.log('  hosts:', hosts);
    return d;
  }
  return d;
}

for (const imdb of ['tt1375666', 'tt0468569']) {
  await embedLinks(imdb);
  await new Promise((r) => setTimeout(r, 3000));
}
