// Task 129 prod verify: Overview KPI #3 = Auto sync (✓/✗), Live sources gone.
const BASE = "https://ignatiusphoenix-r82q.onrender.com";
const html = await (await fetch(`${BASE}/configure`)).text();
const v = (html.match(/configure\.js\?v=(\d+)/) || [])[1] || "none";
const js = await (await fetch(`${BASE}/public/configure.js?v=${v}`)).text();

let fail = 0;
const mustHave = [
  ["Auto sync label", '"Auto sync"'],
  ["synced text (pengu.uk wording)", '"All changes saved"'],
  ["not-synced text", '"Not synced"'],
  ["tick mark", '"✓"'],
  ["cross mark", '"✗"'],
  ["POST outcome tracking", ".then(trackSync).catch(trackSyncError)"],
];
const mustNotHave = ["Live sources", "Real-time monitor"];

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
console.log(`boot: ${Object.keys(status.providers || {}).length} providers`);
if (fail) { console.log(`RESULT: FAIL (${fail})`); process.exit(1); }
console.log("RESULT: PASS");
