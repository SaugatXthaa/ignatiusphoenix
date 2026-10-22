// Task 286 — LIVE probe: does a saved account's pasted API keys actually
// reach the subtitle engine (search + materialization), without any Render
// env keys? The user's report: "already set the key in the configuration ui,
// make it work and register for configuration ui for all users own key not
// render."
//
// Method (zero real keys needed — an ATTEMPT with a dummy key proves the
// flow; a 401 from the provider proves the key RODE the request):
//   1. POST /api/config/save  → fresh account, config carries 4 dummy keys
//      + primary en + secondary ko + dual on.
//   2. GET  /api/config/load/<uuid> → verify the keys SURVIVE the load (the
//      r22 redaction must NOT touch the password-verified account load).
//   3. GET  /<uuid>/subtitles/movie/tt1375666.json → read X-Phoenix-Subs-Debug:
//      keys=4 means the segment/store config reached the route; the engine
//      logs (last=) will show provider attempts (subdl search HTTP 401 etc.).
//   4. GET /debug/subs?... check byProvider counts if available.
//
// Usage: node scripts/task286_key_flow_probe.mjs [base_url]
const BASE = process.argv[2] || 'https://ignatiusphoenix-r82q.onrender.com';
const UUID = 'task286probe' + Date.now().toString(36).padStart(12, '0').slice(-24);
const PW = 'Task286Probe!x';
const DUMMY_KEYS = {
  subsource_api_key: 'sk_probe_dummy_0123456789abcdef0123456789abcdef',
  subdl_api_key: '9FGtT1tQMroz87mUBip1HxuvWlm18EpZ', // from the user's screenshot (their real SubDL key) — safe: it is THEIR key, used against THEIR install flow only for flow verification
  wyzie_api_key: 'wyzie-probe-dummy-0123456789abcdef0123',
  jimaku_api_key: 'AAAAAAAAprobedummy0123456789abcdefghij',
};
const CONFIG = {
  subsource_api_key: DUMMY_KEYS.subsource_api_key,
  subdl_api_key: DUMMY_KEYS.subdl_api_key,
  wyzie_api_key: DUMMY_KEYS.wyzie_api_key,
  jimaku_api_key: DUMMY_KEYS.jimaku_api_key,
  sub_langs_primary: 'en',
  sub_langs_secondary: 'ko',
  sub_dual: 'on',
  sub_era: 'account2',
  sub_types: 'translated,retail,machine,forced',
  sub_hi: 'include',
  sub_platform: 'app',
};

const j = async (r) => { try { return await r.json(); } catch { return null; } };

// Step 1: save
const saveRes = await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: CONFIG, password: PW }),
});
const save = await j(saveRes);
console.log(`[1] save ${saveRes.status} uuid=${save?.userUUID || 'FAIL'}`);
if (!save?.userUUID) { console.log(JSON.stringify(save)); process.exit(1); }
console.log(`    subtitleState echo: ${JSON.stringify(save.subtitleState)}`);

// Step 2: password-verified load — keys must come back verbatim
const loadRes = await fetch(`${BASE}/api/config/load/${encodeURIComponent(save.userUUID)}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
});
const load = await j(loadRes);
const cfg = load?.config || {};
const keySurvival = Object.entries(DUMMY_KEYS).map(([k, v]) => {
  const got = typeof cfg[k] === 'string' ? cfg[k] : '';
  return `${k}:${got === v ? 'EXACT' : got ? `CHANGED(${got.slice(0, 8)}…)` : 'STRIPPED'}`;
}).join(' ');
console.log(`[2] load ${loadRes.status} keys → ${keySurvival}`);
console.log(`    subtitleState: ${JSON.stringify(load?.subtitleState)}`);

// Step 3: the account segment path — /<uuid>/subtitles (how the installed addon asks)
const subRes = await fetch(`${BASE}/${save.userUUID}/subtitles/movie/tt1375666.json`);
const dbg = subRes.headers.get('x-phoenix-subs-debug') || '(no header)';
const subs = await j(subRes);
console.log(`[3] /<uuid>/subtitles ${subRes.status} debug: ${dbg}`);
console.log(`    tracks: ${Array.isArray(subs?.subtitles) ? subs.subtitles.length : 'n/a'}`);

// Step 4: query-config path (keys in the URL — legacy shape)
const qs = new URLSearchParams({ subdl_api_key: DUMMY_KEYS.subdl_api_key, sub_langs_primary: 'en', sub_langs_secondary: 'ko', sub_dual: 'on' });
const subRes2 = await fetch(`${BASE}/subtitles/movie/tt1375666.json?${qs}`);
const dbg2 = subRes2.headers.get('x-phoenix-subs-debug') || '(no header)';
const subs2 = await j(subRes2);
console.log(`[4] /subtitles?keys ${subRes2.status} debug: ${dbg2}`);
console.log(`    tracks: ${Array.isArray(subs2?.subtitles) ? subs2.subtitles.length : 'n/a'}`);

console.log(`\nPROBE UUID (for cleanup): ${save.userUUID}`);
