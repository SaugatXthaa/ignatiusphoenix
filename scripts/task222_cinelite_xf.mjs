import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
const i = js.indexOf('async function XF(');
if (i >= 0) console.log(js.slice(i, i + 2600).replace(/\s+/g, ' '));
// megaplay slug resolution
const j2 = js.indexOf('async function lp(');
const mp = [...js.matchAll(/megaplay\.buzz[^"'`]{0,60}/g)].map(m => m[0]);
console.log('\nmegaplay url patterns:', [...new Set(mp)].join('\n  '));
// how is the megaplay slug obtained
const i3 = js.indexOf('/stream/ani/');
if (i3 > 0) console.log('\nstream/ani ctx:', js.slice(i3 - 500, i3 + 300).replace(/\s+/g, ' '));
