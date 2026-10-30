#!/usr/bin/env node
// Task 244 — LOCAL e2e (self-booted, no DB): the Nuvio-compat + bare-vid +
// endpoint-advertisement contracts, exercised the way the user demanded —
// by TESTING, not guessing.
//   [1] nuvioweb-class install simulation: the URL must end with manifest.json
//       (their validator throws otherwise) and the stream base must derive by
//       popping the last path segment → streams resolve the version's own set.
//   [2] the BARE version-sid form (/<versionId>/stream/…) serves the version's
//       own snapshot via the owner map — never the all-on default.
//   [3] an unknown-owner bare version sid serves HONEST EMPTIES.
//   [4] legacy non-version bare sids keep the documented fail-open (compat).
//   [5] the manifest url field: version → its own base, account → account base,
//       generic → root.
//   [6] the request trace: manifest + stream stamps with the served card count
//       and app-vs-browser classification, exposed on /api/install-hints.
// Run: node scripts/task244_e2e.mjs   (boots its own server on :7270)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 7300 + Math.floor(Math.random() * 200); // random port — immune to zombies from crashed runs
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), "t244e2e-"));
const SYNC_FILE = join(WORKDIR, "sync.json");
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const U = `244e${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => a.length === 8 ? a + b : (a + "0").slice(0, 8) + b);
const SID = `u${U.replace(/-/g, "")}`;
const V_TEST = `v${Date.now().toString(36)}t${Math.random().toString(36).slice(2, 5)}`; // REAL client mint format

async function boot() {
  const child = spawn(process.execPath, ["src/index.js"], {
    env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, ADMIN_PANEL_DISABLE: "1" },
    stdio: "ignore",
  });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/sources.json`);
      if (r.ok) return child;
    } catch { /* not up yet */ }
    await new Promise((r2) => setTimeout(r2, 300));
  }
  child.kill("SIGKILL");
  throw new Error("server did not boot on " + PORT);
}

let child = await boot();
const ALL = (await (await fetch(`${BASE}/sources.json`)).json()).map((p) => p.id);
child.kill("SIGKILL");
await new Promise((r) => setTimeout(r, 500));

const mkCfg = (syncId, onIds) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}" };
  for (const id of ALL) cfg[`source_${id}`] = onIds.includes(id) ? "on" : "off";
  return cfg;
};
const ANIME3 = ["anikototv", "itachi", "reamime"].filter((s) => ALL.includes(s)).slice(0, 3);
const MOVIE = 'tt1375666'; // Inception — mainstream; anime sources must not serve it
const APP_UA = { 'User-Agent': 'Nuvio/1.2 (iOS; okhttp-style)' };
const BROWSER_UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/126 Safari/537.36' };

console.log("[1] seed: account (main = cinewave-only) + version Test (3 anime)");
writeFileSync(SYNC_FILE, JSON.stringify({
  savedAt: new Date().toISOString(),
  entries: [
    { sid: V_TEST, config: mkCfg(V_TEST, ANIME3), updatedAt: Date.now() - 30000 },
    { sid: SID, config: (() => { const c = mkCfg(SID, ["cinewave"]); c.local_versions = [{ id: V_TEST, label: "test", createdAt: new Date().toISOString(), config: mkCfg(V_TEST, ANIME3) }]; c.configVersion = Date.now() - 60000; return c; })(), updatedAt: Date.now() - 10000 },
  ],
}));
child = await boot();
// Harness guard: the booted server MUST carry our seed (a zombie from a
// crashed earlier run would answer on the port and poison every assertion).
// /debug/configsync TRUNCATES sids for display — probe the REAL data instead:
// GET /api/config/<sid> must echo OUR version's own sync_id.
{
  const probe = await (await fetch(`${BASE}/api/config/${V_TEST}`)).json().catch(() => null);
  if (!probe || !probe.config || probe.config.sync_id !== V_TEST) {
    console.error(`FATAL: the server on :${PORT} does not carry our seed (probe: ${JSON.stringify(probe).slice(0, 120)}) — a stale process is answering. Abort.`);
    child.kill('SIGKILL');
    process.exit(2);
  }
}

