// task622_animecube_probe2.mjs — Lane 1 follow-up: census the CURRENT site
// structure behind the CF JA3 gate, using the lane's own transport
// (src/nuvio/got_scraping_helper.cjs httpGet) so results are lane-truth.
import { httpGet } from '../src/nuvio/got_scraping_helper.cjs';
import { isChallengeBody } from '../src/utils/cf-fetch.cjs';

const BASE = 'https://animecube.live';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0 Safari/537.36';

async function grab(url, referer) {
  try {
    const body = await httpGet(url, {
      headers: { 'User-Agent': UA, Referer: referer || BASE + '/' },
      timeout: 20000,
    });
    if (body && !isChallengeBody(body)) return { ok: true, len: String(body).length, body: String(body) };
    return { ok: false, why: 'challenge-body', len: String(body || '').length };
  } catch (e) {
    return { ok: false, why: String(e?.code || e?.message || e).slice(0, 120) };
  }
}

async function main() {
  console.log(`=== animecube structure census (lane transport) ${new Date().toISOString()} ===`);

  // 1) sitemap → route-prefix + slug census
  const sm = await grab(BASE + '/sitemap.xml');
  console.log(`[sitemap] ok=${sm.ok} why=${sm.why || '-'} len=${sm.len}`);
  if (sm.ok) {
    const locs = [...sm.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    console.log(`[sitemap] ${locs.length} urls`);
    const prefixes = {};
    for (const u of locs) {
      try {
        const p = new URL(u).pathname;
        const pre = p.split('/').filter(Boolean).slice(0, 1).join('/') || '(root)';
        prefixes[pre] = (prefixes[pre] || 0) + 1;
      } catch {}
    }
    console.log(`[sitemap] route prefixes: ${JSON.stringify(prefixes)}`);
    console.log(`[sitemap] first 15 urls:\n    ${locs.slice(0, 15).join('\n    ')}`);
    // any slug for our probe target
    const ling = locs.filter((u) => /ling/i.test(u));
    console.log(`[sitemap] ling-cage hits: ${JSON.stringify(ling)}`);
  }

  // 2) homepage → API endpoint strings the client calls
  const hp = await grab(BASE + '/');
  console.log(`[home] ok=${hp.ok} why=${hp.why || '-'} len=${hp.len}`);
  if (hp.ok) {
    const apiPaths = [...new Set(hp.body.match(/\/api\/[a-zA-Z0-9_\-/?=&]+/g) || [])];
    console.log(`[home] /api/ strings: ${JSON.stringify(apiPaths.slice(0, 30))}`);
    const hrefs = [...new Set(hp.body.match(/href="\/[a-zA-Z0-9_\-]+\/[^"]{0,60}"/g) || [])];
    console.log(`[home] sample hrefs: ${JSON.stringify(hrefs.slice(0, 10))}`);
    const titles = [...hp.body.matchAll(/<h[12][^>]*>([^<]{3,80})<\/h[12]>/g)].map((m) => m[1]);
    console.log(`[home] h1/h2: ${JSON.stringify(titles.slice(0, 6))}`);
  }

  await new Promise((r) => setTimeout(r, 1200));

  // 3) first real slug page from sitemap (if /anime/ still exists) → episode slug pattern + api hints
  let slugPage = null;
  if (sm.ok) {
    const animeUrls = [...sm.body.matchAll(/<loc>(https:\/\/animecube\.live\/anime\/[a-z0-9-]+)<\/loc>/g)].map((m) => m[1]);
    console.log(`[sitemap] /anime/ urls: ${animeUrls.length} — first: ${animeUrls[0] || '-'}`);
    if (animeUrls[0]) slugPage = animeUrls[0];
  }
  if (!slugPage) {
    // maybe route renamed — probe homepage's first internal link
    if (hp.ok) {
      const m = hp.body.match(/href="(\/[a-z]+\/[a-z0-9-]+)"/);
      if (m) slugPage = BASE + m[1];
    }
  }
  if (slugPage) {
    console.log(`[page] probing ${slugPage}`);
    const pg = await grab(slugPage, BASE + '/');
    console.log(`[page] ok=${pg.ok} why=${pg.why || '-'} len=${pg.len}`);
    if (pg.ok) {
      const epSlugs = [...new Set(pg.body.match(/[a-z0-9-]+-tab-\d+-ep-\d+/g) || [])];
      console.log(`[page] episode slugs found: ${epSlugs.length} — ${JSON.stringify(epSlugs.slice(0, 5))}`);
      const apiPaths = [...new Set(pg.body.match(/\/api\/[a-zA-Z0-9_\-/?=&]+/g) || [])];
      console.log(`[page] /api/ strings: ${JSON.stringify(apiPaths.slice(0, 30))}`);
      const embedHints = [...new Set(pg.body.match(/(geo\.dailymotion\.com|rumble\.com|dailymotion\.com\/embed)[a-zA-Z0-9_\-/?=&.]*/g) || [])];
      console.log(`[page] embed hosts: ${JSON.stringify(embedHints.slice(0, 10))}`);
    }
  }

  await new Promise((r) => setTimeout(r, 1200));

  // 4) confirm the old endpoints via lane transport (helper throws on 4xx? observe)
  for (const u of [`${BASE}/api/anime-sources-versions`, `${BASE}/anime/ling-cage`]) {
    const r = await grab(u, BASE + '/');
    console.log(`[old-endpoint] ${u.replace(BASE, '')} → ok=${r.ok} why=${r.why || '-'} len=${r.len}`);
    if (r.ok) console.log(`   body head: ${r.body.slice(0, 200).replace(/\s+/g, ' ')}`);
    await new Promise((res) => setTimeout(res, 900));
  }

  console.log('=== census2 done ===');
}
main();
