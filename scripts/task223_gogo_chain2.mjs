// Task 223 B2c — search endpoint + dub pattern + blogger leg + m3u8 anatomy.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, referer) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

// ── 1. theme JS: find the real search mechanism ─────────────────────────────
for (const js of ['https://gogoanime.by/wp-content/themes/dramastream/assets/js/filter.js?ver=2.2.2', 'https://gogoanime.by/wp-content/themes/dramastream/assets/js/tsfn.js?ver=2.2.2']) {
  const r = await g(js);
  const hits = [...r.body.matchAll(/["'](\/[^"']*(?:search|ajax)[^"']*)["']/gi)].map((m) => m[1]);
  const adminAjax = r.body.match(/admin-ajax\.php[^"']*/g);
  console.log(`${js.split('/').pop()}: len=${r.body.length} ajax refs:`, [...new Set(hits)].slice(0, 10), adminAjax ? 'HAS admin-ajax' : '');
}

// classic WP admin-ajax search-suggest (gogo/dramastream convention)
for (const t of [
  'https://gogoanime.by/wp-admin/admin-ajax.php?action=search_suggest&keyword=frieren',
  'https://gogoanime.by/wp-admin/admin-ajax.php?action=ajax_search&keyword=frieren',
  'https://gogoanime.by/ajax/search/suggest?keyword=frieren',
]) {
  const r = await g(t, 'https://gogoanime.by/');
  console.log(`  ${t.slice(30)} → ${r.status} len=${r.body.length} head=${r.body.slice(0, 100).replace(/\s+/g, ' ')}`);
}

// ── 2. dubbed URL probe (dramastream convention guesses) ────────────────────
for (const u of [
  'https://gogoanime.by/demon-slayer-kimetsu-no-yaiba-hashira-training-arc-episode-1-english-dubbed/',
  'https://gogoanime.by/solo-leveling-episode-1-english-dubbed/',
  'https://gogoanime.by/one-piece-episode-1-english-dubbed/',
]) {
  const r = await g(u);
  const is404 = r.status === 404 || /not found|page not/i.test(r.body.slice(0, 3000));
  console.log(`dub probe ${u.slice(29)} → ${r.status} len=${r.body.length} ${is404 ? '404-page' : 'REAL'}`);
}

// ── 3. SD (blogger) leg ─────────────────────────────────────────────────────
const sdSrc = 'https://gogoanime.by/player/?source=blogger&url=OEFiYWF0dXVMVHZTUGV1Ylh3WlJ4eHZVTnRwU1lHa1B0Y295STdFc2d0TXFuejVKb3N0R3ZRdU8wSHVXeFRydjEyZlV5a1BkTm5SWHVCY01IMEFoOFFSbzBKUTVrQnZjLzRtTjFuNnVTeGs9';
const sd = await g(sdSrc, 'https://gogoanime.by/one-piece-episode-1-english-subbed/');
const sdIfr = sd.body.match(/<iframe[^>]+src="([^"]+)"/)?.[1] || '(none)';
console.log(`\nSD player page → ${sd.status} iframe: ${sdIfr.slice(0, 140)}`);

// ── 4. m3u8 anatomy (master vs media, resolution) ───────────────────────────
const m3u8 = 'https://megaplay.su/uploads/hls/aE9QYVNSN2ZaTUMrc2JTcm1QbFBQSm1DT0R5SVNNaUcxOTQ5dU5TNGZHaz0/index.m3u8';
const m = await g(m3u8);
const lines = m.body.split('\n').slice(0, 14);
console.log('\nm3u8 head:', lines.join('\n').slice(0, 700));
console.log('RESOLUTION present:', /RESOLUTION/.test(m.body));
