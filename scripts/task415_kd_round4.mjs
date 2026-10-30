// Task 415 — katdrama round 4: does the TV base still have live posts, and
// what shape do they carry? (sitemap + homepage enumeration → live post probe)
import fs from 'node:fs';
const out = { at: new Date().toISOString() };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const KD = 'https://new.katdrama.my';

async function get(label, url, referer) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,application/json,*/*;q=0.8', Referer: referer || KD + '/' }, redirect: 'follow' });
    const body = await r.text();
    console.log(`${label} → ${r.status} bytes=${body.length}`);
    out[label] = { status: r.status, bytes: body.length, body: body.slice(0, 400000) };
    return body;
  } catch (e) {
    console.log(`${label} → ERR ${String(e?.cause?.code || e?.message).slice(0, 60)}`);
    out[label] = { err: String(e?.cause?.code || e?.message) };
    return '';
  }
}

function census(tag, text) {
  const fam = {};
  for (const [re, k] of [[/hubcloud/gi, 'hubcloud'], [/gdflix/gi, 'gdflix'], [/mnmcloud/gi, 'mnmcloud'], [/gofile/gi, 'gofile'], [/kmhd/gi, 'kmhd'], [/\bEP\s*\d|\bEpisode\s*\d/gi, 'EP-markers'], [/DOWNLOAD LINKS|Single Episodes? Link/i, 'download-section'], [/"post_content"/g, 'post_content-key'], [/"success":(true|false)/gi, 'success-field']]) {
    const n = (text.match(re) || []).length; if (n) fam[k] = n;
  }
  console.log(`   [${tag}] ${JSON.stringify(fam)}`);
  out[tag + '_census'] = fam;
}

// ① sitemap
const sm = await get('sitemap.xml', `${KD}/sitemap.xml`);
const slugs = [...sm.matchAll(/https:\/\/new\.katdrama\.my\/([a-z0-9][a-z0-9-]{2,120})/g)].map(m => m[1]).filter(s => !/^(wp-|feed|page|category|tag|author)/.test(s));
console.log(`   sitemap slugs: ${slugs.length}`, slugs.slice(0, 15).join(', '));
out.sitemap_slugs = slugs.slice(0, 60);

// ② homepage __data.json — the root load's own payload
const home = await get('home __data.json', `${KD}/__data.json?x-sveltekit-invalidated=01`);
const homeSlugs = [...home.matchAll(/"slug":"([a-z0-9-]{3,120})"/g)].map(m => m[1]);
console.log(`   home payload slugs: ${homeSlugs.length}`, homeSlugs.slice(0, 12).join(', '));
out.home_slugs = homeSlugs.slice(0, 30);

const cand = (slugs[0] || homeSlugs[0] || '').replace(/\/$/, '');
if (cand) {
  await sleep(1200);
  const p1 = await get(`live post ${cand} __data.json`, `${KD}/${cand}/__data.json?x-sveltekit-invalidated=01`);
  census(`${cand} data`, p1);
  const succ = p1.match(/"success\\?":\s*(true|false)|"success":\s*(true|false)/);
  await sleep(1200);
  const p2 = await get(`live post ${cand} HTML`, `${KD}/${cand}`);
  census(`${cand} html`, p2);
  const h1 = p2.match(/<h1[^>]*>([\s\S]{0,140})<\/h1>/i);
  if (h1) console.log(`   h1: ${h1[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()}`);
  console.log('   success field:', succ ? succ[0] : 'none');
}

fs.writeFileSync('/tmp/task415_kd_round4.json', JSON.stringify(out, null, 2));
console.log('written /tmp/task415_kd_round4.json');
