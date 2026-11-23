// Task 616: bisect WHICH filter group drops vivarium on the owner's exact config.
// Uses the replica account (0600 creds, never echoed). Each step: save a config
// variant via PUT /api/config/update/:uuid, hit Frieren R1-R2, count vivarium.
import { readFileSync } from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const creds = JSON.parse(readFileSync('/home/z/my-project/.secrets/task616_replica.json', 'utf8'));
const UUID = creds.uuid;
const exported = JSON.parse(readFileSync('/home/z/my-project/upload/phoenix-config-2026-11-23.json', 'utf8'));
const BASECFG = { ...exported.config };

async function saveConfig(cfg, label) {
  const res = await fetch(`${BASE}/api/config/update/${UUID}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: creds.password, config: cfg }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await res.json().catch(() => ({}));
  console.log(`save ${label}: HTTP ${res.status} ok=${j.ok ?? '?'}`);
  return res.ok;
}

async function frieren(label) {
  let viv = 0, kad = 0, total = 0, sources = 0;
  for (let i = 1; i <= 2; i++) {
    const res = await fetch(`${BASE}/stremio/${UUID}/stream/series/tmdb:209867:1:1.json?_b=${label}-${Date.now()}-${i}`, { signal: AbortSignal.timeout(75000) });
    const txt = await res.text();
    let j = null; try { j = JSON.parse(txt); } catch { console.log(`  (round ${i}: non-JSON ${res.status} — retrying next round)`); continue; }
    const streams = j.streams || [];
    total = Math.max(total, streams.length);
    sources = Math.max(sources, new Set(streams.map(s => /Source ([A-Za-z0-9]+)/.exec(String(s.title || ''))?.[1] || '')).size);
    for (const s of streams) {
      const t = String(s.title || '');
      if (/vivarium/i.test(t)) viv++;
      if (/kadar/i.test(t)) kad++;
    }
    await new Promise(r => setTimeout(r, 1500));
  }
  console.log(`${label}: vivarium=${viv} kadar=${kad} (maxTotal=${total} maxSources=${sources})`);
  return { viv, kad };
}

(async () => {
  // Step 0: baseline (the exact owner config) — reproduce the drop.
  await saveConfig(BASECFG, 'baseline');
  await frieren('baseline');

  // Step 1: resolution group OFF (strip all res_* keys).
  const noRes = { ...BASECFG };
  for (const k of Object.keys(noRes)) if (/^res_/.test(k)) delete noRes[k];
  await saveConfig(noRes, 'no-res-group');
  await frieren('no-res-group');

  // Step 2: res group back + stype group OFF.
  const noStype = { ...BASECFG };
  for (const k of Object.keys(noStype)) if (/^stype_/.test(k)) delete noStype[k];
  await saveConfig(noStype, 'no-stype-group');
  await frieren('no-stype-group');

  // Step 3: stype back + vcodec group OFF.
  const noVc = { ...BASECFG };
  for (const k of Object.keys(noVc)) if (/^vcodec_/.test(k)) delete noVc[k];
  await saveConfig(noVc, 'no-vcodec-group');
  await frieren('no-vcodec-group');

  // Step 4: vcodec back + hdr group OFF.
  const noHdr = { ...BASECFG };
  for (const k of Object.keys(noHdr)) if (/^hdr_/.test(k)) delete noHdr[k];
  await saveConfig(noHdr, 'no-hdr-group');
  await frieren('no-hdr-group');

  // Restore the owner's exact config on the replica.
  await saveConfig(BASECFG, 'restore-baseline');
})();