const manifest = async (path, headers) => await (await fetch(`${BASE}${path}`, { headers })).json();
const text = async (path) => await (await fetch(`${BASE}${path}`)).text();
const dbg = async (path, headers) => await (await fetch(`${BASE}${path}`, { headers })).json();
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith("source_") && (v === "on" || v === true)).length;

console.log("[2] nuvioweb-class install simulation (the user's app family)");
{
  const installUrl = `${BASE}/stremio/${U}-${V_TEST}/manifest.json`;
  // nuvioweb AddonContext.installAddon validator:
  t('install URL ends with manifest.json (nuvioweb validator accepts)', installUrl.endsWith('manifest.json'));
  const man = await manifest(`/stremio/${U}-${V_TEST}/manifest.json`);
  t('manifest id = community.phoenix.addon.<versionId>', man.id === `community.phoenix.addon.${V_TEST}`, man.id);
  // nuvioweb StreamDialog base derivation: pop the last path segment.
  const parts = installUrl.split('/'); parts.pop();
  const baseUrl = parts.join('/');
  t('derived stream base = the version base', baseUrl === `${BASE}/stremio/${U}-${V_TEST}`, baseUrl);
  const d = await dbg(`${baseUrl.replace(BASE, '')}/debug/stream?type=movie&id=${MOVIE}`);
  t('derived-base debug sourceCount = the version own set (3 anime)', Number(d.sourceCount) === ANIME3.length, String(d.sourceCount));
  // Nuvio RN-class (fork) derivation: manifest.url = installUrl minus manifest.json → getAddonBaseURL
  const rnUrl = installUrl.replace(/manifest\.json$/, '');
  t('RN-class derived base resolves identically', rnUrl.replace(/\/$/, '') === `${BASE}/stremio/${U}-${V_TEST}`);
}

console.log("[3] the manifest url field — the endpoint advertisement");
{
  // path-level compare: the server emits its own proto (https behind Render,
  // its localhost default here) — the PATH is the contract under test.
  const pathOf = (u) => { try { return new URL(u).pathname; } catch { return String(u); } };
  const manV = await manifest(`/stremio/${U}-${V_TEST}/manifest.json`);
  t('version manifest url = its own base', pathOf(manV.url) === `/stremio/${U}-${V_TEST}`, manV.url);
  t('version manifest name = PhoeniX test', manV.name === 'PhoeniX test', manV.name);
  const manA = await manifest(`/stremio/${U}/manifest.json`);
  t('account manifest url = the account base', pathOf(manA.url) === `/stremio/${U}`, manA.url);
  const manG = await manifest(`/manifest.json`);
  t('generic manifest url = the site root', pathOf(manG.url) === '/', manG.url);
}

console.log("[4] the BARE version-sid form (/<versionId>/stream/…) — the last fail-open hole");
{
  const d = await dbg(`/${V_TEST}/debug/stream?type=movie&id=${MOVIE}`);
  t('bare version sid debug sourceCount = 3 (own set, not 74)', Number(d.sourceCount) === ANIME3.length, String(d.sourceCount));
  const s = await (await fetch(`${BASE}/${V_TEST}/stream/movie/${MOVIE}.json`)).json();
  const blob = JSON.stringify(s.streams || []);
  t('bare version sid real stream: no cinewave leak', !blob.includes('CineWave'), `cards=${(s.streams || []).length}`);
  t('bare version sid real stream: 0 cards (anime sources skip Inception)', (s.streams || []).length === 0, `cards=${(s.streams || []).length}`);
}

