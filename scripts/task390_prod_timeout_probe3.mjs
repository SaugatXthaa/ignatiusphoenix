// Task 390 probe #3 — THE USER FLOW: configure → install → RE-CONFIGURE →
// does the addon behavior change on the very next /stream? (user: "configured
// timeout is not working for addon"). Distinct wall-time signatures per budget.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = { 'Content-Type': 'application/json', Origin: BASE };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sec = (s) => `${(s / 1000).toFixed(1)}s`;
const wall = async (url) => {
  const t0 = Date.now();
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await r.json(); } catch { /* empty */ }
  return { ms: Date.now() - t0, status: r.status, body };
};

const PW = `t390c-flow-${Date.now().toString(36)}-Px!9`;
let uuid = null;
try {
  // create account with 15s budget
  const mk = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: { sync_id: 't390c', max_timeout: 15 }, password: PW }) })).json();
  uuid = mk?.userUUID || null;
  if (!uuid) throw new Error('no uuid');
  console.log(`uuid=${uuid}`);
  await sleep(1000);

  // FRESH title, 15s budget (cold title caches)
  const a = await wall(`${BASE}/stremio/${uuid}/stream/movie/tt0107290.json`);
  console.log(`A 15s budget fresh title: wall=${sec(a.ms)} http=${a.status} streams=${a.body?.streams?.length}`);
  await sleep(12000);

  // RE-CONFIGURE the SAME account to 5s (the dashboard Save with existing UUID)
  const upd = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: { sync_id: 't390c', max_timeout: 5 }, password: PW, userUUID: uuid }) })).json();
  console.log(`re-save to 5s: http-ok=${upd?.success} msg=${upd?.message || JSON.stringify(upd).slice(0, 120)}`);
  await sleep(1500);

  // FRESH title #2, 5s budget — signature should DROP to ~5-7s
  const b = await wall(`${BASE}/stremio/${uuid}/stream/movie/tt0114369.json`);
  console.log(`B 5s budget fresh title:  wall=${sec(b.ms)} http=${b.status} streams=${b.body?.streams?.length}`);
  const passB = b.ms <= 9000;
  console.log(passB ? '  PASS auto-sync applied the new budget immediately' : '  FAIL the addon did NOT adopt the re-configured budget');
  await sleep(12000);

  // Same title again (warm) — should be instant
  const c = await wall(`${BASE}/stremio/${uuid}/stream/movie/tt0114369.json`);
  console.log(`C warm re-request: wall=${sec(c.ms)} streams=${c.body?.streams?.length}`);

  console.log(`\nVERDICT: ${passB ? 'CONFIG WORKS end-to-end (probe-class)' : 'CONFIG BROKEN — auto-sync not reaching the addon'}`);
} catch (e) {
  console.error('PROBE ERROR:', e.message);
} finally {
  if (uuid) {
    const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).catch(() => {});
    console.log(`cleanup: delete-user http=${del?.status}`);
  }
}
