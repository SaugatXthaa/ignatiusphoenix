import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
// ZF({tmdbId,isTv,season,episode,excludeServers}) — the movie/tv sources builder
const iZF = js.indexOf('async function ZF(');
if (iZF >= 0) console.log('ZF:\n', js.slice(iZF, iZF + 1400).replace(/\s+/g, ' '));
// the "vault" server map
const iks = js.indexOf('const ks={vault');
if (iks >= 0) console.log('\nks servers map:\n', js.slice(iks, iks + 900).replace(/\s+/g, ' '));
// what server names exist for movie/tv
const srv = [...js.matchAll(/(?:server|provider)\s*[=:]\s*["'`]([a-z0-9_-]{2,20})["'`]/gi)].map(m => m[1]);
console.log('\nserver names seen:', [...new Set(srv)].slice(0, 30).join(', '));
// vidsrc/vidlink/vidfast style hosts
const hosts = [...js.matchAll(/["'`](https?:\/\/[a-z0-9.-]+\.(?:fun|xyz|to|top|cc|me|net|com|io|world|online|site)[^"'`]{0,40})["'`]/gi)].map(m => m[1]).filter(h => /vid|movie|stream|api|embed/i.test(h));
console.log('\npossible movie embed hosts:', [...new Set(hosts)].slice(0, 20).join('\n  '));
