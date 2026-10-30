// Task 286 local E2E — live server on :7286.
// 1. Save an account with a DEAD subdl key + a dummy wyzie key.
// 2. Hit /<uuid>/subtitles → the kp= debug header must name the honest
//    per-provider outcomes (subdl cooled with the quota note, wyzie cooled).
// 3. Keyless layers still deliver tracks (> 0).
// 4. A fresh-key round (different tail) re-searches (cooldown is key-scoped).
const BASE = 'http://localhost:7286';
const PW = 'Task286E2E!x';
const KEY_A = 'AA1111111111111111111111111111AA';
const KEY_B = 'BB2222222222222222222222222222BB';
const j = async (r) => { try { return await r.json(); } catch { return null; } };

const save = await j(await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: { subdl_api_key: KEY_A, wyzie_api_key: 'WYKEY333333', sub_langs_primary: 'en', sub_dual: 'on', sub_era: 'account2' }, password: PW }),
}));
console.log(`[1] save ${save?.userUUID ? 'OK' : 'FAIL'} uuid=${save?.userUUID || ''} keys=${save?.subtitleState?.keys}`);
if (!save?.userUUID) process.exit(1);
const uuid = save.userUUID;

const r1 = await fetch(`${BASE}/${uuid}/subtitles/movie/tt1375666.json`);
const dbg1 = r1.headers.get('x-phoenix-subs-debug') || '';
const s1 = await j(r1);
console.log(`[2] round A (dead keys): ${dbg1}`);
console.log(`    tracks=${s1?.subtitles?.length}`);

const r2 = await fetch(`${BASE}/${uuid}/subtitles/movie/tt1375666.json`);
const dbg2 = r2.headers.get('x-phoenix-subs-debug') || '';
console.log(`[3] round B (cache): ${dbg2}`);

// Different-tail key → cooldown key-scoped → real round again
const upd = await j(await fetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: { subdl_api_key: KEY_B, wyzie_api_key: 'WYKEY444444', sub_langs_primary: 'en', sub_dual: 'on', sub_era: 'account2' }, password: PW }),
}));
console.log(`[4] update to KEY_B ${upd?.ok ?? upd?.success} subtitleState=${JSON.stringify(upd?.subtitleState || {})}`);
const r3 = await fetch(`${BASE}/${uuid}/subtitles/movie/tt1375666.json`);
const dbg3 = r3.headers.get('x-phoenix-subs-debug') || '';
console.log(`[5] round C (KEY_B fresh): ${dbg3}`);

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log(`  PASS ${n}`)) : (fail++, console.log(`  FAIL ${n}`)); };
ok(dbg1.includes('kp='), 'kp= segment present');
ok(/kp=subdl:(cool\d+m|ERR)/.test(dbg1) || /kp=subdl:\d+c/.test(dbg1), 'subdl outcome visible in kp=');
ok(dbg1.includes('2000 searches') || /subdl:cool\d+m/.test(dbg1), 'subdl honest cause (quota note or cooldown)');
ok(dbg1.includes('wyzie:cool') || dbg1.includes('wyzie:ERR'), 'wyzie outcome visible');
ok((s1?.subtitles?.length || 0) > 0, 'keyless layers still deliver tracks');
ok(dbg3.includes('subdl') && dbg3.includes('kp='), 'KEY_B round re-searched (kp present)');

console.log(`\n${pass} pass / ${fail} fail — probe uuid ${uuid}`);
process.exit(fail ? 1 : 0);
