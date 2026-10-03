// Task 164 #4: hunt an ungated content-data path
// (a) how2download page flow, (b) JS assets fetch() endpoint scan,
// (c) crt.sh subdomain sweep + content probe, (d) Wayback CDX coverage
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const CANON = 'https://3n5sqd.movielinkbd.pw';
const g = async (url, opts = {}) => {
  try {
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*;q=0.8', ...(opts.headers || {}) },
      timeout: { request: opts.timeout || 12000 }, throwHttpErrors: false,
      followRedirect: opts.followRedirect ?? true,
    });
    return { status: r.statusCode, body: r.body, headers: r.headers };
  } catch (e) {
    return { status: 0, body: '', error: String(e?.message || e).slice(0, 90) };
  }
};
const chal = (b) => !b || /Just a moment|challenge-platform|turnstile/i.test(b);

// (a) how2download — describes the real user flow, may reveal alternate paths
const h2d = await g(`${CANON}/how2download/`);
const h2dB = h2d.body || '';
console.log(`how2download: ${h2d.status} len=${h2dB.length} challenge=${chal(h2dB)}`);
const linkSet = [...new Set((h2dB.match(/(?:href|action|src)="(https?:\/\/[^"]+|\/[^"]+)"/g) || []).map(x => x.slice(x.indexOf('"') + 1, -1)))];
console.log(`how2download links (${linkSet.length}):`);
linkSet.filter(l => !/\.(css|png|jpg|svg|ico|woff)/.test(l)).slice(0, 25).forEach(l => console.log('  ', l.slice(0, 110)));

// (b) JS assets referenced by listing pages → scan for fetch/XHR endpoints
const home = await g(`${CANON}/`);
const jsSrcs = [...new Set((home.body.match(/src="[^"]*\.js[^"]*"/g) || []).map(x => x.slice(5, -1)))];
console.log(`\nhome JS assets (${jsSrcs.length}):`);
for (const js of jsSrcs.slice(0, 10)) {
  const u = js.startsWith('http') ? js : `${CANON}${js}`;
  const r = await g(u);
  const b = r.body || '';
  const endpoints = [...new Set((b.match(/(?:fetch\(|axios\.|\.get\(|\.post\(|open\(['"](?:GET|POST))\s*\(?\s*['"`]([^'"`]{4,90})/gi) || [])
    .map(m => (m.match(/['"`]([^'"`]{4,90})$/) || [])[1]).filter(Boolean))];
  const interesting = endpoints.filter(e => /api|json|player|source|stream|suggest|episode|mKs/i.test(e));
  console.log(`  ${js.slice(0, 60)} → ${r.status} len=${b.length} endpoints=${interesting.length ? interesting.slice(0, 6).join(' | ') : '0'}`);
}

// (c) crt.sh subdomains → probe content path on each
try {
  const cr = await g('https://crt.sh/?q=%25.movielinkbd.pw&output=json', { timeout: 25000 });
  const names = [...new Set((JSON.parse(cr.body) || []).flatMap(e => String(e.name_value || '').split('\n')))
    ].filter(n => /movielinkbd\.pw$/.test(n)).sort();
  console.log(`\ncrt.sh movielinkbd.pw subdomains (${names.length}): ${names.join(', ')}`);
  for (const n of names) {
    const host = `https://${n}`;
    const r = await g(`${host}/movie/mKs_zzsv2eqm4vcc5dd7swnjr5wm4i`, { followRedirect: false });
    const tag = r.status === 403 && chal(r.body) ? ' [GATED]' : (r.body.includes('mlbdInlinePlayerData') ? ' [DATA!!]' : '');
    console.log(`  ${n}: content=${r.status}${tag} len=${(r.body || '').length}${r.headers?.location ? ' → ' + String(r.headers.location).slice(0, 60) : ''}`);
  }
} catch (e) { console.log('crt.sh failed:', String(e).slice(0, 80)); }

// (d) Wayback CDX — archived content pages? (tokens live ~8 days → recent snapshot = live URLs)
for (const dom of ['movielinkbd.pw', 'movielinkbd.one', 'movielinkbd.li']) {
  try {
    const u = `https://web.archive.org/cdx/search/cdx?url=${dom}/movie/*&output=json&limit=12&from=2025`;
    const r = await g(u, { timeout: 25000 });
    const rows = JSON.parse(r.body || '[]');
    console.log(`\nCDX ${dom}/movie/*: ${rows.length - 1 > 0 ? rows.slice(1).length : 0} rows`);
    rows.slice(1, 8).forEach(row => console.log('  ', row[1], row[2].slice(0, 70), row[4]));
  } catch (e) { console.log(`CDX ${dom}: ${String(e).slice(0, 60)}`); }
}
