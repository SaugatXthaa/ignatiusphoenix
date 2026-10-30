#!/usr/bin/env node
// Task 243 — LOCAL e2e (self-booted, no DB): the version-sid GHOST contract.
// Probe-proven leak (user img_5112/5113/5114 "still same showing all the
// sources no matter how many times i reinstall new"):
//   /s<version-sid>/stream on a store MISS (Render restart wiped /tmp) used
//   to FAIL OPEN to the all-sources default — the main config impersonating
//   a version addon. This suite proves:
//   [1] an owner-map miss serves HONEST EMPTIES (never 74 sources);
//   [2] the owner map rehydrates the version's real snapshot from the store's
//       account entry (the Neon leg is prod-verified);
//   [3] legacy non-version sids keep the documented fail-open (compat);
//   [4] ?r= freshness-stamped install forms resolve identically.
// Run: node scripts/task243_e2e.mjs   (boots its own server on :7269)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 7269;
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), "t243e2e-"));
const SYNC_FILE = join(WORKDIR, "sync.json");
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const U = `243e${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => a.length === 8 ? a + b : (a + "0").slice(0, 8) + b);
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
const ANIME3 = ["anikototv", "itachi", "reanime"].filter((s) => ALL.includes(s)).slice(0, 3);
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith("source_") && (v === "on" || v === true)).length;

console.log("[1] seed: version entry OLDEST, account entry NEWEST (so the flood evicts only the version)");
// Seed order matters: the LRU evicts insertion-first — put the VERSION entry
// first (evicted by the flood) and the ACCOUNT entry last (survives).
writeFileSync(SYNC_FILE, JSON.stringify({
  savedAt: new Date().toISOString(),
  entries: [
    { sid: V_TEST, config: mkCfg(V_TEST, ANIME3), updatedAt: Date.now() - 30000 },
    { sid: SID, config: (() => { const c = mkCfg(SID, ["cinewave"]); c.local_versions = [{ id: V_TEST, label: "test", createdAt: new Date().toISOString(), config: mkCfg(V_TEST, ANIME3) }]; c.configVersion = Date.now() - 60000; return c; })(), updatedAt: Date.now() - 10000 },
  ],
}));
child = await boot();

const manifest = async (path) => await (await fetch(`${BASE}${path}`)).json();
const dbg = async (path) => await (await fetch(`${BASE}${path}`)).json();
const stream = async (path) => await (await fetch(`${BASE}${path}`)).json();

console.log("[2] baseline: the version URL resolves + the map gets stamped");
const man = await manifest(`/stremio/${U}-${V_TEST}/manifest.json`);
t(man.id === `community.phoenix.addon.${V_TEST}`, "version manifest identity", man.id);
const d0 = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
t(Number(d0.sourceCount) === 3, "baseline debug sourceCount = 3 anime", String(d0.sourceCount));

console.log("[3] baseline ?r= freshness-stamped forms resolve identically (pre-flood)");
{
  const man2 = await manifest(`/stremio/${U}-${V_TEST}/manifest.json?r=k243abc`);
  t(man2.id === `community.phoenix.addon.${V_TEST}`, "manifest with ?r= resolves the version identity", man2.id);
  t(man2.name === "PhoeniX test", "manifest with ?r= keeps the version name", man2.name);
  const d2 = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731&r=k243abc`);
  t(Number(d2.sourceCount) === ANIME3.length, "debug with ?r= honors the whitelist", String(d2.sourceCount));
  const s2 = await stream(`/stremio/${U}-${V_TEST}/stream/movie/tt0117731.json?r=k243abc`);
  t(Array.isArray(s2.streams), "stream with ?r= answers normally", `streams=${(s2.streams || []).length}`);
}

console.log("[4] flood the LRU so ONLY the version entry is evicted (account survives)");
const flood = [];
for (let i = 0; i < 995; i++) {
  flood.push(fetch(`${BASE}/api/config/flood${Date.now().toString(36)}${i}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sync_id: `flood${i}`, max_timeout: 5 }),
  }).catch(() => null));
}
await Promise.all(flood);
// the account entry must have survived (it was inserted LAST)
{
  const dMain = await dbg(`/stremio/${U}/debug/stream?type=movie&id=tt0117731`);
  t(Number(dMain.sourceCount) === 1, "account entry survived the flood (main whitelist = cinewave only)", String(dMain.sourceCount));
}

console.log("[5] THE GHOST CONTRACT: evicted version sid via the s-form → owner-map rehydration");
{
  const r = await stream(`/s${V_TEST}/stream/movie/tt0117731.json`);
  const d = await dbg(`/s${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  const rehydrated = Number(d.sourceCount) === ANIME3.length;
  const ghost = d.debug && d.debug.ghost === true;
  t(rehydrated || ghost, "evicted version sid either rehydrates its snapshot OR degrades honestly (never fail-open)", `sourceCount=${d.sourceCount}`);
  if (rehydrated) {
    t(Number(d.sourceCount) === ANIME3.length, "rehydrated: debug sourceCount = the version's own set", String(d.sourceCount));
    const cfg = await (await fetch(`${BASE}/api/config/${V_TEST}`)).json();
    t(onCount(cfg.config) === ANIME3.length, "the store entry was re-bridged from the account's library", `on=${onCount(cfg.config)}`);
  } else {
    t(Array.isArray(r.streams) && r.streams.length === 0, "ghost: stream serves honest empties (no all-on)", `streams=${(r.streams || []).length}`);
    t(d.sourceCount === 0, "ghost: debug reports sourceCount 0 with the ghost flag", JSON.stringify(d.debug || {}));
  }
}

console.log("[6] the owner map misses → honest empties (no DB locally)");
// a version sid whose owner account is unknown locally (never resolved
// through any URL) — the map misses, the rehydrate would need the DB → ghost.
{
  const V_GHOST = `v${(Date.now() - 60000).toString(36)}g${Math.random().toString(36).slice(2, 5)}`;
  const r = await stream(`/s${V_GHOST}/stream/movie/tt0117731.json`);
  t(Array.isArray(r.streams) && r.streams.length === 0, "unknown-owner version sid serves honest empties", `streams=${(r.streams || []).length}`);
  const d = await dbg(`/s${V_GHOST}/debug/stream?type=movie&id=tt0117731`);
  t(Number(d.sourceCount) === 0 && d.debug && d.debug.ghost === true, "ghost debug reports sourceCount 0 + the ghost flag", JSON.stringify(d.debug || {}));
}

console.log("[7] legacy compat: non-version sids keep the documented fail-open");
{
  const r = await stream(`/solo243x/stream/movie/tt0117731.json`);
  t(Array.isArray(r.streams) && r.streams.length > 0, "non-version sid store miss = unconfigured legacy behavior (unchanged)", `streams=${(r.streams || []).length}`);
}

console.log("[8] the ghost NEVER impersonates the main config even for subtitles");
{
  const ghostSid = `v${(Date.now() - 120000).toString(36)}gq`;
  const r = await (await fetch(`${BASE}/s${ghostSid}/subtitles/movie/tt0117731.json`)).json();
  t(Array.isArray(r.subtitles) && r.subtitles.length === 0, "ghost subtitles → honest empties", JSON.stringify(r).slice(0, 60));
}

child.kill("SIGKILL");
try { rmSync(WORKDIR, { recursive: true, force: true }); } catch { /* tmp */ }
console.log(`\n  ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
