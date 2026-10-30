import { gotScraping } from 'got-scraping';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const g = (url, hdr = {}) => gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: hdr, throwHttpErrors: false, timeout: { request: 25000 } });
const mp = await g('https://megaplay.buzz/stream/ani/154587/1/sub', { Referer: 'https://megaplay.buzz/' });
const html = String(mp.body || '');
console.log('megaplay stream page:', mp.statusCode, html.length + 'b');
const did = html.match(/id=["']megaplay-player["'][^>]*data-id=["'](\d+)["']/i) || html.match(/data-id=["'](\d+)["']/i);
console.log('data-id:', did && did[1]);
const ifr = html.match(/<iframe[^>]*src=["']([^"']+)["']/i);
console.log('iframe:', ifr && ifr[1]);
// look for enc / ajax hints
const hints = [...html.matchAll(/(?:enc|ajax|admin-ajax|episode|embed)[^"'\s<>]{0,60}/gi)].slice(0, 10).map(m => m[0]);
console.log('hints:', [...new Set(hints)].join(' | ').slice(0, 400));
