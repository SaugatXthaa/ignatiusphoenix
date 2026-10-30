#!/usr/bin/env node
// Task 238 — minimal probe: WHERE do the version snapshot source keys go?
// save → immediate load → dump library.test keys.

const BASE = process.env.BASE || "https://ignatiusphoenix-r82q.onrender.com";
const PW = "task238-mini-" + Math.random().toString(36).slice(2, 8);
const testVid = `v${Date.now().toString(36)}m238t`;

const cfg = {
  sync_id: "u-mini", max_timeout: 15,
  source_anikototv: "on", source_animesdigital: "on", source_itachi: "on", source_reanime: "on",
  source_cinewave: "on", source_fourkhdhubone: "on",
  local_versions: [{
    id: testVid, label: "test", createdAt: new Date().toISOString(),
    config: { sync_id: testVid, max_timeout: 15, source_anikototv: "on", source_animesdigital: "on", source_itachi: "on", source_reanime: "on", source_cinewave: "off", formatter_name: "{stream.title}" },
  }],
};

const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ config: cfg, password: PW }),
})).json();
console.log("save:", saveJ.userUUID ? "ok " + saveJ.userUUID : JSON.stringify(saveJ));

const loadJ = await (await fetch(`${BASE}/api/config/load/${saveJ.userUUID}`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password: PW }),
})).json();

const v = (loadJ?.config?.local_versions || [])[0];
console.log("library.test.config after round trip:", JSON.stringify(v?.config || null, null, 1));
console.log("\nmain config source keys:", Object.keys(loadJ?.config || {}).filter((k) => k.startsWith("source_")).join(","));
