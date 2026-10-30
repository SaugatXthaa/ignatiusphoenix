// Task 223 B2b — full gogoanime.by chain verification:
// 1. direct m3u8 fetchability + referer requirements
// 2. category page: subbed vs dubbed URL patterns
// 3. WP search → slug resolution
// 4. SD (blogger) chain outcome
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, referer, noUa) => {
  const r = await gotScraping({
    url,
    ...(noUa ? {} : { headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] } }),
    headers: { ...(noUa ? {} : { 'User-Agent': UA }), ...(referer ? { Referer: referer } : {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

// ── 1. direct m3u8 with/without referer ─────────────────────────────────────
const m3u8 = 'https://megaplay.su/uploads/hls/aE9QYVNSN2ZaTUMrc2JTcm1QbFBQSm1DT0R5SVNNaUcxOTQ5dU5TNGZHaz0/index.m3u8?v=1790526524';
console.log('=== megaplay.su m3u8 direct fetch ===');
for (const [label, referer] of [['no-referer', ''], ['gogo-referer', 'https://gogoanime.by/'], ['mpsu-referer', 'https://megaplay.su/']]) {
  const r = await g(m3u8, referer || undefined);
  console.log(`${label.padEnd(14)} → ${r.status} ${r.body.slice(0, 60).replace(/\n/g, ' ')}`);
}
const rNoV = await g(m3u8.replace(/\?v=\d+/, ''), 'https://gogoanime.by/');
console.log(`no-?v param   → ${rNoV.status} ${rNoV.body.slice(0, 60).replace(/\n/g, ' ')}`);

// ── 2. category page sub/dub link anatomy ───────────────────────────────────
console.log('\n=== category page episode link shapes ===');
const cat = await g('https://gogoanime.by/category/one-piece-1/');
fs.writeFileSync('/tmp/gogo_cat2.html', cat.body);
const eps = [...cat.body.matchAll(/href=["']https?:\/\/gogoanime\.by\/([^"']*episode-\d+[^"']*)["']/g)].map((m) => m[1]);
const dubbed = eps.filter((e) => /dub/.test(e));
const subbed = eps.filter((e) => /subbed/.test(e));
console.log(`total ep links=${eps.length} subbed=${subbed.length} dubbed=${dubbed.length}`);
console.log('subbed sample:', subbed.slice(0, 3));
console.log('dubbed sample:', dubbed.slice(0, 3));
// pagination + total
const pagi = cat.body.match(/class=["'][^"']*pagination[^"']*[\s\S]{0,600}/);
console.log('pagination hint:', pagi ? pagi[0].replace(/\s+/g, ' ').slice(0, 300) : '(none)');
const epNums = eps.map((e) => Number(e.match(/episode-(\d+)/)?.[1] || 0));
console.log(`ep range: ${Math.min(...epNums)}..${Math.max(...epNums)}`);

// ── 3. WP search for slug resolution ────────────────────────────────────────
console.log('\n=== WP search ===');
const s = await g('https://gogoanime.by/?s=frieren');
const slugs = [...new Set([...s.body.matchAll(/href=["']https?:\/\/gogoanime\.by\/category\/([a-z0-9-]+)\/["']/g)].map((m) => m[1]))];
console.log(`search ?s=frieren → ${s.status} len=${s.body.length} category slugs: ${slugs.slice(0, 8).join(', ') || '(none)'}`);

// ── 4. dubbed episode page (if exists) → its servers ────────────────────────
if (dubbed.length) {
  const dubUrl = `https://gogoanime.by/${dubbed.find((e) => /episode-1[^0-9]/.test(e)) || dubbed[0]}`;
  console.log(`\n=== dubbed episode page: ${dubUrl} ===`);
  const d = await g(dubUrl, 'https://gogoanime.by/category/one-piece-1/');
  const rows = [...d.body.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>([^<]*)</g)].map((m) => [m[2].trim(), m[1].slice(0, 110)]);
  console.log('servers:', rows.map((r) => r[0]).join(', '));
}
