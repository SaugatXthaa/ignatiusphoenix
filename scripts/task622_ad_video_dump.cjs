// Task 622 — LANE 2 (animesdigital.org) root-cause probe.
// Dumps the video pages the lane fails on: iframes, player scripts, gates,
// API endpoints. Both UAs. Polite: sequential, sleeps between calls.
"use strict";

const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const BASE = 'https://animesdigital.org';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOne(url, ua, extraHeaders = {}) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({
      url,
      http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: {
        'User-Agent': ua,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        ...extraHeaders,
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

function analyzeVideoPage(label, html) {
  console.log(`\n===== ${label} (${html.length} bytes) =====`);
  console.log('<title>:', (html.match(/<title>([^<]{0,140})/)?.[1] || '').trim());

  const iframes = [...html.matchAll(/<iframe[^>]+src=["']([^"']+)["'][^>]*>/gi)].map((m) => m[1]);
  console.log('IFRAMES (' + iframes.length + '):');
  for (const f of iframes) console.log('  ', f.slice(0, 160));

  const markers = {
    adProtectedCover: /ad-protected-cover/.test(html),
    videohlsPhp: /videohls\.php/.test(html),
    anivideo: /anivideo\.net/.test(html),
    cdnS01: /cdn-s01/.test(html),
    m3u8Urls: [...new Set(html.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*/gi) || [])].slice(0, 5),
    mp4Urls: [...new Set(html.match(/https?:\/\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/gi) || [])].slice(0, 5),
    jwplayer: /jwplayer|jw-\d/.test(html),
    player1Div: /player1|player2/.test(html),
    cloudflare: /just-a-moment|cf-browser-verification|challenge-platform/.test(html),
  };
  console.log('MARKERS:', JSON.stringify({ ...markers, m3u8: markers.m3u8Urls.length, mp4: markers.mp4Urls.length }, null, 1));

  // dump inline scripts that look player-related
  const scripts = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]{1,8000}?)<\/script>/gi)].map((m) => m[1]);
  const interesting = scripts.filter((s) => /player|video|iframe|m3u8|anivideo|src=|token|decrypt|atob/i.test(s));
  console.log(`inline scripts: ${scripts.length} total, ${interesting.length} player-related`);
  for (const [i, s] of interesting.slice(0, 6).entries()) {
    console.log(`--- script#${i} (${s.length}b) ---`);
    console.log(s.replace(/\s+/g, ' ').slice(0, 700));
  }

  // divs around the player
  const playerArea = html.match(/<div[^>]*(?:player|video)[^>]*>[\s\S]{0,500}/i);
  if (playerArea) {
    console.log('--- player-area snippet ---');
    console.log(playerArea[0].replace(/\s+/g, ' ').slice(0, 500));
  }
  // external script srcs (player libs)
  const extScripts = [...new Set([...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]))].slice(0, 15);
  console.log('EXTERNAL SCRIPTS:', extScripts);
}

async function main() {
  // 1. root + search sanity
  const home = await fetchOne(BASE + '/', UA_DESKTOP);
  console.log(`GET / → ${home.status} [${home.body.length}b]`);
  await sleep(3000);
  const srch = await fetchOne(BASE + '/search/sousou-no-frieren', UA_DESKTOP);
  console.log(`GET /search/sousou-no-frieren → ${srch.status} [${srch.body.length}b]`);
  const slugs = [...new Set([...srch.body.matchAll(/animesdigital\.org\/(?:anime|desenho|dorama|tokusatsu)\/[a-z]+\/([a-z0-9-]+)/g)].map((m) => m[1]))].slice(0, 8);
  console.log('search result slugs:', slugs);
  const videoLinks = [...new Set([...srch.body.matchAll(/animesdigital\.org\/video\/[a-z]+\/([0-9]+)/g)].map((m) => m[1]))].slice(0, 8);
  console.log('search-page video ids:', videoLinks);
  await sleep(3000);

  // 2. the anime page (episode list source) — direct guess shape the lane uses
  const page = await fetchOne(BASE + '/anime/a/sousou-no-frieren', UA_DESKTOP);
  console.log(`GET /anime/a/sousou-no-frieren → ${page.status} [${page.body.length}b]`);
  if (page.status === 200) {
    const eps = [...page.body.matchAll(/animesdigital\.org\/video\/([a-z]+)\/([0-9]+)[^"']*/gi)].slice(0, 30).map((m) => `${m[1]}/${m[2]}`);
    console.log('episode ids on page (first 30):', eps);
    const epIds = [...new Set(eps.map((e) => e.split('/')[1]))];
    console.log('unique video ids:', epIds.length, 'sample:', epIds.slice(0, 10));
    console.log('page title:', (page.body.match(/<title>([^<]{0,140})/)?.[1] || '').trim());
  }
  await sleep(3000);

  // 3. THE video pages the lane fails on
  for (const id of ['104543', '110794998']) {
    for (const [tag, ua] of [['desktop-155', UA_DESKTOP], ['mobile', UA_MOBILE]]) {
      const r = await fetchOne(`${BASE}/video/a/${id}/`, ua, { Referer: BASE + '/anime/a/sousou-no-frieren' });
      console.log(`\nGET /video/a/${id}/ (${tag}) → ${r.status}${r.location ? ' → ' + r.location.slice(0, 80) : ''} [${r.body.length}b]`);
      if (r.status === 200 && r.body.length > 500) analyzeVideoPage(`/video/a/${id}/ ${tag}`, r.body);
      await sleep(3000);
    }
  }

  console.log('\nDONE lane2 dump');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
