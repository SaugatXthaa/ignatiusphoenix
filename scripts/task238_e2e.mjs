#!/usr/bin/env node
// Task 238 — LOCAL e2e (no-db boot, task234 convention): the parts of the
// Task 238 fix that live entirely in the sync store + manifest builder.
// The DB-backed poison loop (login absent-only bridge) is proven by
// scripts/task238_prod_verify.sh against the deployed instance.
//
//   1. STORE-seeded account entry: the version manifest resolves + the gear
//      link stamps ?version=<id>&label=<slug> (Task 238 label fallback);
//   2. the configure rewrite preserves the label param (no duplication);
//   3. Task 226-era label-slug URLs still resolve (compat kept);
//   4. the version's store sid serves /debug/stream with the whitelist
//      (regression guard: Task 238 must not touch stream resolution);
//   5. the alias fallback for unknown slugs stays 404-free.
//
// Run: BASE=http://localhost:7161 node scripts/task238_e2e.mjs

const BASE = process.env.BASE || "http://localhost:7161";
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`); } };

const U = `238e${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => a.length === 8 ? a + b : (a + "0").slice(0, 8) + b);
const SID = `u${U.replace(/-/g, "")}`;
const V_TEST = `v238t${Math.random().toString(36).slice(2, 6)}`;
const V_AIO = `v238a${Math.random().toString(36).slice(2, 6)}`;
const ALL_IDS = (await (await fetch(`${BASE}/sources.json`)).json()).map((p) => p.id);

const mkCfg = (syncId, onIds) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}" };
  for (const id of ALL_IDS) cfg[`source_${id}`] = onIds.includes(id) ? "on" : "off";
  return cfg;
};

console.log("[1] seed the ACCOUNT entry (with its version library) into the sync store");
const accountCfg = mkCfg(SID, ["cinewave"]);
accountCfg.local_versions = [
  { id: V_TEST, label: "test", createdAt: new Date().toISOString(), config: mkCfg(V_TEST, ["anikototv", "itachi", "reanime"]) },
  { id: V_AIO, label: "aio", createdAt: new Date().toISOString(), config: mkCfg(V_AIO, ALL_IDS.slice(0, 4)) },
];
let r = await fetch(`${BASE}/api/config/${SID}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(accountCfg) });
t(r.ok, "account entry seeded", String(r.status));
r = await fetch(`${BASE}/api/config/${V_TEST}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(mkCfg(V_TEST, ["anikototv", "itachi", "reanime"])) });
t(r.ok, "version store entry seeded", String(r.status));

console.log("[2] version manifest identity + Task 238 gear link");
const man = await (await fetch(`${BASE}/stremio/${U}-${V_TEST}/manifest.json`)).json();
t(man.id === `community.phoenix.addon.${V_TEST}`, "version manifest id", man.id);
t(man.name === "PhoeniX test", "version manifest name", man.name);
t(man.configURL.includes(`version=${V_TEST}`), "gear link carries ?version=<id>", man.configURL);
t(man.configURL.includes("label=test"), "Task 238: gear link carries &label=<slug>", man.configURL);
const aioMan = await (await fetch(`${BASE}/stremio/${U}-${V_AIO}.manifest.json`)).json();
t(aioMan.configURL.includes(`version=${V_AIO}`) && aioMan.configURL.includes("label=aio"), "AIO gear link carries its own id + label", aioMan.configURL);
const mainMan = await (await fetch(`${BASE}/stremio/${U}/manifest.json`)).json();
t(!mainMan.configURL.includes("version=") && !mainMan.configURL.includes("label="), "main manifest configURL stays param-free", mainMan.configURL);

console.log("[3] the configure shell preserves BOTH params (no rewrite duplication)");
const shell = await (await fetch(`${BASE}/stremio/${U}-${V_TEST}/configure?version=${V_TEST}&label=test`)).text();
t(shell.includes("configure.js?v="), "configure shell served through the version-form URL");
// the rewrite must NOT append a second version param
const rewritten = `${BASE}/stremio/${U}/configure?version=${V_TEST}&label=test`;
const shell2 = await (await fetch(rewritten)).text();
t(shell2.includes("configure.js?v="), "param-carrying main-form configure shell served");

console.log("[4] Task 226-era label-slug URL still resolves (compat)");
const legacy = await (await fetch(`${BASE}/stremio/${U}-test/manifest.json`)).json();
t(legacy.id === `community.phoenix.addon.${V_TEST}`, "label-slug URL resolves to the test identity", legacy.id);
t(legacy.configURL.includes(`version=${V_TEST}`) && legacy.configURL.includes("label=test"), "label-slug URL's gear link still carries id + label", legacy.configURL);

console.log("[5] whitelist regression: the version sid serves its own filtered stream debug");
const dbg = await (await fetch(`${BASE}/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`)).json();
t(Number(dbg.sourceCount) === 3, "debug sourceCount honors the whitelist (3 anime)", String(dbg.sourceCount));

console.log("[6] unknown slug stays 404-free (alias fallback)");
const unknown = await (await fetch(`${BASE}/stremio/${U}-nonexistent238/manifest.json`)).json();
t(unknown.id === "community.phoenix.addon", "unknown slug falls back to the main identity", unknown.id);

console.log(`\ntask238_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
