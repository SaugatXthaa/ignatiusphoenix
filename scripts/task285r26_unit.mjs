#!/usr/bin/env node
// Task 285 r26 — unit battery for the three shipped changes:
//   ① Themes removals (user: "Remove completely Accent colour, navigate
//     position, navigate labels from theme section") — shipped-source
//     contract: no sections, no components, no state keys, no CSS hooks;
//     legacy saved looks carrying the removed keys parse to the defaults;
//     the nav-related change-log rows are gone.
//   ② Spacing rhythm — the .lab stylesheet now exists, stacked section
//     cards get a real gap, the Motion chip row has its margin.
//   ③ Provider events + cross-device sync — the monitor's event emitter
//     (real shipped bytes in a vm: health flips, stream-count shifts,
//     throttles, sink-error swallowing) and the userStore activity ledger
//     against a REAL SQLite file (append/dedupe/caps/merged feed).
// Run: node scripts/task285r26_unit.mjs
import { readFileSync, rmSync } from "fs";
import { createRequire } from "module";
import vm from "vm";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? " — " + extra : ""}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), "got " + JSON.stringify(got));

const jsSrc = readFileSync(new URL("../public/configure.js", import.meta.url), "utf8");
const cssSrc = readFileSync(new URL("../public/configure.css", import.meta.url), "utf8");
const htmlSrc = readFileSync(new URL("../public/configure.html", import.meta.url), "utf8");
const monSrc = readFileSync(new URL("../src/utils/SourceMonitor.js", import.meta.url), "utf8");

