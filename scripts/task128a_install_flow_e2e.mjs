// Task 128a: INSTALL-FLOW e2e against prod — replicates the exact wire
// behavior of the Overview "Install PhoeniX" button (post-127d: direct
// stremio:// deep link, no modal).
//   1. sync push        POST /api/config/<sid>        (installAddon's keepalive)
//   2. store roundtrip  GET  /api/config/<sid>        (server persisted it)
//   3. manifest fetch   GET  /<segment>/manifest.json (what stremio:// resolves to)
//      → description must say "live-sync on" = STORE resolution of the pushed
//        config (the auto-sync proof inside the install itself)
//   4. first stream     GET  /<segment>/stream/movie/tt0111161.json
// Segment uses the PLAIN encodeURIComponent form — the exact fallback branch
// of the UI's manifestPath() (server-supported legacy encoding).
const BASE = "https://ignatiusphoenix-r82q.onrender.com";
const SID = "task128-install-check";

const config = {
  sync_id: SID,
  source_4khdhub: "on",
  source_moviesdrive: "on",
  res_2160: "on",
  res_1080: "on",
};
const segment = encodeURIComponent(JSON.stringify(config));
const manifestUrl = `${BASE}/${segment}/manifest.json`;
const stremioDeepLink = manifestUrl.replace(/^https:\/\//, "stremio://");

let fail = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) fail++;
};

// 1. sync push (exactly what installAddon does before deep-linking)
const push = await fetch(`${BASE}/api/config/${SID}`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(config),
});
const pushBody = await push.json().catch(() => ({}));
check("sync push accepted", push.ok && pushBody.ok === true, `entries=${pushBody.entries}`);

// 2. store roundtrip
const back = await (await fetch(`${BASE}/api/config/${SID}`)).json();
check("store roundtrip", back.ok && back.config?.sync_id === SID);

// 3. manifest — the URL the stremio:// deep link resolves to
const mres = await fetch(manifestUrl, { signal: AbortSignal.timeout(45000) });
const mtype = (mres.headers.get("content-type") || "").toLowerCase();
const manifest = await mres.json().catch(() => null);
check("manifest 200 + JSON", mres.status === 200 && mtype.includes("application/json"), mtype);
check("manifest id/name", manifest?.id === "community.phoenix.addon", manifest?.id);
check("resources include stream+subtitles",
  Array.isArray(manifest?.resources)
  && manifest.resources.some((r) => (typeof r === "string" ? r : r?.name) === "stream")
  && manifest.resources.some((r) => (typeof r === "string" ? r : r?.name) === "subtitles"),
  JSON.stringify(manifest?.resources?.map((r) => (typeof r === "string" ? r : r?.name))));
check("configurable flag", manifest?.behaviorHints?.configurable === true);
// Task 130: the manifest is now BYTE-STABLE (static description, fixed
// resources) — that's what kills the "install new configuration" nag. The
// store resolution is proven by the sync roundtrip above + the stream below,
// not by a manifest fingerprint anymore.
const desc = String(manifest?.description || "");
check("manifest description static (stable-manifest contract)",
  desc === "Stream movies, series and anime in HD.", desc);

// 4. first stream request after install
const sres = await fetch(`${BASE}/${segment}/stream/movie/tt0111161.json`, { signal: AbortSignal.timeout(120000) });
const sdata = await sres.json().catch(() => null);
const streams = Array.isArray(sdata?.streams) ? sdata.streams : [];
check("stream route 200 + streams", sres.status === 200 && streams.length > 0, `${streams.length} streams`);
if (streams.length) console.log(`        first card: ${JSON.stringify(streams[0].name || "")} | ${JSON.stringify((streams[0].title || "").slice(0, 80))}`);

console.log(`\nInstall deep link (what the Install button opens):\n  ${stremioDeepLink}`);
if (fail) { console.log(`RESULT: FAIL (${fail})`); process.exit(1); }
console.log("RESULT: PASS — install flow is wire-correct end to end");