console.log("[5] unknown-owner bare version sid → honest empties (never all-on)");
{
  const V_GHOST = `v${(Date.now() - 60000).toString(36)}g${Math.random().toString(36).slice(2, 5)}`;
  const s = await (await fetch(`${BASE}/${V_GHOST}/stream/movie/${MOVIE}.json`)).json();
  t('unknown-owner bare version sid serves 0 cards', (s.streams || []).length === 0, `cards=${(s.streams || []).length}`);
  const d = await dbg(`/${V_GHOST}/debug/stream?type=movie&id=${MOVIE}`);
  t('ghost debug: sourceCount 0 + the ghost flag', Number(d.sourceCount) === 0 && d.debug && d.debug.ghost === true, JSON.stringify(d.debug || {}));
}

console.log("[6] legacy compat: non-version bare sids keep the documented fail-open");
{
  const s = await (await fetch(`${BASE}/solo244x/stream/movie/${MOVIE}.json`)).json();
  t('non-version bare sid store miss = unconfigured legacy behavior', (s.streams || []).length > 0, `cards=${(s.streams || []).length}`);
}

console.log("[7] the request trace — who asked, what the server served");
{
  // the harness itself (ua "node") already stamped manifest+debug events via
  // sections [2]/[3]; now an APP-class diagnostic hit and a BROWSER hit:
  await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=${MOVIE}`, APP_UA);
  await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=${MOVIE}`, BROWSER_UA);
  const hints = await (await fetch(`${BASE}/api/install-hints/${U}`)).json();
  t('hints payload carries the trace object', hints.trace && typeof hints.trace === 'object', JSON.stringify(Object.keys(hints.trace || {})));
  const events = (hints.trace && hints.trace[V_TEST]) || [];
  t('the version trace recorded requests', Array.isArray(events) && events.length >= 3, `n=${events.length}`);
  const appEvents = events.filter((e) => e.app);
  t('the app-class request is classified app=true', appEvents.length >= 1, JSON.stringify(events.slice(-3)));
  t('the app event carries a served card count', appEvents.length >= 1 && Number.isFinite(appEvents[appEvents.length - 1].served), JSON.stringify(appEvents.slice(-1)));
  const browserEvents = events.filter((e) => !e.app && /Mozilla/.test(e.ua || ''));
  t('browser (dashboard) requests are traced app=false', browserEvents.length >= 1, JSON.stringify(events.slice(-3)));
  // main addon trace key
  await dbg(`/stremio/${U}/debug/stream?type=movie&id=${MOVIE}`, APP_UA);
  const hints3 = await (await fetch(`${BASE}/api/install-hints/${U}`)).json();
  t('main addon traced under the "main" key', Array.isArray((hints3.trace || {}).main) && ((hints3.trace || {}).main.length >= 1), JSON.stringify(Object.keys(hints3.trace || {})));
  // trace stays per-account
  const hintsOther = await (await fetch(`${BASE}/api/install-hints/244e0000-0000-4b33-8c44-d555e66677aa`)).json();
  t('another uuid sees an empty trace (per-account filter)', !hintsOther.trace || Object.keys(hintsOther.trace).length === 0, JSON.stringify(hintsOther.trace || {}));
}

console.log("[8] the ?r= query form STILL resolves (server ignores it — only the client stopped emitting it)");
{
  const man = await manifest(`/stremio/${U}-${V_TEST}/manifest.json?r=k244abc`);
  t('manifest with ?r= resolves the version identity', man.id === `community.phoenix.addon.${V_TEST}`, man.id);
  const d = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=${MOVIE}&r=k244abc`);
  t('stream with ?r= honors the whitelist', Number(d.sourceCount) === ANIME3.length, String(d.sourceCount));
}

console.log("[9] the configure shell still serves (install resilience)");
t('configure shell reachable', (await text('/configure/')).includes('<div id="root">'));

child.kill("SIGKILL");
try { rmSync(WORKDIR, { recursive: true, force: true }); } catch { /* tmp */ }
console.log(`\n  ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
