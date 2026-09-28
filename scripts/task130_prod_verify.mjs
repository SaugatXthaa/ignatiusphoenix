// Task 130 prod verify — all four user asks:
//  1. STABLE manifest: two different configs → byte-identical manifests
//     (no fingerprint, no resource toggling) → no "install new configuration" nag
//  2. POST /api/status/refresh starts a real forced sweep; /api/status exposes `sweeping`
//  3. configure.js: version naming dialog, rename, Activated ✓ feedback, delete confirm
//  4. upload.html: hardened copy chain (copyTextSync port)
const BASE = "https://ignatiusphoenix-5zrn.onrender.com";
import { createHash } from "crypto";

let fail = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) fail++;
};

// deploy poll
const html = await (await fetch(`${BASE}/configure`)).text();
const v = (html.match(/configure\.js\?v=(\d+)/) || [])[1] || "none";

// 1. stable manifest — same URL shape as installs use, two DIFFERENT configs
const cfgA = { sync_id: "t130-a", source_4khdhub: "on", res_1080: "on" };
const cfgB = { sync_id: "t130-b", source_moviesdrive: "on", subtitles_disabled: "on", formatter_name: "X {stream.name}" };
const segA = encodeURIComponent(JSON.stringify(cfgA));
const segB = encodeURIComponent(JSON.stringify(cfgB));
const [mA, mB] = await Promise.all([
  fetch(`${BASE}/${segA}/manifest.json`).then(r => r.text()),
  fetch(`${BASE}/${segB}/manifest.json`).then(r => r.text()),
]);
const hA = createHash("sha1").update(mA).digest("hex");
const hB = createHash("sha1").update(mB).digest("hex");
check("manifest byte-stable across configs", hA === hB, `${hA.slice(0, 8)} vs ${hB.slice(0, 8)}`);
const mParsed = JSON.parse(mA);
check("manifest description static", mParsed.description === "Stream movies, series and anime in HD.", JSON.stringify(mParsed.description));
check("subtitles resource always advertised", JSON.stringify(mParsed.resources).includes("subtitles"));

// subtitle behavior stays live: disabled config → empty list (no upstream work)
const subsRes = await fetch(`${BASE}/${segB}/subtitles/movie/tt0111161.json`, { signal: AbortSignal.timeout(20000) }).then(r => r.json()).catch(() => null);
check("subtitles_disabled short-circuits", subsRes && Array.isArray(subsRes.subtitles) && subsRes.subtitles.length === 0, JSON.stringify(subsRes).slice(0, 60));

// 2. forced sweep endpoint
const ref = await fetch(`${BASE}/api/status/refresh`, { method: "POST" }).then(r => r.json()).catch(() => null);
check("POST /api/status/refresh starts sweep", ref && ref.ok === true, JSON.stringify(ref));
const st = await fetch(`${BASE}/api/status`).then(r => r.json()).catch(() => null);
check("status exposes sweeping flag", st && typeof st.sweeping === "boolean", `sweeping=${st?.sweeping}`);

// 3. versions UI markers
const js = await (await fetch(`${BASE}/public/configure.js?v=${v}`)).text();
for (const [label, needle] of [
  ["version naming dialog", '"Name this version"'],
  ["version rename", '"Rename this version"'],
  ["activated feedback", "Activated ✓"],
  ["version delete confirm", '"Delete version?"'],
  ["named save confirm", "confirmVersionSaveDialog"],
  ["activation immediate push", "activatePushRef"],
  ["force refresh wiring", "/api/status/refresh"],
  ["sweep polling", "data.sweeping"],
]) {
  const ok = js.includes(needle);
  check(`configure.js has ${label}`, ok);
}
check("no stale saveCurrentAsVersion", !js.includes("saveCurrentAsVersion"));

// 4. upload page hardened copy
const up = await (await fetch(`${BASE}/upload`)).text();
check("upload copyTextSync port", up.includes("copyTextSync") && up.includes("contentEditable"));
check("upload tap-to-select fallback", up.includes("user-select: all"));

console.log(`served asset version: ?v=${v}`);
if (fail) { console.log(`RESULT: FAIL (${fail})`); process.exit(1); }
console.log("RESULT: PASS");
