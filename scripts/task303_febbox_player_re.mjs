// RE the febbox web player: create a real share, load the share page, find the
// player JS and the playback API flow (KEY8 derivation).
import { gotScraping } from '/home/z/my-project/phoenix-analysis/node_modules/got-scraping/dist/index.js';
import * as cheerio from 'cheerio';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 1) share_link for Dune2 (superstream 49959)
const sl = await gotScraping.get('https://showbox.media/index/share_link?id=49959&type=1', {
  headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://showbox.media/' },
  timeout: { request: 12000 }, throwHttpErrors: false,
});
console.log('share_link:', sl.statusCode, String(sl.body).slice(0, 150));
const link = JSON.parse(String(sl.body))?.data?.link;
if (!link) { console.log('no share'); process.exit(1); }
const code = String(link).replace(/\/$/, '').split('/').pop();
console.log('share code:', code, '| link:', link);

// 2) the share page
const page = await gotScraping.get(`https://www.febbox.com/share/${code}`, {
  headers: { 'User-Agent': UA, Referer: 'https://showbox.media/' },
  timeout: { request: 15000 }, throwHttpErrors: false,
});
console.log('share page:', page.statusCode, String(page.body).length, 'bytes');
const $ = cheerio.load(String(page.body));
const scripts = $('script[src]').map((_, el) => $(el).attr('src')).get();
console.log('scripts:', scripts.join('\n  '));

// 3) file list from the share page context
const fl = await gotScraping.get(`https://www.febbox.com/file/file_share_list?share_key=${code}`, {
  headers: { 'User-Agent': UA, Referer: `https://www.febbox.com/share/${code}` },
  timeout: { request: 12000 }, throwHttpErrors: false,
});
const flj = JSON.parse(String(fl.body));
const files = flj?.data?.file_list || [];
console.log('\nfile_list:', files.length, 'entries');
const vid = files.find((f) => !(f.is_dir === 1) && /\.(mkv|mp4)$/i.test(f.file_name || ''));
console.log('video file:', vid?.file_name, 'fid:', vid?.fid);

// 4) anonymous video_quality_list (NO cookie) — what do the rows look like now?
if (vid) {
  const vq = await gotScraping.get(`https://www.febbox.com/console/video_quality_list?fid=${vid.fid}&share_key=${code}`, {
    headers: { 'User-Agent': UA, Referer: `https://www.febbox.com/share/${code}` },
    timeout: { request: 12000 }, throwHttpErrors: false,
  });
  console.log('\nvideo_quality_list (anon):', vq.statusCode, String(vq.body).slice(0, 300));
  try {
    const vqj = JSON.parse(String(vq.body));
    if (vqj.code === 1 && vqj.html) {
      const $$ = cheerio.load(vqj.html);
      const rows = [];
      $$('div.file_quality').each((_, el) => rows.push({ q: $$(el).attr('data-quality'), url: $$(el).attr('data-url') }));
      for (const r of rows) console.log('  row:', r.q, '→', String(r.url).slice(0, 130));
    }
  } catch (e) { console.log('vq parse:', e.message); }
}
process.exit(0);
