// Task 223 B1 — gogo ajax RE phase 1: recon.
// Targets: gogoanime.by + anitaku.pe (Task 222: "ajax-encrypted server lists").
// Goal: find the episode → server-list ajax chain and characterize the
// encryption before deciding the attack.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function g(url, referer) {
  try {
    const r = await gotScraping({
      url,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
      throwHttpErrors: false,
      timeout: { request: 20000 },
    });
    return { status: r.statusCode, body: String(r.body || '') };
  } catch (e) { return { status: 0, body: '', err: e.code || e.message }; }
}

for (const base of ['https://gogoanime.by', 'https://anitaku.pe']) {
  console.log(`\n########## ${base} ##########`);
  const home = await g(`${base}/`);
  console.log(`home → ${home.status} len=${home.body.length}`);
  if (home.status !== 200) { console.log('home head:', home.body.slice(0, 150), home.err || ''); continue; }

  // find a One Piece episode link
  const epLinks = [...home.body.matchAll(/href=["']([^"']*(?:one-piece|op-)[^"']*episode-1["'][^>]*)/gi)]
    .map((m) => m[1]).slice(0, 5);
  const anyLinks = [...new Set([...home.body.matchAll(/href=["'](\/[^"']+-episode-1[^"']*)["']/gi)].map((m) => m[1]))].slice(0, 5);
  console.log('one-piece ep links:', epLinks.length ? epLinks : anyLinks);

  const epPath = (epLinks[0] || anyLinks[0] || '').replace(/^https?:\/\/[^/]+/, '');
  if (!epPath) { console.log('no episode link found on homepage; trying sitemap search'); continue; }
  const epUrl = `${base}${epPath}`;
  const ep = await g(epUrl, base);
  console.log(`episode page ${epUrl} → ${ep.status} len=${ep.body.length}`);

  // ajax endpoints + iframes + embedded js
  const ajaxes = [...new Set([...ep.body.matchAll(/["'](\/[^"']*ajax[^"']*)["']/gi)].map((m) => m[1]))];
  console.log('ajax refs:', ajaxes.slice(0, 10).join(' | ') || '(none)');
  const iframes = [...new Set([...ep.body.matchAll(/iframe[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]))];
  console.log('iframes:', iframes.slice(0, 5).join(' | ') || '(none)');
  const scripts = [...new Set([...ep.body.matchAll(/src=["']([^"']+\.js[^"']*)["']/gi)].map((m) => m[1]))];
  console.log('scripts:', scripts.slice(0, 6).join(' | ') || '(none)');
  // encrypted-looking blobs in page
  const encBlobs = [...ep.body.matchAll(/["']([A-Za-z0-9+/=]{120,})["']/g)].map((m) => m[1].slice(0, 60));
  console.log('long-b64 blobs:', encBlobs.length ? encBlobs.slice(0, 3) : '(none)');
  // data-* attributes near player
  const playerDiv = ep.body.match(/<[^>]*(?:id|class)=[^>]*(?:player|vidcard|anitaku|play)[^>]*>[\s\S]{0,400}/i);
  if (playerDiv) console.log('player region head:', playerDiv[0].replace(/\s+/g, ' ').slice(0, 380));
}
