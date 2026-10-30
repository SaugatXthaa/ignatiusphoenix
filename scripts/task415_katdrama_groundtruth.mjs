// Task 415 — katdrama ground truth: fetch the REAL upstream shapes the scraper
// depends on, from the sandbox vantage, with BOTH fingerprints (plain undici UA
// + got-scraping Chrome-TLS). No addon code touched; measurement only.
//   ① movie base new.katmoviehd.top: /inception/__data.json (the exact post prod matched)
//   ② movie base search rung with got-scraping (plain-UA was CF-403)
//   ③ TV base new.katdrama.my: parse the search NDJSON (200 from plain UA) →
//      item slugs, then fetch the Breaking-Bad post's __data.json → post_content
//      → count the exact link families resolveEpisodeRefs consumes.
import { got } from 'got-scraping';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const out = { at: new Date().toISOString(), steps: [] };
const log = (...a) => { console.log(...a); };

async function gsGet(label, url, headers = {}) {
  try {
    const r = await got(url, {
      headers: { 'user-agent': UA, accept: 'text/html,application/json,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', ...headers },
      timeout: { request: 25000 }, throwHttpErrors: false, followRedirect: true,
    });
    const body = r.body || '';
    const challenge = /Just a moment|cf-challenge|challenge-platform/i.test(body.slice(0, 3000));
    log(`${label} → HTTP ${r.statusCode} bytes=${body.length}${challenge ? ' [CF CHALLENGE]' : ''}`);
    out.steps.push({ label, url, status: r.statusCode, bytes: body.length, challenge });
    return { status: r.statusCode, body, challenge };
  } catch (e) {
    log(`${label} → ERR ${String(e?.cause?.code || e?.message).slice(0, 60)}`);
    out.steps.push({ label, url, err: String(e?.cause?.code || e?.message).slice(0, 60) });
    return null;
  }
}

// ── ① the exact movie post prod matched ──
const post1 = await gsGet('katmoviehd /inception/__data.json (gs fingerprint)', 'https://new.katmoviehd.top/inception/__data.json?x-sveltekit-invalidated=01', { referer: 'https://new.katmoviehd.top/' });
if (post1 && !post1.challenge && post1.status === 200) {
  const c = post1.body.match(/"post_content":"?([\s\S]{0,200})/);
  log('  post_content head:', (c ? c[1] : 'NOT FOUND in ndjson').slice(0, 150).replace(/\s+/g, ' '));
  const fam = {};
  for (const [re, k] of [[/hubcloud/gi, 'hubcloud'], [/gdflix/gi, 'gdflix'], [/mnmcloud/gi, 'mnmcloud'], [/gofile/gi, 'gofile'], [/kmhd\.me/gi, 'kmhd'], [/pixeldrain/gi, 'pixeldrain'], [/\bEP\s*\d+|\bEpisode\s*\d+/gi, 'EP-markers'], [/DOWNLOAD LINKS/i, 'download-links-section']]) {
    const n = (post1.body.match(re) || []).length; if (n) fam[k] = n;
  }
  log('  link-family census:', JSON.stringify(fam));
  out.steps.push({ label: 'inception post census', fam });
}

// ── ② movie-base search with got-scraping ──
const s1 = await gsGet('katmoviehd search Inception (gs fingerprint)', 'https://new.katmoviehd.top/__data.json?x-sveltekit-invalidated=01&q=Inception&page=1', { referer: 'https://new.katmoviehd.top/' });
if (s1 && s1.status === 200 && !s1.challenge) {
  const items = [];
  for (const line of s1.body.split('\n')) {
    try { const o = JSON.parse(line); if (o.type === 'chunk' && o.data) items.push(o.data); } catch { }
  }
  log('  ndjson chunks:', items.length, 'bytes:', s1.body.length);
}

// ── ③ TV base: parse the search NDJSON we already know is 200 from plain UA ──
const s2 = await gsGet('katdrama.my search Breaking Bad (gs)', 'https://new.katdrama.my/__data.json?x-sveltekit-invalidated=01&q=Breaking%20Bad&page=1', { referer: 'https://new.katdrama.my/' });
let slugs = [];
if (s2 && s2.status === 200 && !s2.challenge) {
  // devalue-lite: pull post_title/slug strings straight out of the ndjson text
  const titles = [...s2.body.matchAll(/"(post_title|slug)":"([^"]{1,120})"/g)].map(m => [m[1], m[2]]);
  const pairs = [];
  for (let i = 0; i < titles.length; i++) if (titles[i][0] === 'post_title' && titles[i + 1]?.[0] === 'slug') pairs.push({ t: titles[i][1], slug: titles[i + 1][1] });
  slugs = pairs.map(p => p.slug);
  log('  katdrama.my items:', JSON.stringify(pairs.slice(0, 10)));
  out.steps.push({ label: 'katdrama.my search items', pairs: pairs.slice(0, 15) });
}
const bbSlug = slugs.find(s => /breaking|bad/i.test(s));
if (bbSlug) {
  const post2 = await gsGet(`katdrama.my /${bbSlug}/__data.json`, `https://new.katdrama.my/${bbSlug}/__data.json?x-sveltekit-invalidated=01`, { referer: 'https://new.katdrama.my/' });
  if (post2 && post2.status === 200 && !post2.challenge) {
    const fam = {};
    for (const [re, k] of [[/hubcloud/gi, 'hubcloud'], [/gdflix/gi, 'gdflix'], [/mnmcloud/gi, 'mnmcloud'], [/gofile/gi, 'gofile'], [/kmhd\.me/gi, 'kmhd'], [/links\.kmhd\.me\/play/gi, 'kmhd-play'], [/\bEP\s*\d+|\bEpisode\s*\d+/gi, 'EP-markers'], [/DOWNLOAD LINKS|Single Episodes? Link/i, 'download-section']]) {
      const n = (post2.body.match(re) || []).length; if (n) fam[k] = n;
    }
    log(`  ${bbSlug} link-family census:`, JSON.stringify(fam));
    const pc = post2.body.match(/"post_content":"([\s\S]{0,400})/);
    if (pc) log('  post_content head:', pc[1].slice(0, 300).replace(/\\+/g, ' ').replace(/\s+/g, ' '));
    out.steps.push({ label: 'breaking-bad post census', slug: bbSlug, fam, head: pc ? pc[1].slice(0, 400) : null });
  }
}
fs.writeFileSync('/tmp/task415_katdrama_groundtruth.json', JSON.stringify(out, null, 2));
log('written /tmp/task415_katdrama_groundtruth.json');
