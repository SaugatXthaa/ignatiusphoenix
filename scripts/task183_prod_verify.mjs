// Task 183 prod verify: v1.4.22 on production.
//  1. Endgame: the captcha'd pixeldrain card r1wpHyg5 must be GONE from
//     merged rounds (it shipped on every v1.4.21 round).
//  2. Inception moviesdrive: 4K intact (2160p GDrive + pixeldrain sibling),
//     GDrive range-proxy cards carry the '⚠️ no seek' tag, pixeldrain cards
//     (seekable) carry none.
//  3. Healthy pixeldrain class intact (no over-dropping) across rounds.
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
};

const get = async (path, timeout = 90000) => {
  const r = await fetch(PROD + path, { signal: AbortSignal.timeout(timeout) });
  return r.json();
};

// 1. Endgame captcha card dropped (two rounds — first may warm, second must hold)
let leaked = -1;
for (let round = 1; round <= 2; round++) {
  const j = await get('/stream/movie/tt4154796.json');
  leaked = (j.streams || []).filter(s => (s.url || '').includes('r1wpHyg5')).length;
  const pdTotal = (j.streams || []).filter(s => /pixeldrain/.test(s.url || '')).length;
  const total = (j.streams || []).length;
  console.log(`endgame round ${round}: r1wpHyg5 leaked=${leaked}, pixeldrain cards=${pdTotal}, total=${total}`);
  if (leaked === 0 && round === 1) break;
  await new Promise(r => setTimeout(r, 4000));
}
check("captcha'd pixeldrain card r1wpHyg5 dropped from prod rounds", leaked === 0);

// 2. Inception moviesdrive class
const j = await get('/stream/movie/tt1375666.json');
const md = (j.streams || []).filter(s => (s._src || '') === 'moviesdrivev2');
const gd = md.filter(s => /googleusercontent/.test(s.url || ''));
const pd = md.filter(s => /pixeldrain/.test(s.url || ''));
check('moviesdrivev2 cards present', md.length >= 4, `total=${md.length} gdrive=${gd.length} pixeldrain=${pd.length}`);
check('moviesdrive 4K intact (2160p class ships)', md.some(s => /2160|4K/i.test(s.name + s.title)));
check('GDrive cards carry the no-seek tag', gd.length > 0 && gd.every(s => /no seek/.test(s.title || '')));
check('pixeldrain siblings carry no tag (seekable)', pd.length > 0 && pd.every(s => !/no seek/.test(s.title || '')));

// 3. healthy pixeldrain class intact on prod (Inception census had 21 alive)
const pdAll = (j.streams || []).filter(s => /pixeldrain\.(dev|com)/.test(s.url || ''));
check('healthy pixeldrain class still ships (no over-drop)', pdAll.length >= 5, `count=${pdAll.length}`);

console.log(`\ntask183 prod verify: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
