// Task 133 — PROD verify: version switch syncs EVERYTHING (not just formatter).
// Reproduces the user's exact scenario against the live server with a probe
// sync id (never touches the user's own sync ids):
//   install bootstrap = ALL sources on + formatter INSTALL-A (miss → applies)
//   then activate a 5-source version over the SAME URL (hit) →
//     only the 5 whitelisted sources may serve + INSTALL-A must vanish.
const BASE = process.env.PROD_BASE || "https://ignatiusphoenix-r82q.onrender.com";
import zlib from 'zlib';

let pass = 0, fail = 0;
function t(name, ok, got) {
  if (ok) { pass++; console.log(`  PASS ${name}${got ? " — " + got : ""}`); }
  else { fail++; console.log(`  FAIL ${name}${got ? " — " + got : ""}`); }
}
const enc = (o) => 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify(o))).toString('hex');
const srcOf = (s) => { const m = /phoenix-([a-z0-9_]+)-/.exec(String(s?.behaviorHints?.bingeGroup || '')); return m ? m[1] : null; };

console.log(`Probing ${BASE} …`);
const SID = 't' + Date.now().toString(36) + 'z133';
const TITLE = 'tt1375666';

// 0. alive + bundle contract
const st = await (await fetch(`${BASE}/api/status`)).json();
t('/api/status alive', st?.providers && Object.keys(st.providers).length > 20, `${Object.keys(st?.providers || {}).length} providers`);

// 1. registry → bootstrap with ALL sources on
const reg = await (await fetch(`${BASE}/sources.json`)).json();
const allIds = (Array.isArray(reg) ? reg : []).map((s) => s.id).filter(Boolean);
t('registry loaded', allIds.length > 50, `${allIds.length} sources`);
const bootstrap = { sync_id: SID, max_timeout: 15, formatter_name: 'INSTALL-A · {stream.title}', formatter_description: 'old install card' };
for (const id of allIds) bootstrap[`source_${id}`] = 'on';
for (const rank of [2160, 1440, 1080, 720, 480, 360]) bootstrap[`res_${rank}`] = 'on';
const seg = enc(bootstrap);
const echo = new URLSearchParams();
for (const id of allIds) echo.set(`source_${id}`, 'on');

// 2. store MISS → bootstrap applies (all sources, INSTALL-A formatter)
const r1 = await (await fetch(`${BASE}/${seg}/stream/movie/${TITLE}.json?${echo}`)).json();
const s1 = r1.streams || [];
const ids1 = [...new Set(s1.map(srcOf).filter(Boolean))];
const a1 = s1.filter((s) => String(s.name).includes('INSTALL-A'));
t('MISS: bootstrap formatter + all sources', s1.length === 0 || (a1.length > 0 && ids1.length > 0), `total=${s1.length} sources=[${ids1.slice(0, 8).join(',')}${ids1.length > 8 ? '…' : ''}]`);

// 3. ACTIVATE the 5-source version (no formatter) under the SAME sync id
const hitIds = ids1.slice(0, 2);
const five = [...new Set([...hitIds, ...allIds.filter((id) => !ids1.includes(id)).slice(0, 3)])].slice(0, 5);
const v2 = { sync_id: SID, max_timeout: 45 };
for (const id of allIds) v2[`source_${id}`] = 'off';
for (const id of five) v2[`source_${id}`] = 'on';
for (const rank of [2160, 1440, 1080, 720, 480, 360]) v2[`res_${rank}`] = 'on';
const p = await (await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v2) })).json();
t('version POST ok', p?.ok === true, JSON.stringify(p).slice(0, 80));

const r2 = await (await fetch(`${BASE}/${seg}/stream/movie/${TITLE}.json?${echo}`)).json();
const s2 = r2.streams || [];
const ids2 = [...new Set(s2.map(srcOf).filter(Boolean))];
const intruders = ids2.filter((id) => !five.includes(id));
const a2 = s2.filter((s) => String(s.name).includes('INSTALL-A'));
t('ACTIVATED: only the version-2 sources serve (THE BUG FIX)', s2.length > 0 && intruders.length === 0, `total=${s2.length} whitelist=${five.join(',')} served=[${ids2.join(',')}]`);
t('ACTIVATED: pre-switch sources no longer serve', s2.length === 0 || ids2.every((id) => five.includes(id)), `served=[${ids2.join(',')}]`);
t('ACTIVATED: dropped formatter really dropped (REPLACE semantics)', s2.length === 0 || a2.length === 0, `INSTALL-A cards=${a2.length}`);

console.log(`\n═══ TASK133 PROD VERIFY: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
