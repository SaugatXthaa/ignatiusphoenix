import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, referer) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
  });
  return { status: r.statusCode, body: String(r.body || ''), finalUrl: r.url };
};
const d = await g('https://hubcloud.ist/video/8y5qbwde8qjgzz9', 'https://archive.toonworld4all.me/');
console.log('hubcloud direct:', d.status, d.body.length, 'final:', d.finalUrl.slice(0, 80));
console.log('title:', (d.body.match(/<title>([^<]*)<\/title>/) || [])[1]);
// watch/download buttons
const btns = [...d.body.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([^<]{0,40})<\/a>/g)].map(m => [m[2].trim(), m[1]]).filter(([t]) => /watch|download|drive|player|server/i.test(t));
btns.slice(0, 10).forEach(([t, u]) => console.log(`  [${t}] ${u.slice(0, 110)}`));
// id= links (hubcloud watch pattern: /watch/?v= or drive links)
const ids = [...d.body.matchAll(/href="(https?:\/\/[^"]*(?:\?id=|\/watch|workers\.dev|hubcloud)[^"]*)"/g)].map(m => m[1]);
console.log('id links:', [...new Set(ids)].slice(0, 6).join('\n  ').slice(0, 500));
