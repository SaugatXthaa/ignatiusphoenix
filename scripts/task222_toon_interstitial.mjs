import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const jar = new CookieJar();
const g = async (url, referer) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    cookieJar: jar, throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: false,
  });
  return { status: r.statusCode, body: String(r.body || '') };
};
const ep = await g('https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1', 'https://toonworld4all.me/');
const labelled = [...ep.body.matchAll(/<h4[^>]*>([^<]+)<\/h4>[\s\S]{0,200}?href="(\/redirect\/[a-f0-9]{20,})"/g)];
const hc = labelled.find(m => /hubcloud/i.test(m[1]));
const r = await g('https://archive.toonworld4all.me' + hc[2], 'https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1');
const body = r.body;
// forms
const forms = [...body.matchAll(/<form[^>]*>[\s\S]{0,400}?<\/form>/g)].map(m => m[0]);
console.log('forms:', forms.length);
forms.slice(0, 2).forEach(f => console.log(f.replace(/\s+/g, ' ').slice(0, 400)));
// scripts
const scripts = [...body.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).filter(s => s.trim().length > 10);
console.log('\nscripts:', scripts.length);
scripts.slice(0, 4).forEach((s, i) => console.log(`[script ${i}]`, s.replace(/\s+/g, ' ').slice(0, 500)));
// onclick / data attrs
const oc = [...body.matchAll(/(?:onclick|data-[a-z-]+)="([^"]{5,120})"/g)].map(m => m[0]);
console.log('\nonclick/data:', [...new Set(oc)].slice(0, 10).join(' | '));
