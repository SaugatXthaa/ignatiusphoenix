// Task 622 — LANE 2 probe: rogmovies (.autos → .cyou move; empty-resolve lane).
// Research-only. Sequential, polite. Evidence per claim.
//  A. DNS: site bases + the hardcoded file-host bases the code knows
//  B. Root redirect capture (.autos no-follow)
//  C. ts-search.php?q= on .cyou (the code's Typesense contract)
//  D. Post page → href host census (nexdrive/fastdl/megaup/vegadrive/gofile?)
//  E. nexdrive page → mirror buttons (what the resolver expects)
import { createRequire } from 'module';
import dns from 'node:dns/promises';
const require_ = createRequire(import.meta.url);

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const gs = (await import('got-scraping')).gotScraping;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function dnsCheck(host) {
  try { const a = await dns.lookup(host, { all: true }); return `OK ${a.map(x => x.address).slice(0, 2).join(',')}`; }
  catch (e) { return `FAIL ${e.code || e.message}`; }
}
logH('A. DNS census');
async function logH(t) { console.log(`\n══ ${t} ══`); }
await logH('A. DNS census');
for (const h of ['rogmovies.autos', 'rogmovies.cyou', 'rogmovies.one', 'fastdl.beer', 'megaup.net', 'nexdrive.beer', 'nexdrive.fit', 'one.vegadrive.app', 'one.vegadrive.me', 'vcloud.beer', 'filebee.xyz', 'gofile.io', 'pixeldrain.com']) {
  console.log(`  ${h.padEnd(24)} ${await dnsCheck(h)}`);
  await sleep(120);
}

async function grab(url, { ua = DESKTOP, referer = '', noFollow = false, timeoutMs = 15000 } = {}) {
  try {
    const res = await gs(url, {
      headers: {
        'user-agent': ua,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
        ...(referer ? { referer } : {}),
      },
      timeout: { request: timeoutMs },
      throwHttpErrors: false,
      followRedirect: !noFollow,
      http2: false,
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '', loc: res.headers['location'] || '', finalUrl: res.url || '' };
  } catch (e) {
    return { status: 0, error: String(e?.code || e?.message || e).slice(0, 120) };
  }
}

await logH('B. root redirect capture (.autos, no-follow)');
for (const [tag, ua] of [['desktop', DESKTOP], ['mobile', MOBILE]]) {
  const r = await grab('https://rogmovies.autos/', { ua, noFollow: true });
  console.log(`  rogmovies.autos/ [${tag}] → ${r.status}${r.loc ? ' Location=' + r.loc : ''}${r.error ? ' ERR:' + r.error : ''}`);
  await sleep(1200);
}

await logH('C. ts-search.php?q= contract on .cyou');
const results = [];
for (const base of ['https://rogmovies.cyou', 'https://rogmovies.autos']) {
  for (const q of ['GodFather', 'Oppenheimer']) {
    const r = await grab(`${base}/ts-search.php?q=${encodeURIComponent(q)}`, { ua: DESKTOP });
    let n = '?';
    try { const j = JSON.parse(r.body); n = Array.isArray(j.hits) ? j.hits.length : String(j).slice(0, 60); if (Array.isArray(j.hits)) for (const h of j.hits.slice(0, 3)) console.log(`    hit: ${h.document?.post_title?.slice(0, 60)} | ${h.document?.permalink}`); }
    catch { n = 'non-JSON'; }
    console.log(`  ${base}/ts-search.php?q=${q} → ${r.status} hits=${n}${r.error ? ' ERR:' + r.error : ''}`);
    if (base.includes('cyou') && Array.isArray(JSON.parse(r.body || '[]')?.hits)) {
      for (const h of JSON.parse(r.body).hits.slice(0, 5)) results.push(h.document);
    }
    await sleep(1500);
  }
}

await logH('D. post page href host census on .cyou');
const doc = results.find(d => /oppenheimer/i.test(d.post_title || '')) || results[0];
if (doc && doc.permalink) {
  const postUrl = 'https://rogmovies.cyou' + doc.permalink;
  const r = await grab(postUrl, { ua: DESKTOP, referer: 'https://rogmovies.cyou/' });
  console.log(`  GET ${postUrl} → ${r.status} (${r.body.length}b)${r.error ? ' ERR:' + r.error : ''}`);
  if (r.status === 200 && r.body) {
    const hrefs = [...r.body.matchAll(/href="(https?:\/\/[^"']+)"/g)].map(m => m[1]);
    const hist = {};
    for (const h of hrefs) { try { const u = new URL(h); hist[u.hostname] = (hist[u.hostname] || 0) + 1; } catch {} }
    console.log('  host histogram:');
    for (const [h, c] of Object.entries(hist).sort((a, b) => b[1] - a[1])) console.log(`    ${h.padEnd(34)} x${c}`);
    // quality rows + their following links (the parser's shape)
    const rows = [...r.body.matchAll(/<h([35])[^>]*>([\s\S]{0,240}?)<\/h\1>/g)]
      .map(m => ({ lvl: m[1], t: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }))
      .filter(x => /480p|720p|1080p|2160p|4[kK]/i.test(x.t));
    console.log(`  quality rows: ${rows.length}`);
    rows.slice(0, 6).forEach(x => console.log(`    h${x.lvl}: ${x.t.slice(0, 110)}`));
    const nex = [...new Set(hrefs.filter(h => /nexdrive/i.test(h)))].slice(0, 5);
    console.log(`  nexdrive links: ${nex.length ? '' : '(none)'}`);
    nex.forEach(h => console.log(`    ${h}`));
    const other = [...new Set(hrefs.filter(h => /fastdl|megaup|vegadrive|gofile|pixeldrain|vcloud|filebee/i.test(h)))].slice(0, 8);
    other.forEach(h => console.log(`    other-filehost: ${h}`));
    await sleep(1500);
    // E. nexdrive page shape
    if (nex.length) {
      await logH('E. nexdrive page → mirror buttons');
      const nd = await grab(nex[0], { ua: DESKTOP, referer: 'https://rogmovies.cyou/' });
      console.log(`  GET ${nex[0]} → ${nd.status} (${nd.body.length}b)${nd.error ? ' ERR:' + nd.error : ''}`);
      if (nd.status === 200 && nd.body) {
        const nh = [...new Set([...nd.body.matchAll(/href="(https?:\/\/[^"']+)"/g)].map(m => m[1]))];
        const interesting = nh.filter(h => /vegadrive|megaup|fastdl|gofile|pixeldrain|vcloud|filebee|1fichier|viking/i.test(h));
        console.log(`  mirror-ish links: ${interesting.length}`);
        interesting.slice(0, 10).forEach(h => console.log(`    ${h.slice(0, 120)}`));
        const btns = [...nd.body.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([^<]{0,40})</g)].slice(0, 20)
          .filter(m => /drive|cloud|press|fichier|viking|up/i.test(m[2]))
          .forEach(m => console.log(`    button: "${m[2].trim()}" → ${m[1].slice(0, 100)}`));
      }
    }
  }
} else console.log('  no usable post permalink from search — skipping D/E');
console.log('\nLANE2 PROBE DONE');
