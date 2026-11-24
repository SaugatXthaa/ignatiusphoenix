// Task 622 — LANE 1 deep: replicate the lane's exact fetch + dump the series
// page structure (episode rows, prefix votes, AJAX markers, category links)
// and probe episode URL shapes for S1 and S2.
"use strict";

const UA_LANE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const BASE = 'https://gogoanime.by';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function got(url, { ua = UA_LANE, referer = null, jarCookies = null, dev = 'desktop' } = {}) {
  const { gotScraping } = await import('got-scraping');
  const hs = { 'User-Agent': ua, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };
  if (referer) hs.Referer = referer;
  if (jarCookies) hs.Cookie = jarCookies;
  try {
    const r = await gotScraping({
      url, http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: [dev] },
      headers: hs, throwHttpErrors: false,
      timeout: { request: 15000 }, followRedirect: false,
    });
    const setc = r.headers['set-cookie'];
    const cookies = Array.isArray(setc) ? setc.map((c) => String(c).split(';')[0]) : (setc ? [String(setc).split(';')[0]] : []);
    return { status: r.statusCode, location: r.headers.location || null, body: r.statusCode === 200 ? String(r.body || '') : '', cookies };
  } catch (e) {
    return { status: -1, location: null, body: '', cookies: [], err: e.code || e.message };
  }
}

// exact lane fetchTextFollow semantics
async function fetchTextFollow(url, ua) {
  const first = await got(url, { ua, referer: BASE + '/' });
  if (first.status === 200) return { body: first.body, finalUrl: url };
  if (first.status >= 300 && first.status < 400 && first.location) {
    const second = await got(new URL(first.location, url).href, { ua, referer: BASE + '/' });
    console.log(`    [follow] ${first.status} → ${String(first.location).slice(0, 90)} → ${second.status}`);
    if (second.status === 200) return { body: second.body, finalUrl: new URL(first.location, url).href };
  }
  return null;
}

