// Task 415 — prod-vantage ground truth for katdrama via /debug/rawfetch
// (the addon's own diagnostic face fetches from the PROD egress with a plain
// UA — it sees exactly what the plain-fetch rung of the scraper sees).
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function raw(label, url, referer) {
  const u = `${PROD}/debug/rawfetch?url=${encodeURIComponent(url)}&maxbytes=65536${referer ? `&referer=${encodeURIComponent(referer)}` : ''}`;
  const r = await fetch(u);
  const j = await r.json().catch(() => null);
  const body = j && (j.body || j.text || j.content) || '';
  const head = typeof body === 'string' ? body : JSON.stringify(body);
  console.log(`── ${label} → http ${r.status}`);
  if (j) {
    const keys = Object.keys(j);
    console.log(`   rawfetch keys: ${keys.join(',')} | status-field: ${j.status ?? j.upstreamStatus ?? '?'} | bytes-field: ${j.bytes ?? j.length ?? '?'}`);
    const challenge = /Just a moment|challenge-platform|cf-mitigated/i.test(head.slice(0, 3000));
    console.log(`   body head (${head.length} chars): ${head.slice(0, 160).replace(/\s+/g, ' ')}${challenge ? '  [CF CHALLENGE]' : ''}`);
    return head;
  }
  console.log('   no json:', head.slice(0, 120));
  return '';
}

function census(tag, text) {
  const fam = {};
  for (const [re, k] of [[/hubcloud/gi, 'hubcloud'], [/gdflix/gi, 'gdflix'], [/mnmcloud/gi, 'mnmcloud'], [/gofile/gi, 'gofile'], [/kmhd\.me/gi, 'kmhd'], [/links\.kmhd\.me\/play/gi, 'kmhd-play'], [/\bEP\s*\d|\bEpisode\s*\d/gi, 'EP-markers'], [/DOWNLOAD LINKS|Single Episodes? Link/i, 'download-section'], [/post_content/g, 'post_content-key'], [/"items"/g, 'items-key']]) {
    const n = (text.match(re) || []).length; if (n) fam[k] = n;
  }
  console.log(`   [${tag}] family census: ${JSON.stringify(fam)}`);
  return fam;
}

const KM = 'https://new.katmoviehd.top';
const KD = 'https://new.katdrama.my';
const REF_KM = KM + '/';
const REF_KD = KD + '/';

const search1 = await raw('movie-base search Inception', `${KM}/__data.json?x-sveltekit-invalidated=01&q=Inception&page=1`, REF_KM);
census('kmhd search', search1);
await sleep(2500);
const post1 = await raw('movie-base /inception post', `${KM}/inception/__data.json?x-sveltekit-invalidated=01`, REF_KM);
census('kmhd inception post', post1);
await sleep(2500);
const search2 = await raw('tv-base search Breaking Bad', `${KD}/__data.json?x-sveltekit-invalidated=01&q=Breaking%20Bad&page=1`, REF_KD);
census('kd search', search2);
const titles = [...search2.matchAll(/"(post_title|slug)":"([^"]{1,120})"/g)].map(m => [m[1], m[2]]);
const pairs = [];
for (let i = 0; i < titles.length; i++) if (titles[i][0] === 'post_title' && titles[i + 1]?.[0] === 'slug') pairs.push({ t: titles[i][1], slug: titles[i + 1][1] });
console.log('   tv-base items:', JSON.stringify(pairs.slice(0, 12)));
if (pairs.length) {
  await sleep(2500);
  const slug = pairs[0].slug;
  const post2 = await raw(`tv-base /${slug} post`, `${KD}/${slug}/__data.json?x-sveltekit-invalidated=01`, REF_KD);
  census('kd post', post2);
}
