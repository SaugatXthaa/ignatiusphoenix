// task622_animecube_probe4.mjs — find the NEW data API from app-route chunks
// (decode %5B/%5D chunk paths, fetch app/watch page chunks, grep endpoints).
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
  console.log(`=== animecube chunk hunt ${new Date().toISOString()} ===`);

  const wp = await grab(BASE + '/watch/jj4gtp8', BASE + '/catalog');
  if (!wp.ok) { console.log(`[watch] failed: ${wp.why}`); return; }

  // every static asset reference incl. URL-encoded ones
  const rawRefs = [...new Set(wp.body.match(/\/_next\/static\/[^"'\\\s<>)]+\.js/g) || [])];
  const decoded = rawRefs.map((u) => decodeURIComponent(u));
  const uniq = [...new Set(decoded)];
  console.log(`[watch] ${uniq.length} js asset refs (decoded)`);
  const appChunks = uniq.filter((u) => /\/app\//.test(u));
  console.log(`[watch] app-route chunks:\n    ${appChunks.join('\n    ')}`);

  // 1) buildManifest for the full route map
  const buildId = (wp.body.match(/"buildId":"([^"]+)"/) || [])[1] || (uniq.find((u) => /webpack-([a-f0-9]+)\.js/.test(u))?.match(/webpack-([a-f0-9]+)\.js/) || [])[1];
  console.log(`[build] buildId=${buildId || '-'}`);
  if (buildId) {
    const bm = await grab(`${BASE}/_next/static/${buildId}/_buildManifest.js`, BASE + '/watch/jj4gtp8');
    if (bm.ok) {
      console.log(`[buildManifest] len=${bm.len}`);
      const routes = [...new Set(bm.body.match(/\/(?:watch|title|catalog|api)[^"']*/g) || [])];
      console.log(`[buildManifest] routes: ${JSON.stringify(routes.slice(0, 25))}`);
      const apis = [...new Set(bm.body.match(/\/api\/[a-zA-Z0-9_\-[\]?$&=]+/g) || [])];
      console.log(`[buildManifest] /api/: ${JSON.stringify(apis.slice(0, 15))}`);
    } else console.log(`[buildManifest] ${bm.why}`);
  }

  await new Promise((r) => setTimeout(r, 1000));

  // 2) fetch app/watch chunks (≤4) + grep
  const targets = appChunks.filter((u) => /page-|episode/.test(u)).slice(0, 4);
  for (const c of (targets.length ? targets : appChunks.slice(0, 3))) {
    await new Promise((r) => setTimeout(r, 1000));
    const cj = await grab(BASE + c, BASE + '/watch/jj4gtp8');
    if (!cj.ok) { console.log(`[chunk] ${c} → ${cj.why}`); continue; }
    const apiPlain = [...new Set(cj.body.match(/\/api\/[a-zA-Z0-9_\-]+/g) || [])];
    const apiTempl = [...new Set(cj.body.match(/[`'"](\/api\/[^`"'"]{2,90})[`'"]/g) || [])];
    const plats = [...new Set(cj.body.match(/(geo\.dailymotion\.com|rumble\.com\/embedJS|dailymotion\.com|youtube|ok\.ru|vidmoly)[a-zA-Z0-9_\-/?=&.]*/g) || [])];
    const epPat = [...new Set(cj.body.match(/episode[A-Za-z]*Code|season[A-Za-z]*Code|"episodes"|\bep\b[^a-z]/g) || [])];
    console.log(`[chunk] ${c} len=${cj.len}`);
    console.log(`   /api/ plain: ${JSON.stringify(apiPlain.slice(0, 20))}`);
    console.log(`   /api/ templated: ${JSON.stringify(apiTempl.slice(0, 10))}`);
    console.log(`   platforms: ${JSON.stringify(plats.slice(0, 8))}`);
    console.log(`   episode-ish: ${JSON.stringify(epPat.slice(0, 10))}`);
  }
  console.log('=== chunk hunt done ===');
}
main();
