#!/usr/bin/env node
// Task 254 — moviesmod episodes.modpro / mmodlist.org structure + vikingfile
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function get(url, referer) {
  const r = await gotScraping({ url, headers: { 'user-agent': UA, ...(referer ? { referer } : {}) }, timeout: { request: 22000 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] } });
  return r;
}
function links(body, tag) {
  const out = [...new Set((body.match(/https?:\/\/[^"'<>\s]{8,150}/g) || []))].filter(h => !/episodes\.modpro|fonts|wp-|gmpg|schema|yoast|google|gravatar|imgur|recramp|adsboost|cloudflare|imdb|tmdb|s\.w\.org|llvpn|eo9viqvtjnmst|bunny/.test(h));
  console.log(`${tag}:`);
  out.slice(0, 10).forEach(h => console.log('  ', h.slice(0, 135)));
}

// 1. a series post's episode section (mobland)
const r0 = await get('https://moviesmod.ai.in/mobland-season-1-2-english-hindi-spanish-480p-720p-1080p/');
const b0 = String(r0.body || '');
const epLinks = [...new Set((b0.match(/https:\/\/episodes\.modpro\.blog\/[^"'<>\s]+/g) || []))].slice(0, 3);
const mmLinks = [...new Set((b0.match(/https?:\/\/(?:www\.)?mmodlist\.org\/[^"'<>\s]+/g) || []))].slice(0, 3);
console.log('episode links found:', epLinks.length, '| mmodlist:', mmLinks.length);
console.log(epLinks.slice(0, 3).map(u => u.slice(0, 120)));

// 2. episodes.modpro page
if (epLinks[0]) {
  const r1 = await get(epLinks[0], 'https://moviesmod.ai.in/');
  const b1 = String(r1.body || '');
  console.log('\nepisodes.modpro:', r1.statusCode, 'len', b1.length);
  links(b1, '  ext links');
  const forms = [...b1.matchAll(/<form[^>]*action="([^"]+)"/gi)].map(m => m[1]);
  console.log('  forms:', forms.slice(0, 4));
  const hiddens = [...b1.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map(m => `${m[1]}=${m[2].slice(0, 30)}`);
  console.log('  hidden:', hiddens.slice(0, 5));
}

// 3. mmodlist.org
if (mmLinks[0]) {
  const r2 = await get(mmLinks[0], 'https://moviesmod.ai.in/');
  const b2 = String(r2.body || '');
  console.log('\nmmodlist:', r2.statusCode, 'len', b2.length);
  links(b2, '  ext links');
}

// 4. vikingfile (rogmovies mirror)
const rv = await get('https://vikingfile.com/f/NbDv2PgobK', 'https://nexdrive.beer/');
const bv = String(rv.body || '');
console.log('\nvikingfile:', rv.statusCode, 'len', bv.length);
const vj = bv.match(/https?:\/\/[^"'<>\s]*vikingfile[^"'<>\s]*(?:\.bin|\.mkv|\/d\/|download)[^"'<>\s]*/gi);
console.log('  vikingfile links:', (vj || []).slice(0, 4));
const vform = bv.match(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]{0,200})/);
if (vform) console.log('  form:', vform[1], '|', vform[2].replace(/\s+/g, ' ').slice(0, 160));
const vs = bv.match(/<button[^>]*>([^<]+)<\/button>/g);
console.log('  buttons:', (vs || []).slice(0, 4));
