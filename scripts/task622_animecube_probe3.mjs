// task622_animecube_probe3.mjs — Lane 1 deep dive: new route census + find the
// new data API endpoints from the Next.js client chunks (lane transport).
import { httpGet } from '../src/nuvio/got_scraping_helper.cjs';
import { isChallengeBody } from '../src/utils/cf-fetch.cjs';

const BASE = 'https://animecube.live';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0 Safari/537.36';

async function grab(url, referer) {
  try {
    const body = await httpGet(url, { headers: { 'User-Agent': UA, Referer: referer || BASE + '/' }, timeout: 20000 });
    if (body && !isChallengeBody(body)) return { ok: true, len: String(body).length, body: String(body) };
    return { ok: false, why: body ? 'challenge-body' : 'empty', len: 0 };
  } catch (e) {
    return { ok: false, why: String(e?.code || e?.message || e).slice(0, 120), len: 0 };
  }
}

async function main() {
  console.log(`=== animecube new-structure deep dive ${new Date().toISOString()} ===`);

  // 1) catalog page — name → hash mapping
  const cat = await grab(BASE + '/catalog');
  console.log(`[catalog] ok=${cat.ok} len=${cat.len}`);
  if (cat.ok) {
    const links = [...new Set(cat.body.match(/href="(\/title\/[a-z0-9]+)"/g) || [])].slice(0, 10);
    console.log(`[catalog] title links (first 10): ${JSON.stringify(links)}`);
    // try to pair link + nearby text (title names)
    const pairs = [...cat.body.matchAll(/href="(\/title\/[a-z0-9]+)"[^>]{0,200}>([^<]{2,60})</g)].slice(0, 12)
      .map((m) => `${m[1]} ⇒ ${m[2].trim()}`);
    console.log(`[catalog] link⇒text pairs:\n    ${pairs.join('\n    ')}`);
    const apis = [...new Set(cat.body.match(/\/api\/[a-zA-Z0-9_\-/?=&]+/g) || [])];
    console.log(`[catalog] /api/ strings: ${JSON.stringify(apis.slice(0, 20))}`);
  }

  await new Promise((r) => setTimeout(r, 1200));

  // 2) watch page — title, episodes, chunks
  const wp = await grab(BASE + '/watch/jj4gtp8', BASE + '/catalog');
  console.log(`[watch] ok=${wp.ok} len=${wp.len}`);
  if (wp.ok) {
    const h1 = [...wp.body.matchAll(/<h1[^>]*>([^<]{2,80})<\/h1>/g)].map((m) => m[1]);
    console.log(`[watch] h1: ${JSON.stringify(h1)}`);
    // episode-like identifiers of ANY shape
    for (const pat of [/[a-z0-9-]*ep[-_]?\d+/gi, /episode[^"]{0,40}/gi, /"s\d+"\s*:\s*\d+/gi]) {
      const hits = [...new Set((wp.body.match(pat) || []).slice(0, 8))];
      console.log(`[watch] pattern ${pat} → ${JSON.stringify(hits.slice(0, 8))}`);
    }
    const chunks = [...new Set(wp.body.match(/\/_next\/static\/chunks\/[a-zA-Z0-9_.\-]+\.js/g) || [])];
    console.log(`[watch] ${chunks.length} chunk urls (first 8): ${JSON.stringify(chunks.slice(0, 8))}`);

    // 3) fetch up to 3 chunks, grep for api + platform hints
    const scored = chunks.filter((c) => /app|page|watch|layout|main|index/.test(c)).slice(0, 3);
    for (const c of (scored.length ? scored : chunks.slice(0, 3))) {
      await new Promise((r) => setTimeout(r, 1000));
      const cj = await grab(BASE + c, BASE + '/watch/jj4gtp8');
      if (!cj.ok) { console.log(`[chunk] ${c} → ${cj.why}`); continue; }
      const apis = [...new Set(cj.body.match(/["'`](\/api\/[a-zA-Z0-9_\-?=&$${}[\]./]*|https:\/\/[a-z.]*animecube[a-z0-9./]*\/api\/[a-zA-Z0-9_\-?=&$${}[\]./]*)["'`]/g) || [])];
      const apiPlain = [...new Set(cj.body.match(/\/api\/[a-zA-Z0-9_\-]+/g) || [])];
      const plats = [...new Set(cj.body.match(/(geo\.dailymotion\.com|rumble\.com\/embedJS|dailymotion\.com|vidmoly|mp4upload)[a-zA-Z0-9_\-/?=&.]*/g) || [])];
      const tabStr = [...new Set(cj.body.match(/-tab-\d+-ep-\d+|tab-\$\{|tab-\d/g) || [])];
      console.log(`[chunk] ${c} len=${cj.len}`);
      console.log(`   /api/ plain: ${JSON.stringify(apiPlain.slice(0, 20))}`);
      console.log(`   /api/ quoted: ${JSON.stringify(apis.slice(0, 10))}`);
      console.log(`   platforms: ${JSON.stringify(plats.slice(0, 6))}`);
      console.log(`   tab-patterns: ${JSON.stringify(tabStr.slice(0, 6))}`);
    }
  }
  console.log('=== deep dive done ===');
}
main();
