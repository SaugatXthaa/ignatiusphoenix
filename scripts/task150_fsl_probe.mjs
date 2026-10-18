// Task 150: enumerate hubcloud drive pages → find FSL/Stream button classes → A/B their URL class.
import * as cheerio from 'cheerio';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const r = await fetch('https://4khdhub.one/?s=Resident%20Evil', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
const listHtml = await r.text();
const $ = cheerio.load(listHtml);
const postRel = $('a').toArray().map(a => $(a).attr('href')).find(h => h && h.includes('resident-evil-movie'));
const post = postRel.startsWith('http') ? postRel : 'https://4khdhub.one' + postRel;
console.log('post:', post);
const r2 = await fetch(post, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
const postHtml = await r2.text();
const drives = [...new Set([...postHtml.matchAll(/https:\/\/hubcloud\.[a-z.]+\/drive\/[a-z0-9]+/g)].map(m => m[0]))];
console.log('drives found:', drives.length);
for (const d of drives) {
  try {
    const r1 = await fetch(d, { headers: { 'User-Agent': UA, Referer: post }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    const h1 = await r1.text();
    const m = h1.match(/var url\s*=\s*['"](.*?)['"]/)?.[1] || h1.match(/window\.location(?:\.href)?\s*=\s*['"](.*?)['"]/)?.[1];
    if (!m) { console.log(d.slice(-14), '→ no redirect'); continue; }
    const r2b = await fetch(m, { headers: { 'User-Agent': UA, Referer: d }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    const h2 = await r2b.text();
    const $_ = cheerio.load(h2);
    const btns = $('a').toArray().map(a => $_(a).text().replace(/\s+/g, ' ').trim()).filter(t => t && /FSL|Stream|Download File|Pixel|10Gbps|Suggest|Instant/i.test(t));
    console.log(d.slice(-14), '→', new URL(m).host, '→', btns.slice(0, 8).join(' | '));
    // capture any FSL/Stream URL for A/B
    const fslHref = $('a').toArray().map(a => ({ t: $(a).text(), h: $(a).attr('href') })).find(x => /FSL|Stream Server|Instant/i.test(x.t) && x.h && x.h.startsWith('http'));
    if (fslHref) {
      console.log('   FSL href:', fslHref.h.slice(0, 130));
      // A/B the FSL URL class
      for (const [label, headers] of [
        ['no-hdr', {}],
        ['ref=' + d.slice(-14), { Referer: d }],
        ['ref=hubcloud.ist', { Referer: 'https://hubcloud.ist/' }],
        ['ref=' + new URL(m).host, { Referer: new URL(m).origin + '/' }],
      ]) {
        try {
          const rr = await fetch(fslHref.h, { headers: { 'User-Agent': UA, ...headers, Range: 'bytes=0-1' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
          let magic = '';
          try { if (rr.body) { const rd = rr.body.getReader(); const { value, done } = await rd.read(); if (!done && value) magic = Buffer.from(value.slice(0, 16)).toString('latin1'); await rd.cancel(); } } catch { }
          console.log(`   [${label}] → ${rr.status} ct=${rr.headers.get('content-type')} magic=${JSON.stringify(magic.slice(0, 10))}`);
        } catch (e) { console.log(`   [${label}] ERR ${(e.message || '').slice(0, 50)}`); }
      }
    }
  } catch (e) { console.log(d.slice(-14), 'ERR', e.message.slice(0, 40)); }
}
console.log('DONE');
