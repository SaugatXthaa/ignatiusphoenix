// Task 622 — LANE 2 part 2: follow the new redirects, dump the search page
// shape, and measure api.anivideo.net server-side accessibility (header matrix).
"use strict";

const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const UA_LANE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const BASE = 'https://animesdigital.org';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOne(url, { ua = UA_DESKTOP, headers = {}, dev = 'desktop' } = {}) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({
      url,
      http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: [dev] },
      headers: {
        'User-Agent': ua,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        ...headers,
      },
      throwHttpErrors: false,
      timeout: { request: 15000 },
      followRedirect: false,
    });
    return { status: r.statusCode, location: r.headers.location || null, body: String(r.body || '') };
  } catch (e) {
    return { status: -1, location: null, body: '', err: e.code || e.message };
  }
}

async function followChain(url, opts) {
  const chain = [];
  let cur = url;
  for (let i = 0; i < 4; i++) {
    const r = await fetchOne(cur, opts);
    chain.push(`${r.status} ${cur.slice(0, 100)}${r.location ? ' → ' + r.location.slice(0, 100) : ''}`);
    if (r.status >= 300 && r.status < 400 && r.location) { cur = new URL(r.location, cur).href; await sleep(2500); continue; }
    return { chain, final: cur, status: r.status, body: r.body };
  }
  return { chain, final: cur, status: -2, body: '' };
}

async function main() {
  // 1. where does the root redirect to now?
  const root = await followChain(BASE + '/', {});
  console.log('ROOT chain:', root.chain);
  await sleep(3000);

  // 2. the direct-guess anime page shape
  const anime = await followChain(BASE + '/anime/a/sousou-no-frieren', {});
  console.log('\nANIME PAGE chain:', anime.chain);
  if (anime.status === 200) {
    console.log('  title:', (anime.body.match(/<title>([^<]{0,120})/)?.[1] || '').trim(), `[${anime.body.length}b]`);
    const eps = [...new Set([...anime.body.matchAll(/animesdigital\.org\/video\/([a-z]+)\/([0-9]+)/gi)].map((m) => `${m[1]}/${m[2]}`))];
    console.log('  video links on page:', eps.length, eps.slice(0, 12));
    console.log('  contains "/video/a/":', anime.body.includes('/video/a/'), '| len>=20000:', anime.body.length >= 20000);
    const catLinks = [...new Set([...anime.body.matchAll(/href=["']([^"']*(?:anime|desenho|dorama)\/[^"']+)["']/gi)].map((m) => m[1]))].slice(0, 10);
    console.log('  category-ish links:', catLinks);
  }
  await sleep(3000);

  // 3. search page shape — what hrefs does the CURRENT search page carry?
  const srch = await fetchOne(BASE + '/search/sousou-no-frieren', {});
  if (srch.status === 200) {
    const hrefs = [...new Set([...srch.body.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1]))]
      .filter((h) => !/wp-|\.css|\.js|\.png|\.ico|feeds|xmlrpc|comments|#/i.test(h)).slice(0, 25);
    console.log('\nSEARCH PAGE hrefs (non-asset):', hrefs);
    console.log('  page markers:', JSON.stringify({
      hasArticleBlocks: /<article/.test(srch.body),
      articleClasses: [...new Set([...srch.body.matchAll(/<article[^>]*class=["']([^"']+)/g)].map((m) => m[1]))].slice(0, 6),
      noResultsText: /Nada Encontrado|nenhum resultado|não encontrado|no results/i.test(srch.body),
    }));
  }
  await sleep(3000);

  // 4. /video/a/110794998 (no trailing slash) — where does it land?
  const v2 = await followChain(BASE + '/video/a/110794998', {});
  console.log('\nVIDEO 110794998 chain:', v2.chain);
  if (v2.status === 200) console.log('  title:', (v2.body.match(/<title>([^<]{0,120})/)?.[1] || '').trim());
  await sleep(3000);

  // 5. api.anivideo.net header matrix — the real player iframe
  //    (fresh token: re-fetch a video page for a CURRENT iframe src)
  const vp = await fetchOne(BASE + '/video/a/104543/', { headers: { Referer: BASE + '/' } });
  const iframe = vp.body.match(/<iframe[^>]+src=["'](https?:\/\/api\.anivideo\.net[^"']+)["']/i)?.[1];
  console.log('\nfresh anivideo iframe src:', iframe ? iframe.slice(0, 100) + `… (${iframe.length} chars)` : 'NOT FOUND');
  // token stability: fetch the video page again and compare
  await sleep(4000);
  const vp2 = await fetchOne(BASE + '/video/a/104543/', { headers: { Referer: BASE + '/' } });
  const iframe2 = vp2.body.match(/<iframe[^>]+src=["'](https?:\/\/api\.anivideo\.net[^"']+)["']/i)?.[1];
  console.log('iframe src stable across loads:', iframe === iframe2);

  if (iframe) {
    const combos = [
      ['plain (UA only)', {}],
      ['UA+referer site', { Referer: BASE + '/' }],
      ['UA+referer video page', { Referer: BASE + '/video/a/104543/' }],
      ['iframe context', { Referer: BASE + '/video/a/104543/', 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' }],
    ];
    for (const [label, hs] of combos) {
      const r = await fetchOne(iframe, { ua: UA_LANE, headers: hs });
      console.log(`anivideo ${label} → ${r.status}${r.location ? ' → ' + r.location.slice(0, 60) : ''} [${r.body.length}b] ${r.body.slice(0, 120).replace(/\s+/g, ' ')}`);
      await sleep(3000);
    }
    // mobile UA on anivideo
    const rm = await fetchOne(iframe, { ua: UA_MOBILE, headers: { Referer: BASE + '/' } });
    console.log(`anivideo mobile-UA → ${rm.status} [${rm.body.length}b] ${rm.body.slice(0, 100).replace(/\s+/g, ' ')}`);
  }

  console.log('\nDONE lane2 part2');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