function prefixVotes(html) {
  const votes = new Map();
  for (const m of html.matchAll(/(?:series|category)\/([a-z0-9-]+)\/|\/([a-z0-9-]+)-episode-\d+-english-(?:subbed|dubbed)\//g)) {
    const epPrefix = m[2];
    if (!epPrefix) continue;
    votes.set(epPrefix, (votes.get(epPrefix) || 0) + 1);
  }
  return [...votes.entries()].sort((a, b) => b[1] - a[1]);
}

function analyzeSeriesPage(label, body) {
  console.log(`\n  --- ${label}: page analysis (${body.length} bytes) ---`);
  console.log('  <title>:', (body.match(/<title>([^<]{0,140})/)?.[1] || '').trim());
  const votes = prefixVotes(body);
  console.log('  prefixVotes (all):', votes.slice(0, 10));
  const catLinks = [...new Set([...body.matchAll(/\/category\/([a-z0-9-]+)\//g)].map((m) => m[1]))].slice(0, 10);
  console.log('  /category/ links:', catLinks);
  const ajaxMarkers = {
    adminAjax: /admin-ajax\.php/.test(body),
    episodeTemplate: /{{\s*episode_number/.test(body) || /\{\{episode_number\}\}/.test(body),
    dataIdRows: (body.match(/data-id="/g) || []).length,
    playerTypeLink: (body.match(/player-type-link/g) || []).length,
    epsSelect: /class="[^"]*eps-select|id="episode-page/.test(body),
  };
  console.log('  AJAX/theme markers:', JSON.stringify(ajaxMarkers));
  const ownEps = [...new Set([...body.matchAll(/href=["']([^"']*-episode-\d+-english-(?:subbed|dubbed)\/)["']/g)].map((m) => m[1]))].slice(0, 12);
  console.log('  episode hrefs (first 12):', ownEps);
}

async function main() {
  // 0. lane-UA replication on the candidate slugs the sweep reported
  for (const slug of ['frieren-beyond-journey-s-end-eng', 'sousou-no-frieren-online', 'sousou-no-frieren-eng']) {
    const r1 = await got(`${BASE}/series/${slug}/`, { ua: UA_LANE, referer: BASE + '/' });
    console.log(`LANE-UA /series/${slug}/ → ${r1.status}${r1.location ? ' → ' + r1.location.slice(0, 90) : ''}${r1.err ? ' ERR ' + r1.err : ''}`);
    await sleep(3200);
  }

  // 1. UA matrix on the key S1 series slug
  for (const [tag, ua, dev] of [['lane-126', UA_LANE, 'desktop'], ['desktop-155', UA_DESKTOP, 'desktop'], ['mobile', UA_MOBILE, 'mobile']]) {
    const r = await got(`${BASE}/series/sousou-no-frieren-online/`, { ua, dev, referer: BASE + '/' });
    console.log(`UA=${tag} /series/sousou-no-frieren-online/ → ${r.status} ${r.body ? r.body.length + 'b' : ''}${r.location ? ' → ' + r.location.slice(0, 80) : ''}`);
    await sleep(3200);
  }

  // 2. dump the S1 series page (lane UA, fetchTextFollow semantics)
  const s1 = await fetchTextFollow(`${BASE}/series/sousou-no-frieren-online/`, UA_LANE);
  if (s1) analyzeSeriesPage('S1 series /series/sousou-no-frieren-online/', s1.body);
  await sleep(3500);

  // 3. category page
  const cat = await fetchTextFollow(`${BASE}/category/sousou-no-frieren/`, UA_LANE);
  if (cat) analyzeSeriesPage('category /category/sousou-no-frieren/', cat.body);
  await sleep(3500);

  // 4. S2 series page (task-607 working baseline)
  const s2 = await fetchTextFollow(`${BASE}/series/sousou-no-frieren-2nd-season-eng/`, UA_LANE);
  if (s2) analyzeSeriesPage('S2 series /series/sousou-no-frieren-2nd-season-eng/', s2.body);
  await sleep(3500);

  // 5. episode URL probes: which prefix+episode pages exist?
  const epTargets = [
    ['sousou-no-frieren', 1], ['sousou-no-frieren', 28],
    ['sousou-no-frieren-online', 1], ['sousou-no-frieren-online', 28],
    ['sousou-no-frieren-2nd-season', 10],
    ['sousou-no-frieren-2nd-season-eng', 10],
  ];
  for (const [prefix, n] of epTargets) {
    const url = `${BASE}/${prefix}-episode-${n}-english-subbed/`;
    const r = await got(url, { ua: UA_LANE, referer: BASE + '/' });
    let verdict = `${r.status}`;
    if (r.status >= 300 && r.status < 400 && r.location) {
      const home = String(r.location).replace(/https?:\/\/gogoanime\.by\/?/, 'HOME/');
      verdict += ` → ${home.slice(0, 40)}`;
    } else if (r.status === 200) {
      const rows = (r.body.match(/player-type-link/g) || []).length;
      verdict += ` [${r.body.length}b, player-type-link rows=${rows}]`;
    }
    console.log(`EP ${prefix} e${n}: ${verdict}`);
    await sleep(3200);
  }

  // 6. inside a LIVE episode page (S2E10): what do the player rows look like?
  const epLive = await fetchTextFollow(`${BASE}/sousou-no-frieren-2nd-season-episode-10-english-subbed/`, UA_LANE);
  if (epLive) {
    const rows = [...epLive.body.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>([\s\S]{0,160}?)<\/li>/g)].map((m) => ({
      src: decodeURIComponent(m[1]).slice(0, 90),
      label: m[2].match(/<span[^>]*>\s*([^<]+?)\s*<\/span>/)?.[1] || m[2].replace(/<[^>]+>/g, ' ').trim().slice(0, 20),
    }));
    console.log('\nS2E10 player rows:', JSON.stringify(rows, null, 1));
  }

  console.log('\nDONE lane1 deep');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