// ═══ ① Themes removals — shipped-source contract ═══
console.log("\n== 1. Accent colour / Navigation position / Navigation labels removed ==");
ok("no 'Accent colour' section header", !jsSrc.includes('"Accent colour")'));
ok("accent still logged by presets/Random (diff message kept)", jsSrc.includes('"Accent colour adjusted"'));
ok("no HueWheel component", !jsSrc.includes("function HueWheel") && !jsSrc.includes("HueWheel,"));
ok("no accent presets row (LOOK_ACCS)", !jsSrc.includes("const LOOK_ACCS"));
ok("no 'Navigation position' control", !jsSrc.includes("Navigation position"));
ok("no 'Navigation labels' control", !jsSrc.includes("Navigation labels"));
ok("no navPos/navLabels state keys", !/\.navPos|\.navLabels/.test(jsSrc));
ok("no look-navpos/look-navlabels dataset writes", !/lookNavpos|lookNavlabels/i.test(jsSrc));
ok("no nav CSS hooks in the look layer", !cssSrc.includes("data-look-navpos") && !cssSrc.includes("data-look-navlabels"));
ok("no wheel/preset CSS rules left", !/\.wheelbox\s*\{/.test(cssSrc) && !/\.sws\s*\{/.test(cssSrc));
ok("Random button still present (Themes header intact)", jsSrc.includes('"Fresh random look"'));
ok("Reset restores OUR defaults", jsSrc.includes('Themes reset to the PhoeniX defaults') && jsSrc.includes("{ ...LOOK_DEFAULTS }"));
// legacy saved look carrying the removed keys parses clean (parseLookConfig
// only copies LOOK_DEFAULTS keys) and equals the defaults exactly.
const defaultsBlock = jsSrc.slice(jsSrc.indexOf("const LOOK_DEFAULTS = {"), jsSrc.indexOf("};", jsSrc.indexOf("const LOOK_DEFAULTS = {")) + 2);
ok("LOOK_DEFAULTS has no nav keys", !/navPos|navLabels/.test(defaultsBlock));
const parseFn = jsSrc.slice(jsSrc.indexOf("function parseLookConfig(raw) {"), jsSrc.indexOf("const lookIsDefault"));
// r31: the sandbox mirrors the shipped globals parseLookConfig now reads —
// CURSOR_NAMES (the cursor enum) joined the parse clamps alongside the themes/fonts/bgs/anims tables.
const vmSandbox = { LOOK_DEFAULTS: null, LOOK_THEMES: { oled: 1, glacier: 1 }, LOOK_FONTS: { phoenix: 1 }, LOOK_BGS: { ice: 1 }, LOOK_ANIMS: ["none", "breathe"], CURSOR_NAMES: { none: "System", classic: "Classic" }, JSON, Math, Number, String };
vm.createContext(vmSandbox);
vm.runInContext(defaultsBlock.replace("const LOOK_DEFAULTS", "var LOOK_DEFAULTS"), vmSandbox);
vm.runInContext(parseFn, vmSandbox);
const parsed = vm.runInContext(`parseLookConfig(JSON.stringify({ hue: 300, navPos: "bottom", navLabels: false, rad: 20, junk: "x" }))`, vmSandbox);
eq("legacy nav keys dropped by parse", "navPos" in parsed || "navLabels" in parsed, false);
eq("real keys still parsed", [parsed.hue, parsed.rad], [300, 20]);
const isDefault = vm.runInContext(`JSON.stringify(parseLookConfig(null)) === JSON.stringify(LOOK_DEFAULTS)`, vmSandbox);
ok("parse(null) === LOOK_DEFAULTS (Reset parity intact)", isDefault);

// ═══ ② Spacing rhythm ═══
console.log("\n== 2. Gaps: labels breathe, cards get real section gaps ==");
ok(".lab stylesheet now exists (was undefined — labels floated bare)", /\.lab\s*\{[^}]*display:\s*block/.test(cssSrc));
ok(".lab keeps a top margin (Animation speed label off the chip row)", /\.lab\s*\{[^}]*margin:\s*12px 0 6px/.test(cssSrc));
ok("Motion chip row margin (.lab + .row)", cssSrc.includes(".lab + .row"));
ok("range wrappers keep a tail margin", /\.lk-rg-wrap\s*\{[^}]*margin:\s*0 0 10px/.test(cssSrc));
ok("stacked section cards get a 16px gap", cssSrc.includes(".content > div > .section:not(:first-child) { margin-top: 16px; }"));
ok("segmented controls keep a tail margin", /\.look-seg\s*\{[^}]*margin:\s*2px 0 12px/.test(cssSrc));

// ═══ ③a SourceMonitor provider events (real shipped bytes in a vm) ═══
console.log("\n== 3. Provider events: health shifts + stream-count changes ==");
const evBlock = monSrc.slice(monSrc.indexOf("let sourceEventSink = null;"), monSrc.indexOf("/* events must never break a probe */ }") + "/* events must never break a probe */ }\n}".length);
ok("emitter block extracted from shipped source", evBlock.length > 400 && evBlock.includes("function emitSourceEvents"));
const evSandbox = { Date, Math, console, emitted: [], sinkThrows: false };
vm.createContext(evSandbox);
vm.runInContext(evBlock.replace(/export /g, "").replace(/\bconst /g, "var ").replace(/\blet /g, "var "), evSandbox); // const→var: throttle maps reachable for resets
vm.runInContext(`
  sourceEventSink = (evt) => {
    if (sinkThrows) throw new Error("sink exploded");
    emitted.push(evt);
  };
  const mk = (over = {}) => ({ id: "src", name: "Src", label: "Src", status: "up", error: null, staticContent: false, history: [], ...over });
  globalThis.__mk = mk;
  globalThis.__resetThrottles = () => { healthEmitAt.clear(); streamsEmitAt.clear(); streamsLastLogged.clear(); emitted.length = 0; };
  globalThis.__emit = (rec, before, tested, source) => emitSourceEvents(rec, before, tested, source || { label: "Src" });
`, evSandbox);
const run = (code) => vm.runInContext(code, evSandbox);
const emitted = () => run("emitted");
run("__resetThrottles()");
// first probe (statusBefore null) never emits
run(`__emit(__mk({ status: "down", error: "No results" }), null, { success: false, streamCount: 0 })`);
eq("first probe after boot → no event", emitted().length, 0);
// up → down emits, with short reason
run(`__emit(__mk({ status: "down", error: "No results" }), "up", { success: false, streamCount: 0 })`);
eq("up→down emits once", emitted().length, 1);
eq("down message wording", emitted()[0].m, "Src is down — no streams");
eq("down kind", emitted()[0].kind, "health");
// throttled: another immediate flip emits nothing
run(`__emit(__mk({ status: "up" }), "down", { success: true, streamCount: 10 })`);
eq("health throttle holds (30min gap)", emitted().length, 1);
// timeout reason
run(`__resetThrottles(); __emit(__mk({ status: "down", error: "timeout" }), "up", { success: false, streamCount: 0 })`);
eq("timeout reason surfaces", emitted().pop().m, "Src is down — timeout");
// recovery wording
run(`__resetThrottles(); __emit(__mk({ status: "up" }), "down", { success: true, streamCount: 9 })`);
eq("down→up = recovered", emitted().pop().m, "Src recovered");
// static-content reason
run(`__resetThrottles(); __emit(__mk({ status: "down", staticContent: true, error: "Same content returned for different titles — results filtered" }), "up", { success: false, streamCount: 0 })`);
eq("static-content reason", emitted().pop().m, "Src is down — filtered — static content");
// stream-count shift: prior median 14, now 6 → emit; then throttle + lastLogged dedupe
run(`__resetThrottles();
  __emit(__mk({ status: "up", history: [{v:"up",n:14},{v:"up",n:14},{v:"up",n:14}] }), "up", { success: true, streamCount: 14, label: "Inception" });`);
eq("no shift at baseline count", emitted().length, 0);
run(`__emit(__mk({ status: "up", history: [{v:"up",n:14},{v:"up",n:14},{v:"up",n:14}] }), "up", { success: true, streamCount: 6, label: "Inception" })`);
eq("35%+3 deviation emits", emitted().length, 1);
eq("streams message wording", emitted()[0].m, "Src: 14 → 6 streams (Inception)");
eq("streams kind", emitted()[0].kind, "streams");
run(`__emit(__mk({ status: "up", history: [{v:"up",n:6},{v:"up",n:6},{v:"up",n:6}] }), "up", { success: true, streamCount: 6, label: "Inception" })`);
eq("streams throttle holds (6h gap)", emitted().length, 1);
// small wiggle under thresholds stays quiet
run(`__resetThrottles();
  __emit(__mk({ status: "up", history: [{v:"up",n:14},{v:"up",n:14}] }), "up", { success: true, streamCount: 13 })`);
eq("small wiggle (delta 1) → no event", emitted().length, 0);
// staticContent probes never emit streams shifts
run(`__resetThrottles();
  __emit(__mk({ status: "up", staticContent: false, history: [{v:"up",n:14},{v:"up",n:14}] }), "up", { success: true, streamCount: 2 })`);
eq("real drop emits", emitted().length, 1);
run(`__resetThrottles();
  __emit(__mk({ status: "up", staticContent: true, history: [{v:"up",n:14}] }), "up", { success: true, streamCount: 2 })`);
eq("staticContent probe → no streams event", emitted().length, 0);
// sink errors are swallowed
run(`sinkThrows = true; __emit(__mk({ status: "down" }), "up", { success: false, streamCount: 0 }); sinkThrows = false;`);
ok("sink throw swallowed (probe unaffected)", true);

// ═══ ③b userStore activity ledger — REAL SQLite file ═══
console.log("\n== 4. Activity ledger (real store): append, dedupe, caps, merged feed ==");
const DB = "/tmp/task285r26_activity.db";
try { rmSync(DB, { force: true }); } catch {}
process.env.DATABASE_URL = "file://" + DB;
const require2 = createRequire(import.meta.url);
const userStore = require2("../src/utils/userStore.cjs");
const UUID = "d07971da-4831-4b28-b667-0f63702da120";
const up = await userStore.initialize();
ok("store initializes on file DB", up === true);
const stored1 = await userStore.activityAppend(UUID, [
  { m: "Enabled Castle", t: 1000 },
  { m: "Timeout: 30s", t: 2000 },
  { m: "", t: 3000 },                      // invalid — dropped
  { m: "x".repeat(201), t: 4000 },         // too long — dropped
  { m: "ok", t: "not-a-number" },          // invalid — dropped
]);
eq("valid rows stored, invalid dropped", stored1, 2);
const stored2 = await userStore.activityAppend(UUID, [{ m: "Enabled Castle", t: 1000 }]);
eq("re-push is idempotent (UNIQUE + INSERT OR IGNORE)", stored2, 0);
await userStore.activityAppendGlobal("health", "Cinemeta is down — no streams");
await userStore.activityAppendGlobal("streams", "Castle: 14 → 6 streams (Inception)");
await userStore.activityAppendGlobal("health", "Cinemeta recovered");
let feed = await userStore.activityFeed(UUID, 8);
eq("merged feed = user + global rows, newest first", feed.map((e) => e.m),
  ["Cinemeta recovered", "Castle: 14 → 6 streams (Inception)", "Cinemeta is down — no streams", "Timeout: 30s", "Enabled Castle"]);
eq("feed rows carry kind", [feed[0].kind, feed[1].kind, feed[4].kind], ["health", "streams", "settings"]);
eq("feed honors limit", (await userStore.activityFeed(UUID, 2)).length, 2);
eq("feed refuses junk uuid", await userStore.activityFeed("nope", 8), []);
// per-user cap: push 45 distinct valid rows → only newest 40 survive
for (let i = 0; i < 45; i++) await userStore.activityAppend(UUID, [{ m: "cap-" + i, t: 100000 + i * 1000 }]);
const { createClient } = require2("@libsql/client");
const raw = createClient({ url: "file://" + DB });
const cnt = (await raw.execute(`SELECT COUNT(*) AS c FROM activity_events WHERE uuid = $1`, [UUID])).rows[0].c;
eq("per-user cap prunes to 40", Number(cnt), 40);
for (let i = 0; i < 85; i++) await userStore.activityAppendGlobal("health", "g-" + i);
const gc = (await raw.execute(`SELECT COUNT(*) AS c FROM activity_events WHERE uuid = ''`)).rows[0].c;
eq("global cap prunes to 80", Number(gc), 80);
raw.close();
ok("feed still answers after prunes", (await userStore.activityFeed(UUID, 8)).length === 8);

// ═══ sync route + client contract (shipped bytes) ═══
console.log("\n== 5. Sync wiring contract ==");
const srvSrc = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
ok("POST /api/activity route exists with accountTier", srvSrc.includes("app.post('/api/activity/:userUUID', ...accountTier"));
ok("route auth = trusted OR password (mirrors load)", /isUUIDTrusted[\s\S]{0,200}verifyPassword\(userUUID, password\)/.test(srvSrc));
ok("monitor sink registered in index.js", srvSrc.includes("setSourceEventSink(") && srvSrc.includes("activityAppendGlobal"));
ok("client sync posts the local feed with the account password", jsSrc.includes("/api/activity/${encodeURIComponent(cred.uuid)}") && jsSrc.includes("password: cred.password"));
ok("client merges the server feed shape-gated", jsSrc.includes("activitySame(prev, merged)"));
ok("sync is signed-in-gated (signed-out stays local-only)", /scheduleActivitySync = useCallback\(\(delay = 2500\) => \{\s*\n\s*const cred = activityCredRef\.current;\s*\n\s*if \(!cred\?\.uuid \|\| !cred\.password\) return;/s.test(jsSrc));
ok("accountApplyAuth seeds the sync credentials", /accountApplyAuth\(uuid, password\) \{[\s\S]{0,400}activityCredRef\.current = \{ uuid, password/.test(srvSrc) || /function accountApplyAuth\(uuid, password\) \{[\s\S]{0,400}activityCredRef\.current = \{ uuid, password/.test(jsSrc));
ok("sign-out stops the sync", /function accountSignOut\(\) \{[\s\S]{0,300}activityCredRef\.current = \{ uuid: null, password: null \}/.test(jsSrc));
ok("version + busters bumped (r30)", htmlSrc.includes("configure.js?v=242") && htmlSrc.includes("configure.css?v=192"));

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
