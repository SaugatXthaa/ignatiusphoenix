// Task 415 — katdrama shape ground truth, round 2:
//   ① TV base post /game-of-thrones-hindi/__data.json (the exact post prod
//     matched for Breaking Bad S1E1 — TV base is plain-fetchable from sandbox)
//   ② TV base search: full body parse of the items payload (title/slug pairs
//     — does the site's OWN search return the right posts?)
//   ③ movie base /inception HTML page (root passes plain; data rungs are
//     challenged — the HTML page embeds the same SvelteKit payload)
//   ④ the 277-byte stub reproduction (UA Chrome/131 vs 154) — what makes the
//     site return empty data nodes
import fs from 'node:fs';
const out = { at: new Date().toISOString() };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(label, url, ua, referer) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': ua, 'Accept': 'text/html,application/json,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', ...(referer ? { Referer: referer } : {}) }, redirect: 'follow' });
    const body = await r.text();
    console.log(`${label} → ${r.status} bytes=${body.length} (${Math.round((Date.now() - t0) / 100) / 10}s) final=${r.url.slice(0, 90)}`);
    out[label] = { status: r.status, bytes: body.length, finalUrl: r.url, body: body.slice(0, 200000) };
    return body;
  } catch (e) {
    console.log(`${label} → ERR ${String(e?.cause?.code || e?.message).slice(0, 60)}`);
    out[label] = { err: String(e?.cause?.code || e?.message) };
    return '';
  }
}

function census(tag, text) {
  const fam = {};
  for (const [re, k] of [[/hubcloud/gi, 'hubcloud'], [/gdflix/gi, 'gdflix'], [/mnmcloud/gi, 'mnmcloud'], [/gofile/gi, 'gofile'], [/kmhd\.me/gi, 'kmhd'], [/links\.kmhd\.me\/play/gi, 'kmhd-play'], [/\bEP\s*\d|\bEpisode\s*\d/gi, 'EP-markers'], [/DOWNLOAD LINKS|Single Episodes? Link/i, 'download-section'], [/"post_content"/g, 'post_content-key']]) {
    const n = (text.match(re) || []).length; if (n) fam[k] = n;
  }
  console.log(`   [${tag}] ${JSON.stringify(fam)}`);
  out[tag + '_census'] = fam;
  return fam;
}

const UA154 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const KD = 'https://new.katdrama.my';
const KM = 'https://new.katmoviehd.top';

// ① the exact TV post prod matched
const post1 = await get('kd/game-of-thrones-hindi post', `${KD}/game-of-thrones-hindi/__data.json?x-sveltekit-invalidated=01`, UA154, KD + '/');
census('got-post', post1);
const pc1 = post1.match(/"post_content":"([\s\S]{0,600})/);
if (pc1) console.log('   post_content head:', pc1[1].slice(0, 400).replace(/\\u003c/g, '<').replace(/\\+/g, '').replace(/\s+/g, ' '));
await sleep(1500);

// ② TV base search — full items payload
const s2 = await get('kd search Breaking Bad (full)', `${KD}/__data.json?x-sveltekit-invalidated=01&q=Breaking%20Bad&page=1`, UA154, KD + '/');
const titles = [...s2.matchAll(/"(post_title|slug)":"([^"]{1,150})"/g)].map(m => [m[1], m[2]]);
const pairs = [];
for (let i = 0; i < titles.length; i++) if (titles[i][0] === 'post_title' && titles[i + 1]?.[0] === 'slug') pairs.push({ t: titles[i][1], slug: titles[i + 1][1] });
console.log('   search items:', JSON.stringify(pairs.slice(0, 15)));
out.kd_search_pairs = pairs.slice(0, 30);
census('kd-search', s2);
await sleep(1500);

// ③ movie base HTML post page (plain UA — data rungs challenged, root isn't)
const post3 = await get('km/inception HTML page', `${KM}/inception`, UA154, KM + '/');
census('inception-html', post3);
await sleep(1500);

// ④ stub reproduction: UA131 vs UA154 on the tv search
const s4 = await get('kd search UA131', `${KD}/__data.json?x-sveltekit-invalidated=01&q=Breaking%20Bad&page=1`, UA131, KD + '/');
console.log(`   UA131 bytes=${s4.length} head=${s4.slice(0, 120).replace(/\s+/g, ' ')}`);

fs.writeFileSync('/tmp/task415_kd_round2.json', JSON.stringify(out, null, 2));
console.log('written /tmp/task415_kd_round2.json');
