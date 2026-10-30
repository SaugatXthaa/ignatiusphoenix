// Task 415 — katdrama round 5 + toonworld4all domain fix:
//   ① movie-base root HTML (200 plain from sandbox) → embedded SvelteKit
//     payload → is the base alive, what posts does it carry?
//   ② one more post HTML attempt for CF-consistency
//   ③ toonworld4all.me (real domain from source) — direct + prod probes
import fs from 'node:fs';
const out = { at: new Date().toISOString() };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(label, url, referer) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*;q=0.8', ...(referer ? { Referer: referer } : {}) }, redirect: 'follow' });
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

// ① movie-base root HTML
const root = await get('kmhd root HTML', 'https://new.katmoviehd.top/');
const titles = [...root.matchAll(/"(post_title|slug)":"([^"]{1,150})"/g)].map(m => [m[1], m[2]]);
const pairs = [];
for (let i = 0; i < titles.length; i++) if (titles[i][0] === 'post_title' && titles[i + 1]?.[0] === 'slug') pairs.push({ t: titles[i][1], slug: titles[i + 1][1] });
console.log('   root payload post pairs:', pairs.length);
pairs.slice(0, 8).forEach(p => console.log(`     - ${p.slug} | ${p.t.slice(0, 90)}`));
out.root_pairs = pairs.slice(0, 20);
const dates = [...root.matchAll(/"(created)":"([^"]{1,40})"/g)].map(m => m[2]);
if (dates.length) console.log('   newest created dates:', dates.slice(0, 3).join(' , '));
out.root_dates = dates.slice(0, 5);

// ② one more post page (different slug) for CF consistency
if (pairs.length) {
  await sleep(1500);
  const slug = pairs[0].slug;
  await get(`kmhd /${slug} HTML`, `https://new.katmoviehd.top/${slug}`, 'https://new.katmoviehd.top/');
}

// ③ toonworld4all.me real domain
const tw = await get('toonworld4all.me root', 'https://toonworld4all.me/');
console.log('   tw4a root head:', tw.slice(0, 120).replace(/\s+/g, ' '));
await sleep(1500);
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const r = await fetch(`${PROD}/debug/source/toonworld4all?type=movie&id=tt1375666&wait=2`);
const j = await r.json().catch(() => null);
if (j) {
  console.log(`prod toonworld4all → ${j.count} cards`);
  (j.logs || []).slice(0, 6).forEach(l => console.log('   ' + l));
  out.prod_tw4a = { count: j.count, logs: (j.logs || []).slice(0, 8) };
}

fs.writeFileSync('/tmp/task415_round5.json', JSON.stringify(out, null, 2));
console.log('written /tmp/task415_round5.json');
