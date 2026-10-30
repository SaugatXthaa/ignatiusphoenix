// Task 150 PROD VERIFY — deployed-instance acceptance battery.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('  PASS', msg); } else { fail++; console.log('  FAIL', msg); } };

const jget = async (u, t = 60000) => {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + u, { signal: AbortSignal.timeout(t) });
      const text = await r.text();
      if (!text.trimStart().startsWith('<')) return JSON.parse(text);
      console.log(`  (attempt ${i + 1}: HTML error page — instance cold-spin, retrying)`);
    } catch (e) {
      console.log(`  (attempt ${i + 1}: ${String(e.message).slice(0, 50)} — retrying)`);
    }
    await new Promise(r2 => setTimeout(r2, 8000));
  }
  return {};
};

console.log('[1] configure busters present (version-agnostic semver floor, r21 migration pattern)');
{
  const r = await fetch(BASE + '/configure', { signal: AbortSignal.timeout(30000) });
  const html = await r.text();
  const js = html.match(/configure\.js\?v=(\d+)/);
  const css = html.match(/configure\.css\?v=(\d+)/);
  ok(r.status === 200 && js && parseInt(js[1], 10) >= 190, `html serves js buster v=${js ? js[1] : '?'} (${r.status})`);
  ok(css && parseInt(css[1], 10) >= 190, `html serves css buster v=${css ? css[1] : '?'}`);
}

console.log('[2] merged round tt0120804 — /dl hub cards, no raw workers.dev 4khdhub cards');
{
  const d = await jget('/stream/movie/tt0120804.json');
  const st = d.streams || [];
  const dl = st.filter(s => { try { return new URL(s.url).pathname.startsWith('/dl/'); } catch { return false; } });
  const raw = st.filter(s => /workers\.dev/.test(s.url || '') && /4KHDHub/i.test(s.name || ''));
  ok(st.length > 20, `total cards ${st.length}`);
  ok(dl.length >= 3, `/dl cards shipped: ${dl.length}`);
  ok(raw.length === 0, `raw workers.dev 4khdhub cards: ${raw.length} (expect 0)`);
}

console.log('[3] prod /dl hub follow → fresh token → 206 matroska');
{
  const d = await jget('/stream/movie/tt0120804.json');
  const st = d.streams || [];
  const dlCard = st.find(s => { try { return new URL(s.url).pathname.startsWith('/dl/'); } catch { return false; } });
  if (!dlCard) { fail++; console.log('  FAIL no /dl card in prod round'); }
  else {
    const t0 = Date.now();
    const r = await fetch(dlCard.url, { redirect: 'manual', signal: AbortSignal.timeout(40000) });
    const loc = r.headers.get('location');
    ok(r.status === 302 && !!loc, `302 in ${Date.now() - t0}ms → ${loc ? loc.slice(0, 70) : 'none'}`);
    if (loc) {
      const r2 = await fetch(loc, { headers: { 'User-Agent': CHROME, Range: 'bytes=0-15' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
      const buf = Buffer.from(await (await r2.body.getReader().read()).value || []);
      const ebml = buf[0] === 0x1a && buf[1] === 0x45;
      ok((r2.status === 206 || r2.status === 200) && ebml, `final ${r2.status} EBML magic ${JSON.stringify(buf.toString('latin1').slice(0, 4))}`);
    }
  }
}

console.log('[4] stellar isolated probe → /dl cards → follow → 200 #EXTM3U (player headers)');
{
  const d = await jget('/debug/source/stellar?type=movie&id=tt35538033&full=1', 70000);
  const dlCards = (d.results || []).filter(s => { try { return new URL(s.url).pathname.startsWith('/dl/'); } catch { return false; } });
  ok((d.count || 0) > 0 && dlCards.length > 0, `stellar ${d.count} cards, ${dlCards.length} /dl-wrapped`);
  if (dlCards.length) {
    const u = new URL(dlCards[0].url);
    const t0 = Date.now();
    const r = await fetch(BASE + '/dl/' + u.pathname.slice(4), { redirect: 'manual', signal: AbortSignal.timeout(60000) });
    const loc = r.headers.get('location');
    ok(r.status === 302 && !!loc, `/dl 302 in ${Date.now() - t0}ms → ${loc ? loc.slice(0, 60) : 'none'}`);
    if (loc) {
      const r2 = await fetch(loc, { headers: { 'User-Agent': 'Lavf/60.16.100', Referer: 'https://stellar.gdn/', Origin: 'https://stellar.gdn', Range: 'bytes=0-1' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
      let magic = '';
      try { if (r2.body) { const rd = r2.body.getReader(); const { value, done } = await rd.read(); if (!done && value) magic = Buffer.from(value.slice(0, 7)).toString('latin1'); await rd.cancel(); } } catch { }
      ok(r2.status === 200 && magic.startsWith('#EXTM3U'), `final ${r2.status} ${JSON.stringify(magic)}`);
    }
  }
}

console.log('[5] videasy isolated probe → /dl cards → follow → 200 #EXTM3U');
{
  const d = await jget('/debug/source/videasy?type=movie&id=tt0120804&full=1', 70000);
  const dlCards = (d.results || []).filter(s => { try { return new URL(s.url).pathname.startsWith('/dl/'); } catch { return false; } });
  ok((d.count || 0) > 0 && dlCards.length > 0, `videasy ${d.count} cards, ${dlCards.length} /dl-wrapped`);
  if (dlCards.length) {
    const u = new URL(dlCards[0].url);
    const t0 = Date.now();
    const r = await fetch(BASE + '/dl/' + u.pathname.slice(4), { redirect: 'manual', signal: AbortSignal.timeout(50000) });
    const loc = r.headers.get('location');
    ok(r.status === 302 && !!loc, `/dl 302 in ${Date.now() - t0}ms`);
    if (loc) {
      const r2 = await fetch(loc, { headers: { 'User-Agent': 'Lavf/60.16.100' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      let magic = '';
      try { if (r2.body) { const rd = r2.body.getReader(); const { value, done } = await rd.read(); if (!done && value) magic = Buffer.from(value.slice(0, 7)).toString('latin1'); await rd.cancel(); } } catch { }
      ok(r2.status === 200 && magic.startsWith('#EXTM3U'), `final ${r2.status} ${JSON.stringify(magic)}`);
    }
  }
}

console.log('[6] /dl security guards on prod');
{
  const r1 = await fetch(BASE + '/dl/' + Buffer.from(JSON.stringify({ r: 'hub', u: 'https://evil.example.com/drive/abc' })).toString('base64url'), { signal: AbortSignal.timeout(20000) });
  ok(r1.status === 502, `non-hubcloud payload refused (${r1.status})`);
  const r2 = await fetch(BASE + '/dl/!!!bad!!!', { signal: AbortSignal.timeout(20000) });
  ok(r2.status === 400, `garbage payload rejected (${r2.status})`);
}

console.log('[7] regression spot: sources.json + other sources deliver');
{
  const d = await jget('/sources.json');
  const n = Array.isArray(d) ? d.length : Object.keys(d).length;
  ok(n >= 75, `sources registered: ${n}`);
  const d2 = await jget('/debug/source/hdhub4uv2?type=movie&id=tmdb:27205', 70000);
  ok((d2.count || 0) >= 1, `hdhub4uv2 delivers: ${d2.count}`);
}

console.log(`\nPROD VERIFY: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
