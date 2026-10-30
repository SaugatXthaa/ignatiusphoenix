// Task 165: dump the gamerxyt hubcloud.php bridge page (server picker census)
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BRIDGE = 'https://gamerxyt.com/hubcloud.php?host=hubcloud&id=eq0eg0eqo00ggxq&token=WXNuc0xEYVZFa0IzNWE1TDN4OVRDbVBrRkZEZzhsa3Z4b3Z4b0c1QzRrcDZOUT0=';
// token from the live page may be stale — refetch drive page first
const d = await gotScraping.get('https://hubcloud.ist/drive/eq0eg0eqo00ggxq', {
  headers: { 'User-Agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false,
});
const bridge = (d.body || '').match(/https:\/\/gamerxyt\.com\/hubcloud\.php[^"'\s<>]+/)?.[0];
console.log('bridge:', bridge);

const r = await gotScraping.get(bridge, {
  headers: { 'User-Agent': UA, Referer: 'https://hubcloud.ist/' }, timeout: { request: 15000 },
  throwHttpErrors: false, followRedirect: false,
});
console.log(`bridge: ${r.statusCode} len=${(r.body || '').length} loc=${r.headers.location || '-'}`);

const html = r.body || '';
const hrefs = [...new Set((html.match(/https?:\/\/[^"'\s<>]+|href="\/[^"'\s<>]+"/g) || []))]
  .filter(u => !/\.(css|js|png|jpg|svg|ico|woff2?)(\?|$)/i.test(u))
  .filter(u => !/cloudflare|googletag|google-analytics|gstatic|jquery|bootstrap|winexch|a-ads|telegram|t\.me/i.test(u));
console.log(`--- bridge refs (${hrefs.length}):`);
hrefs.forEach(u => console.log('  ', u.slice(0, 150)));
const btns = (html.match(/<a[^>]*href="[^"]*"[^>]*>\s*[^<]{2,50}\s*<\/a>/gi) || []);
btns.slice(0, 15).forEach(b => console.log('  BTN:', b.replace(/\s+/g, ' ').slice(0, 160)));
// generic form/redirect probes
const forms = (html.match(/<form[\s\S]{0,200}?>/gi) || []);
forms.slice(0, 4).forEach(f => console.log('  FORM:', f.replace(/\s+/g, ' ').slice(0, 180)));
