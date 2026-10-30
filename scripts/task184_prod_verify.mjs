#!/usr/bin/env node
// Task 184 prod verify — v1.4.23 Spider-Man BND battery
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const ID = 'tt22084616';
const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function iso(src, id, wait = 4000) {
  const r = await fetch(`${BASE}/debug/source/${src}?type=movie&id=${id}&wait=${wait}`, { signal: AbortSignal.timeout(70000) });
  return r.json();
}

(async () => {
  // 1. isolated 4khdhub Spidey
  const k = await iso('4khdhub', ID);
  const kBlob = JSON.stringify(k.results || []);
  check('4khdhub Spidey isolated', (k.count || 0) >= 3, `count=${k.count}`);
  check('4khdhub Spidey 4K', /2160/i.test(kBlob), '2160p in cards');

  // 2. isolated moviesdrivev2 (R2)
  const md = await iso('moviesdrivev2', ID, 8000);
  const mdBlob = JSON.stringify(md.results || []);
  check('moviesdrive Spidey isolated', (md.count || 0) >= 2, `count=${md.count}`);
  check('moviesdrive R2-Direct cards', /cloudflarestorage/.test(mdBlob), mdBlob.includes('cloudflarestorage') ? 'R2 URL present' : 'no R2');

  // 3. isolated movieshuntv2
  const mh = await iso('movieshuntv2', ID);
  check('movieshunt Spidey isolated', (mh.count || 0) >= 1, `count=${mh.count}`);

  // 4. merged rounds
  const byRounds = [];
  for (let n = 1; n <= 2; n++) {
    const t0 = Date.now();
    const r = await fetch(`${BASE}/stream/movie/${ID}.json`, { signal: AbortSignal.timeout(90000) });
    const j = await r.json();
    const bySrc = {};
    let fourK = 0;
    for (const s of (j.streams || [])) {
      bySrc[s._src || 'x'] = (bySrc[s._src || 'x'] || 0) + 1;
      if (/2160|4k|remux/i.test(JSON.stringify(s).slice(0, 600))) fourK++;
    }
    byRounds.push({ total: (j.streams || []).length, srcs: Object.keys(bySrc).length, fourK, bySrc, ms: Date.now() - t0 });
    console.log(`merged R${n}: total=${byRounds[n-1].total} srcs=${byRounds[n-1].srcs} 4K=${fourK} @${(byRounds[n-1].ms/1000).toFixed(1)}s`);
    console.log('    srcs:', JSON.stringify(bySrc));
    if (n === 1) await sleep(8000);
  }
  const R = byRounds[1];
  check('merged Spidey scale', R.total >= 100, `total=${R.total}`);
  check('merged Spidey sources', R.srcs >= 14, `srcs=${R.srcs}`);
  check('merged Spidey 4K', R.fourK >= 5, `4K=${R.fourK}`);
  check('merged 4khdhub present', (R.bySrc['4khdhub'] || 0) >= 3, `4khdhub=${R.bySrc['4khdhub'] || 0}`);
  check('merged fourkhdhubone present', (R.bySrc['fourkhdhubone'] || 0) >= 3, `=${R.bySrc['fourkhdhubone'] || 0}`);
  check('merged moviesdrivev2 present', (R.bySrc['moviesdrivev2'] || 0) >= 2, `=${R.bySrc['moviesdrivev2'] || 0}`);
  check('merged movielinkbd present', (R.bySrc['movielinkbd'] || 0) >= 1, `=${R.bySrc['movielinkbd'] || 0} (fsldownload Task 182 hold)`);

  // 5. zxcstream Inception regression
  const zx = await iso('zxcstream', 'tt1375666');
  check('zxcstream Inception regression', (zx.count || 0) >= 1, `count=${zx.count}`);

  // 6. Inception merged regression
  const inc = await fetch(`${BASE}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(90000) });
  const incJ = await inc.json();
  const incSrcs = new Set((incJ.streams || []).map(s => s._src || 'x'));
  check('Inception merged regression', (incJ.streams || []).length >= 80 && incSrcs.size >= 18, `total=${(incJ.streams||[]).length} srcs=${incSrcs.size}`);

  // 7. movix (Wishonly claim surface) — honest zero or cards, no crash
  const mv = await iso('movix', 'tt1375666');
  check('movix probe no-crash', mv.count !== undefined, `count=${mv.count} (wishonly ids scarce upstream)`);

  const pass = results.filter(r => r.pass).length;
  console.log(`\n=== ${pass}/${results.length} PASS ===`);
  process.exit(pass === results.length ? 0 : 1);
})();
