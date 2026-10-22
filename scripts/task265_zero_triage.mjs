// Task 265 — zero-triage: upstream-alive checks from the sandbox + one more
// prod round for the 6 unclassified zero sources (acermovies, pantyflix,
// hindmovie, persianstremio, castle, nxsha). A root 200 = host alive; the
// prod re-probe separates weather from death.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const TARGETS = [
  ['acermovies', 'movie', 'tt1375666', ['https://api2.acermovies.fun']],
  ['pantyflix', 'movie', 'tt1375666', ['https://pantyflix.org']],
  ['hindmovie', 'movie', 'tt1375666', ['https://hindmovie.dev']],
  ['persianstremio', 'movie', 'tt1375666', ['https://persianstremio.vercel.app']],
  ['castle', 'movie', 'tt1375666', ['https://api.hlowb.com']],
  ['nxsha', 'movie', 'tt1375666', ['https://nxsha.space']],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function siteAlive(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' }, redirect: 'follow' });
    const body = await r.text().catch(() => '');
    const cf = /_cf_chl_opt|challenges\.cloudflare|Just a moment/i.test(body);
    return { status: r.status, cf, bytes: body.length };
  } catch (e) {
    return { status: 0, cf: false, err: (e?.message || String(e)).slice(0, 60) };
  }
}

async function prodProbe(src, type, id) {
  try {
    const r = await fetch(`${PROD}/debug/source/${src}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(42000) });
    const j = await r.json();
    return { count: j.count, ms: j.durationMs, tail: (j.logs || []).slice(-2) };
  } catch (e) { return { count: -1, err: (e?.message || '').slice(0, 60) }; }
}

for (const [src, type, id, sites] of TARGETS) {
  const site = await siteAlive(sites[0]);
  await sleep(800);
  const p = await prodProbe(src, type, id);
  console.log(`${src.padEnd(16)} site=${site.status}${site.cf ? '(CF-challenge)' : ''}${site.err ? ' ERR:' + site.err : ''} | prod=${p.count} (${p.ms}ms) ${(p.tail || []).join(' | ')}`.slice(0, 220));
  await sleep(700);
}
