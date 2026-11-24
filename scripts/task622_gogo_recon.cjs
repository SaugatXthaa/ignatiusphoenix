// Task 622 — LANE 1 (gogoanime.by) root-cause probe.
// Reads the live site: does search exist? does /series/{slug} exist?
// what is the CURRENT episode URL shape? Evidence for every claim.
"use strict";

const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const BASE = 'https://gogoanime.by';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOne(url, ua, extraHeaders = {}) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({
      url,
      http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': ua || UA_DESKTOP, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', ...extraHeaders },
      throwHttpErrors: false,
      timeout: { request: 15000 },
      followRedirect: false,
    });
    return {
      status: r.statusCode,
      location: r.headers.location || null,
      body: String(r.body || ''),
      cookies: r.headers['set-cookie'] || [],
    };
  } catch (e) {
    return { status: -1, location: null, body: '', cookies: [], err: e.code || e.message };
  }
}

// manual follow up to 4 hops; returns chain info
async function follow(url, ua) {
  const chain = [];
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const r = await fetchOne(current, ua);
    chain.push({ url: current, status: r.status, location: r.location, err: r.err || null, size: r.body.length });
    if (r.status >= 300 && r.status < 400 && r.location) {
      current = new URL(r.location, current).href;
      continue;
    }
    return { chain, final: current, status: r.status, body: r.body };
  }
  return { chain, final: current, status: -2, body: '' };
}

function summarize(name, res) {
  console.log(`\n=== ${name} ===`);
  for (const c of res.chain) console.log(`  ${c.status} ${c.url.slice(0, 110)}${c.location ? ' -> Location: ' + String(c.location).slice(0, 90) : ''}${c.err ? ' ERR=' + c.err : ''}${!c.location && c.status === 200 ? ` [${c.size} bytes]` : ''}`);
  return res;
}

async function main() {
  // ── 1. homepage: what link shapes does the CURRENT site emit? ──
  const home = summarize('GET / (homepage)', await follow(BASE + '/'));
  if (home.status === 200) {
    const title = home.body.match(/<title>([^<]{0,120})/)?.[1] || '';
    console.log('  <title>:', title.trim());
    const linkKinds = {};
    for (const m of home.body.matchAll(/(?:href|data-src)=["']([^"']+)["']/g)) {
      const u = m[1];
      let kind = 'other';
      if (/gogoanime\.by\/series\//.test(u)) kind = 'series/';
      else if (/gogoanime\.by\/category\//.test(u)) kind = 'category/';
      else if (/-episode-\d+-english-(subbed|dubbed)\//.test(u)) kind = 'episode(old-shape)';
      else if (/\/search\//.test(u)) kind = 'search/';
      else if (/\/search\.html/.test(u)) kind = 'search.html';
      else if (/\/anime\//.test(u)) kind = 'anime/';
      else if (/\/episode\//.test(u)) kind = 'episode/';
      linkKinds[kind] = (linkKinds[kind] || 0) + 1;
    }
    console.log('  link-shape census:', JSON.stringify(linkKinds));
    // sample series links
    const seriesSamples = [...new Set([...home.body.matchAll(/gogoanime\.by\/(?:series|category|anime)\/([a-z0-9-]+)\//g)].map((m) => m[0]))].slice(0, 8);
    console.log('  sample series links:', seriesSamples);
    const epSamples = [...new Set([...home.body.matchAll(/href=["']([^"']*episode[^"']*)["']/gi)].map((m) => m[1]))].slice(0, 8);
    console.log('  sample episode links:', epSamples);
    const frierenMentions = [...home.body.matchAll(/href=["']([^"']*frieren[^"']*)["']/gi)].map((m) => m[1]).slice(0, 5);
    console.log('  frieren links on homepage:', frierenMentions);
  }

  await sleep(3500);

  // ── 2. search page — the lane uses /?s={q} and expects <article class="bs"> ──
  const srch = summarize('GET /?s=frieren (lane search URL)', await follow(BASE + '/?s=frieren'));
  let searchHtml = '';
  if (srch.status === 200) {
    searchHtml = srch.body;
    const bsCount = (srch.body.match(/<article class="bs"/g) || []).length;
    console.log('  <article class="bs"> count:', bsCount);
    const arts = [...srch.body.matchAll(/<article class="bs"[\s\S]{0,1200}?<\/article>/g)].slice(0, 4).map((m) => {
      const slug = m[0].match(/gogoanime\.by\/(?:series|category|anime)\/([a-z0-9-]+)\//)?.[1];
      const t = m[0].match(/title="([^"]+)"/)?.[1];
      return { slug, t };
    });
    console.log('  article slugs+titles:', arts);
    const frierenLinks = [...new Set([...srch.body.matchAll(/href=["']([^"']*frieren[^"']*)["']/gi)].map((m) => m[1]))].slice(0, 10);
    console.log('  frieren hrefs on search page:', frierenLinks);
  }

  await sleep(3500);

  const srch2 = summarize('GET /search.html?keyword=frieren (classic gogo search)', await follow(BASE + '/search.html?keyword=frieren'));
  await sleep(3500);
  const srch3 = summarize('GET /search/frieren (guess)', await follow(BASE + '/search/frieren'));

  await sleep(3500);

  // ── 3. candidate slugs the lane probes — where do they land now? ──
  for (const slug of ['sousou-no-frieren', 'sousou-no-frieren-online', 'sousou-no-frieren-eng', 'frieren-beyond-journey-s-end-eng']) {
    summarize(`GET /series/${slug}/`, await follow(`${BASE}/series/${slug}/`));
    await sleep(3500);
  }

  await sleep(3500);
  summarize('GET /category/sousou-no-frieren/', await follow(`${BASE}/category/sousou-no-frieren/`));

  await sleep(3500);

  // ── 4. episode page shape (old and new prefixes) ──
  summarize('GET /sousou-no-frieren-episode-1-english-subbed/', await follow(`${BASE}/sousou-no-frieren-episode-1-english-subbed/`));
  await sleep(3500);
  summarize('GET /sousou-no-frieren-online-episode-1-english-subbed/', await follow(`${BASE}/sousou-no-frieren-online-episode-1-english-subbed/`));

  // ── 5. UA comparison on the search page (mobile UA) ──
  await sleep(3500);
  const mSrch = summarize('GET /?s=frieren (MOBILE UA)', await follow(BASE + '/?s=frieren', UA_MOBILE));
  if (mSrch.status === 200 && !searchHtml) searchHtml = mSrch.body;
  else if (mSrch.status === 200) {
    console.log('  mobile UA <article class="bs"> count:', (mSrch.body.match(/<article class="bs"/g) || []).length);
  }

  console.log('\nDONE lane1 recon');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
