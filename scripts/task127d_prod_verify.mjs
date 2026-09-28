// Task 127d prod verify: Install = direct stremio:// deep link, NO URL modal.
const BASE = "https://ignatiusphoenix-5zrn.onrender.com";
const html = await (await fetch(`${BASE}/configure`)).text();
const vMatch = html.match(/configure\.js\?v=(\d+)/);
const v = vMatch ? vMatch[1] : "none";
const js = await (await fetch(`${BASE}/public/configure.js?v=${v}`)).text();

const mustHave = [
  ["direct deep-link installAddon", "onClick: installAddon"],
  ["stremio deep link", "stremio://${window.location.host}"],
  ["copy precompute kept", "installUrl\n      ? Promise.resolve(installUrl)"],
];
const mustNotHave = [
  "Your personal addon URL",
  "installModalOpen",
  "installModalRef",
  "selectUrlForManualCopy",
  "manifestPathSyncHint",
  "install-url-box",
  "Install in Stremio",
];

let fail = 0;
console.log(`served asset version: ?v=${v}`);
for (const [label, needle] of mustHave) {
  const ok = js.includes(needle);
  console.log(`${ok ? "PASS" : "FAIL"}  has ${label}`);
  if (!ok) fail++;
}
for (const needle of mustNotHave) {
  const ok = !js.includes(needle);
  console.log(`${ok ? "PASS" : "FAIL"}  no "${needle}"`);
  if (!ok) fail++;
}
const status = await (await fetch(`${BASE}/api/status`)).json();
const provs = Object.values(status.providers || {});
console.log(`boot: ${provs.length} providers, ${provs.filter((p) => p.status === "up").length} up`);
if (fail) { console.log(`RESULT: FAIL (${fail})`); process.exit(1); }
console.log("RESULT: PASS");
