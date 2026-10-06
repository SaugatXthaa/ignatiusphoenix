// Task 124 — PROD VERIFY against https://ignatiusphoenix-5zrn.onrender.com
import { createHash } from 'crypto';
import zlib from 'zlib';

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const SID = 'pv' + Date.now().toString(36) + 'zz';
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) pass += 1;
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 260) }); }
}
const enc = (obj) => 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify(obj))).toString('hex');

// 1. sync store API live
const cfg = {
  sync_id: SID,
  res_2160: 'on', res_1080: 'on',
  formatter_name: 'PV124 · {stream.title} · {addon.name}',
  formatter_description: 'PV124-DESC · {addon.name}',
};
const p = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
const pj = await p.json().catch(() => ({}));
t('P1 POST /api/config works on prod', p.ok && pj.ok === true, `${p.status} ${JSON.stringify(pj).slice(0, 120)}`);
const g = await fetch(`${BASE}/api/config/${SID}`);
const gj = await g.json().catch(() => ({}));
t('P2 GET /api/config returns config', g.ok && gj.config?.formatter_name === cfg.formatter_name, `${g.status}`);

// 2. synced manifest marker
// Task 200 update: Task 130 made manifests BYTE-STABLE (the description no
// longer carries a live config fingerprint — that killed the reinstall nag).
// The stable description IS the contract now.
const seg = enc({ sync_id: SID, formatter_name: 'BOOT-OLD' });
const man = await (await fetch(`${BASE}/${seg}/manifest.json`)).json();
t('P3 manifest description byte-stable (Task 130)', man.description === 'Stream movies, series and anime in HD.', man.description);

// 3. stream round — formatter from the store, {addon.name} = source, {stream.title} clean
const segF = enc({ sync_id: SID, formatter_name: cfg.formatter_name, formatter_description: cfg.formatter_description });
const r = await fetch(`${BASE}/${segF}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(120000) });
const rj = await r.json().catch(() => ({ streams: [] }));
const cards = rj.streams || [];
t('P4 stream returns cards', cards.length > 0, `n=${cards.length}`);
const pv = cards.filter((c) => String(c.name).startsWith('PV124 ·'));
t('P5 store formatter adopted (sync wins)', pv.length > 0, `pv=${pv.length} total=${cards.length}`);
const cleanTitle = pv.filter((c) => /^PV124 · [^·]+ · [^·]+ · (4K|1080p|720p|480p|1440p|2160p)/.test(c.name) || /PV124 · [A-Za-z0-9.]+ ·/.test(c.name));
// Task 200 update: Task 125's USER CONTRACT (memory.md §30) defines
// {addon.name} as THIS addon's display name ("PhoeniX") — the upstream source
// label moved to {stream.source}. The old assertion ("= source label, not
// PhoeniX") predates the contract and asserted the inverted semantics.
t('P6 {addon.name} = addon display name (Task 125 contract)', pv.length === 0 || pv.some((c) => /PV124 · .*· PhoeniX/.test(c.name)), pv.slice(0, 3).map((c) => c.name).join(' | '));
const junky = pv.filter((c) => /\b(dv|hevc|h\.?264|x26[45]|mkv|hdhub4u|webdl|bluray)\b/i.test(String(c.name).split('·')[1] || ''));
t('P7 {stream.title} clean (no codec/site junk)', junky.length === 0, junky.slice(0, 3).map((c) => c.name).join(' | '));

// 4. live re-sync: change ONLY the store, same URL → behavior changes
const cfg2 = { ...cfg, formatter_name: 'PVSYNC124 · {stream.title}' };
await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg2) });
const r2 = await fetch(`${BASE}/${segF}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(120000) });
const r2j = await r2.json().catch(() => ({ streams: [] }));
const cards2 = r2j.streams || [];
const synced = cards2.filter((c) => String(c.name).startsWith('PVSYNC124 ·'));
t('P8 SAME URL picks up re-configured store (auto-sync)', cards2.length === 0 || synced.length > 0, `synced=${synced.length} total=${cards2.length}`);

// 5. legacy install unchanged (no sync_id → no markers)
const legacySeg = enc({ formatter_name: 'LEG124 · {stream.title}' });
const manL = await (await fetch(`${BASE}/${legacySeg}/manifest.json`)).json();
t('P9 legacy manifest has no sync marker', !manL.description.includes('live-sync') && !manL.description.includes('store miss'), manL.description);

// 6. default {stream.title} path — unformatted cards also clean (native builder)
const r3 = await fetch(`${BASE}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(120000) });
const r3j = await r3.json().catch(() => ({ streams: [] }));
const cards3 = r3j.streams || [];
const badTitles = cards3.filter((c) => /\.(dv|hevc|mkv)\b|\bhdhub4u\b/i.test(String(c.title).split('\n')[0] || ''));
t('P10 native cards clean titles', cards3.length === 0 || badTitles.length === 0, badTitles.slice(0, 2).map((c) => c.title).join(' | '));

console.log(`task124_prod_verify: ${pass} pass / ${fail} fail`);
for (const f of failures) console.log('  FAIL', f.name, '→', f.got);
process.exit(fail ? 1 : 0);
