// Task 415 — katdrama round 3: what does the TV base actually serve?
//   ① searches: "Game of Thrones" / "Breaking Bad Season 1" / "Inception" → item counts
//   ② game-of-thrones-hindi HTML page (the scraper's fallback rung) → census
//   ③ a found post's __data.json + HTML to compare healthy vs broken shape
import fs from 'node:fs';
const out = { at: new Date().toISOString() };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const KD = 'https://new.katdrama.my';

async function get(label, url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,application/json,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', Referer: KD + '/' }, redirect: 'follow' });
    const body = await r.text();
    console.log(`${label} → ${r.status} bytes=${body.length}`);
    out[label] = { status: r.status, bytes: body.length, body: body.slice(0, 300000) };
    return body;
  } catch (e) {
    console.log(`${label} → ERR ${String(e?.cause?.code || e?.message).slice(0, 60)}`);
    out[label] = { err: String(e?.cause?.code || e?.message) };
    return '';
  }
}

function itemCount(tag, body) {
  const m = body.match(/\{"items":[0-9]*,"page"/g);
  const chunk = body.split('\n').find(l => l.includes('"items"'));
  let items = -1;
  if (chunk) {
    // devalue refs: items array is `[]` when empty — look for the array slot
    const arr = chunk.match(/,(\[[^\]]*\]),\d+,\d+,\d+\]\}$/);
    if (arr) items = arr[1] === '[]' ? 0 : 'nonempty';
  }
  console.log(`   [${tag}] has-items-chunk=${!!chunk} items-slot=${JSON.stringify(items)}`);
  out[tag + '_items'] = items;
  return items;
}

for (const q of ['Game of Thrones', 'Breaking Bad Season 1', 'Inception']) {
  const b = await get(`search "${q}"`, `${KD}/__data.json?x-sveltekit-invalidated=01&q=${encodeURIComponent(q)}&page=1`);
  itemCount(q, b);
  // pull slugs out of the devalue strings
  const slugs = [...b.matchAll(/"slug":"([a-z0-9-]{1,120})"/g)].map(m => m[1]);
  if (slugs.length) console.log(`   slugs: ${slugs.slice(0, 10).join(', ')}`);
  out[q + '_slugs'] = slugs.slice(0, 12);
  await sleep(1500);
}

const post1 = await get('game-of-thrones-hindi HTML', `${KD}/game-of-thrones-hindi`);
{
  const fam = {};
  for (const [re, k] of [[/hubcloud/gi, 'hubcloud'], [/gdflix/gi, 'gdflix'], [/mnmcloud/gi, 'mnmcloud'], [/gofile/gi, 'gofile'], [/kmhd/gi, 'kmhd'], [/\bEP\s*\d|\bEpisode\s*\d/gi, 'EP-markers'], [/DOWNLOAD LINKS|Single Episodes? Link/i, 'download-section'], [/post_content/g, 'post_content-key']]) {
    const n = (post1.match(re) || []).length; if (n) fam[k] = n;
  }
  console.log(`   [got HTML census] ${JSON.stringify(fam)}`);
  out.got_html_census = fam;
  const h1 = post1.match(/<h1[^>]*>([\s\S]{0,120})<\/h1>/i);
  if (h1) console.log('   h1:', h1[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  const nf = post1.match(/(not found|404|no results|deleted)/i);
  if (nf) console.log('   marker:', nf[1]);
}

fs.writeFileSync('/tmp/task415_kd_round3.json', JSON.stringify(out, null, 2));
console.log('written /tmp/task415_kd_round3.json');
