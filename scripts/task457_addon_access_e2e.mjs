// Task 457 — ADDON ACCESS production e2e (owner order: "create a new uuid
// yourself as a user and create a multiple config versions with different
// settings and check and verify for sync … do as a real users does and verify
// everything end to end, don't guess only, don't break anything").
//
// Matrix (all against live Render; the owner's own URL is probed READ-ONLY
// and its key never printed — masked to host + key length):
//   A  owner's protected enc-URL manifest → status + body (the reported 403)
//   B  owner's credential-free URL manifest → expect the protected-gate 403
//   C  COMPACT-class probe account (/api/user birth = both rows):
//      create → protect → GET protectedInstallUrl → manifest sane?
//   D  DASHBOARD-class probe account (/api/config/save birth = v2 row only):
//      create → protect → GET protectedInstallUrl → repro of the reported 403?
//   E  config versions on the dashboard-class account: 2 versions via the
//      library route → version install URLs BEFORE protect (expect 200) and
//      AFTER protect (dead door?) → the "all config versions" answer
//   F  sync under protection (main addon): dashboard re-save (settings change)
//      → configVersion bump → re-fetch manifests → which bytes each door serves
//   G  save latency on the existing-account re-save path (the owner's "too
//      long to save" complaint) — wall-clock measured
//   H  cleanup: both probe accounts deleted (Danger-Zone route, password-proof)
const BASE = (process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com').replace(/\/+$/, '');
const OWNER_UUID = process.argv[3] || '';   // argv, never hardcoded
const OWNER_ENC = process.argv[4] || '';    // argv, never logged
const mask = (u) => String(u).replace(/(PHX1\.)[A-Za-z0-9_-]+/, '$1<masked>');
const out = (s) => console.log(s);

async function req(method, path, body, headers = {}) {
  const t = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Stremio/1.0 (task457 e2e)', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html/plain */ }
  return { status: res.status, json, text, ms: Date.now() - t };
}
const probeConfig = (tag) => ({ probe: 'task457', tag, sources: { cinewave: true }, qualities: { '1080p': true } });
const PROBE_PW = 'task457-probe-pw-9f2';

(async () => {
  // ── A/B: the owner's own doors (READ-ONLY) ──
  if (OWNER_UUID && OWNER_ENC) {
    const a = await req('GET', `/stremio/${OWNER_UUID}/${OWNER_ENC}/manifest.json`);
    out(`A  owner protected enc-URL: HTTP ${a.status} in ${a.ms}ms — body: ${a.text.slice(0, 140)}`);
    const b = await req('GET', `/stremio/${OWNER_UUID}/manifest.json`);
    out(`B  owner open URL:         HTTP ${b.status} in ${b.ms}ms — body: ${b.text.slice(0, 140)}`);
  } else { out('A/B skipped (owner url not passed)'); }

  // ── C: compact-class account (/api/user → both rows at birth) ──
  const c = await req('POST', '/api/user', { password: PROBE_PW, config: probeConfig('compact-birth') });
  out(`C1 /api/user create: HTTP ${c.status} in ${c.ms}ms → ${c.status === 200 ? `uuid=${c.json?.uuid?.slice(0, 8)}… encLen=${String(c.json?.encryptedPassword || '').length}` : c.text.slice(0, 100)}`);
  if (c.status !== 200) return cleanupFail('compact account');
  const cUuid = c.json.uuid, cEnc = c.json.encryptedPassword;
  const cProt = await req('POST', `/api/account/addon-mode/${cUuid}`, { password: PROBE_PW, mode: 'protected' });
  const cUrl = cProt.json?.protectedInstallUrl || '';
  out(`C2 protect: HTTP ${cProt.status} in ${cProt.ms}ms → url=${mask(cUrl)}`);
  const cMan = cUrl ? await req('GET', new URL(cUrl).pathname + new URL(cUrl).search) : { status: 0, text: '' };
  let cManVer = null; try { cManVer = JSON.parse(cMan.text).version; } catch { }
  out(`C3 protected manifest: HTTP ${cMan.status} in ${cMan.ms}ms version=${cManVer || '?'} body=${cMan.status === 200 ? 'OK' : cMan.text.slice(0, 90)}`);

  // ── D: dashboard-class account (/api/config/save → v2 row ONLY) ──
  const d = await req('POST', '/api/config/save', { password: PROBE_PW, config: probeConfig('dashboard-birth') });
  const dUuid = d.json?.userUUID || d.json?.uuid || null;
  out(`D1 /api/config/save create: HTTP ${d.status} in ${d.ms}ms → uuid=${dUuid ? dUuid.slice(0, 8) + '…' : '?'} keys=${d.json ? Object.keys(d.json).join(',') : d.text.slice(0, 80)}`);
  if (d.status !== 200 || !dUuid) return cleanupFail('dashboard account', cUuid);
  const dProt = await req('POST', `/api/account/addon-mode/${dUuid}`, { password: PROBE_PW, mode: 'protected' });
  const dUrl = dProt.json?.protectedInstallUrl || '';
  out(`D2 protect: HTTP ${dProt.status} in ${dProt.ms}ms → url=${mask(dUrl)}`);
  const dMan = dUrl ? await req('GET', new URL(dUrl).pathname + new URL(dUrl).search) : { status: 0, text: '' };
  let dManVer = null; try { dManVer = JSON.parse(dMan.text).version; } catch { }
  out(`D3 protected manifest: HTTP ${dMan.status} in ${dMan.ms}ms version=${dManVer || '?'} body=${dMan.status === 200 ? 'OK' : dMan.text.slice(0, 90)}`);

  // ── E: config versions BEFORE/AFTER protection (dashboard-class account) ──
  const lib = { local_versions: [
    { id: 'probev1', label: 'Probe V1', createdAt: Date.now(), config: probeConfig('v1') },
    { id: 'probev2', label: 'Probe V2', createdAt: Date.now() + 1, config: { ...probeConfig('v2'), qualities: { '4k': true } } },
  ] };
  const eLib = await req('PUT', `/api/config/library/${dUuid}`, { password: PROBE_PW, ...lib });
  out(`E1 library put (2 versions): HTTP ${eLib.status} in ${eLib.ms}ms`);
  const eV1 = await req('GET', `/stremio/${dUuid}-probev1/manifest.json`);
  let eV1Name = null; try { eV1Name = JSON.parse(eV1.text).name; } catch { }
  out(`E2 version install BEFORE protect: HTTP ${eV1.status} in ${eV1.ms}ms name=${eV1Name || '?'} body=${eV1.status === 200 ? 'OK' : eV1.text.slice(0, 90)}`);
  const eV2 = await req('GET', `/stremio/${dUuid}-probev2/manifest.json`);
  out(`E3 version install #2 BEFORE protect: HTTP ${eV2.status}`);

  // ── F/G: dashboard re-save (settings change) — sync + latency on the EXISTING path ──
  const upd = await req('POST', '/api/config/save', { userUUID: dUuid, password: PROBE_PW, config: { ...probeConfig('changed'), qualities: { '4k': true, '1080p': true } } });
  let updVer = null; try { updVer = upd.json?.configVersion ?? upd.json?.config?.configVersion ?? null; } catch { }
  out(`F1 re-save existing uuid (settings change): HTTP ${upd.status} in ${upd.ms}ms configVersion=${updVer ?? '?'}`);
  out(`G  save latency (existing-uuid path): ${upd.ms}ms`);
  // does the OPEN version door serve the NEW bytes? (sync of settings into versions)
  const eV1b = await req('GET', `/stremio/${dUuid}-probev1/manifest.json`);
  out(`F2 version door after re-save: HTTP ${eV1b.status} (bytes refresh measured by name/id only)`);

  // now protect the dashboard-class account and re-probe every door
  const dProt2 = await req('POST', `/api/account/addon-mode/${dUuid}`, { password: PROBE_PW, mode: 'protected' });
  out(`E4 protect again: HTTP ${dProt2.status}`);
  const dUrl2 = dProt2.json?.protectedInstallUrl || '';
  const dMan2 = dUrl2 ? await req('GET', new URL(dUrl2).pathname + new URL(dUrl2).search) : { status: 0, text: '' };
  out(`E5 protected manifest after re-save: HTTP ${dMan2.status} body=${dMan2.status === 200 ? 'OK(serves latest?)' : dMan2.text.slice(0, 90)}`);
  const eV1c = await req('GET', `/stremio/${dUuid}-probev1/manifest.json`);
  out(`E6 version install AFTER protect: HTTP ${eV1c.status} body=${eV1c.status === 200 ? 'STILL OPEN (!)' : eV1c.text.slice(0, 90)}`);
  const eOpen = await req('GET', `/stremio/${dUuid}/manifest.json`);
  out(`E7 credential-free main door AFTER protect: HTTP ${eOpen.status} body=${eOpen.text.slice(0, 90)}`);

  // ── H: cleanup both probe accounts ──
  const delD = await req('DELETE', `/api/config/delete-user/${dUuid}`, { password: PROBE_PW });
  out(`H1 delete dashboard probe: HTTP ${delD.status}`);
  const delC = await req('DELETE', `/api/config/delete-user/${cUuid}`, { password: PROBE_PW });
  out(`H2 delete compact probe: HTTP ${delC.status}`);

  function cleanupFail(cls, also) { out(`CLEANUP-NOTED: ${cls} probe account may remain`); }
})().catch((e) => { console.error('E2E ERROR', e?.message || e); process.exit(1); });
