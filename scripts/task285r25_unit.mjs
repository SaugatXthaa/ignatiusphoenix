#!/usr/bin/env node
// Task 285 r25 — RECENT CHANGES unit battery.
// Pins the pure machinery ported from the reference page's "Recent changes"
// card: the ago() wording (verbatim), the snapshot/diff engine that feeds the
// card with the EXACT changes of settings and options, the cap/show constants,
// and the wiring contract (suppress + explicit logs at every named action,
// Overview placement between Your Configuration / Save Configuration and
// Quick stats).
// Run: node scripts/task285r25_unit.mjs
import { readFileSync } from "fs";
import vm from "vm";

const SRC = new URL("../public/configure.js", import.meta.url).pathname;
const src = readFileSync(SRC, "utf8");

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? " — " + extra : ""}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));

// ── extract the real source segments (no re-implementations — the shipped
// bytes are what's under test) ──
function block(startMarker, endMarker, { inclusiveEnd = true } = {}) {
  const a = src.indexOf(startMarker);
  if (a === -1) throw new Error(`marker not found: ${startMarker}`);
  const b = src.indexOf(endMarker, a);
  if (b === -1) throw new Error(`end marker not found: ${endMarker}`);
  return src.slice(a, b + (inclusiveEnd ? endMarker.length : 0));
}

const lsBlock = block("const LS = {", "\n};");
const themesBlock = block("const LOOK_THEMES = {", "\n};");
const bgsBlock = block("const LOOK_BGS = {", "\n};");
const fontsBlock = block("const LOOK_FONTS = {", "\n};");
const qualitiesBlock = block("const qualities = [", "\n];");
const subProvidersBlock = block("const SUB_PROVIDERS_UI = [", "\n];");
const r25Block = block("const CHANGE_LOG_CAP = 8", "// ── color helpers (ported: hsl2rgb / luminance / hex conversions) ──", { inclusiveEnd: false });

const store = {};
const sandbox = {
  localStorage: {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  },
  REGISTRY: [
    { id: "castle", name: "Castle", key: "source_castle" },
    { id: "nxsha", name: "NxSha", key: "source_nxsha" },
    { id: "animo", name: "Animo", key: "source_animo" },
  ],
  JSON, Math, Date, Number, String, Array, Object, Set, console,
};
vm.createContext(sandbox);
const exposed = vm.runInContext(`
  ${lsBlock}
  ${themesBlock}
  ${bgsBlock}
  ${fontsBlock}
  ${qualitiesBlock}
  ${subProvidersBlock}
  const providers = () => REGISTRY;
  ${r25Block}
  ({ CHANGE_LOG_CAP, CHANGE_LOG_SHOW, CHANGE_DEBOUNCE_MS, agoLabel, changeSnapshot, describeChangeDiff, readChangeLogStore, writeChangeLogStore });
`, sandbox);

const {
  CHANGE_LOG_CAP, CHANGE_LOG_SHOW, CHANGE_DEBOUNCE_MS,
  agoLabel, changeSnapshot, describeChangeDiff, readChangeLogStore, writeChangeLogStore,
} = exposed;

console.log("\n== 1. Constants (reference contract) ==");
ok("cap = 8 (reference logit slice)", CHANGE_LOG_CAP === 8);
ok("show = 5 (reference slice(0,5))", CHANGE_LOG_SHOW === 5);
ok("debounce 700ms", CHANGE_DEBOUNCE_MS === 700);

console.log("\n== 2. ago() wording (verbatim reference) ==");
const NOW = Date.now();
same("just now", agoLabel(NOW - 3 * 1000), "just now");
same("30s ago", agoLabel(NOW - 30 * 1000), "30s ago");
same("2m ago", agoLabel(NOW - 120 * 1000), "2m ago");
same("2h ago", agoLabel(NOW - 7300 * 1000), "2h ago");
same("never-negative", agoLabel(NOW + 999 * 1000), "just now");

console.log("\n== 3. changeSnapshot: stable comparable shape ==");
const base = changeSnapshot({
  sources: { source_castle: true },
  qualities: { res_1080: true, res_2160: true },
  keys: { subsource: "k1" },
  pLangs: ["en"], look: { theme: "oled", hue: 210 },
});
ok("snapshot clones (mutation-safe)", JSON.stringify(base.sources) === '{"source_castle":true}');
const again = changeSnapshot({
  sources: { source_castle: true },
  qualities: { res_1080: true, res_2160: true },
  keys: { subsource: "k1" },
  pLangs: ["en"], look: { theme: "oled", hue: 210 },
});
same("identical states → identical snapshots", again, base);
same("defaults fill in", changeSnapshot({}).groupBy === "none" && changeSnapshot({}).timeout === 15
  && changeSnapshot({}).minGb === "" && changeSnapshot({}).platform === "app", true);

console.log("\n== 4. describeChangeDiff: exact settings & options wording ==");
const S = (over) => changeSnapshot({ sources: { source_castle: true, source_nxsha: true, source_animo: true }, qualities: {}, ...over });
same("no change → no messages", describeChangeDiff(S(), S()), []);
same("enable one source (reference wording)", describeChangeDiff(
  S({ sources: { source_castle: true, source_nxsha: true } }),
  S({ sources: { source_castle: true, source_nxsha: true, source_animo: true } }),
), ["Enabled Animo"]);
same("disable one source", describeChangeDiff(S(), S({ sources: { source_castle: true, source_nxsha: true } })), ["Disabled Animo"]);
same("enable two sources", describeChangeDiff(
  S({ sources: {} }),
  S({ sources: { source_castle: true, source_animo: true } }),
), ["Enabled 2 sources"]);
same("resolutions list (reference wording)", describeChangeDiff(
  S({ qualities: {} }),
  S({ qualities: { res_2160: true, res_1080: true } }),
), ["Resolutions: 4K, 1080p"]);
same("resolutions none", describeChangeDiff(S({ qualities: { res_1080: true } }), S()), ["Resolutions: none"]);
same("single cap names the provider", describeChangeDiff(
  S({ limits: {} }),
  S({ limits: { source_castle: 12 } }),
), ["Capped Castle at 12"]);
same("cap removal", describeChangeDiff(
  S({ limits: { source_castle: 12 } }),
  S({ limits: {} }),
), ["Removed cap for Castle"]);
same("two caps coalesce", describeChangeDiff(
  S({ limits: {} }),
  S({ limits: { source_castle: 12, source_nxsha: 5 } }),
), ["Per-source caps updated"]);
same("reorder (reference wording)", describeChangeDiff(
  S({ order: ["source_castle", "source_nxsha"] }),
  S({ order: ["source_nxsha", "source_castle"] }),
), ["Reordered providers"]);
same("grouping off→provider", describeChangeDiff(S({ groupBy: "none" }), S({ groupBy: "provider" })), ["Grouping: provider"]);
same("grouping →Off", describeChangeDiff(S({ groupBy: "provider" }), S({ groupBy: "none" })), ["Grouping: Off"]);
same("sort", describeChangeDiff(S({ sortBy: "quality" }), S({ sortBy: "size" })), ["Sort: size"]);
same("timeout", describeChangeDiff(S({ timeout: 15 }), S({ timeout: 30 })), ["Timeout: 30s"]);
same("file size range", describeChangeDiff(S(), S({ minGb: "1", maxGb: "10" })), ["File size range: 1 GB – 10 GB"]);
same("file size cleared", describeChangeDiff(S({ minGb: "1" }), S()), ["File size range cleared"]);
same("non-seekable hidden/allowed", describeChangeDiff(S(), S({ noDirect: true })), ["Non-seekable files hidden"]);
same("subtitles on/off", describeChangeDiff(S({ subsOff: true }), S({ subsOff: false })), ["Subtitles on"]);
same("added SubSource key", describeChangeDiff(S(), S({ keys: { subsource: "abc" } })), ["Added SubSource key"]);
same("removed SubDL key", describeChangeDiff(S({ keys: { subdl: "x" } }), S()), ["Removed SubDL key"]);
same("updated Jimaku key", describeChangeDiff(S({ keys: { jimaku: "a" } }), S({ keys: { jimaku: "b" } })), ["Jimaku key updated"]);
same("primary languages", describeChangeDiff(S({ pLangs: ["en"] }), S({ pLangs: ["en", "ar"] })), ["Primary languages: en, ar"]);
same("secondary languages none", describeChangeDiff(S({ sLangs: ["ko"] }), S()), ["Secondary languages: none"]);
same("language order-insensitive", describeChangeDiff(S({ pLangs: ["en", "ar"] }), S({ pLangs: ["ar", "en"] })), []);
same("dual on/off", describeChangeDiff(S(), S({ dual: true })), ["Dual subtitles on"]);
same("types coalesced", describeChangeDiff(
  S({ types: { translated: true, retail: true, machine: true, forced: true } }),
  S({ types: { translated: true } }),
), ["Subtitle types: translated"]);
same("hearing impaired", describeChangeDiff(S({ hi: "include" }), S({ hi: "only" })), ["Hearing impaired: only"]);
same("install platform", describeChangeDiff(S({ platform: "app" }), S({ platform: "webapp" })), ["Install platform: web app"]);

console.log("\n== 5. Themes (look) diff — one entry per settled change ==");
// r26: navPos/navLabels are REMOVED from the look state — the L() factory
// no longer carries them, and any legacy snapshot that still ships them
// must produce ZERO nav diff rows (the options are gone from the UI).
const L = (over) => changeSnapshot({ look: { theme: null, bg: "theme", bgA: "#0d4a63", bgB: "#06202e", bgAng: 160, hue: 219, sat: 100, lit: 83, shift: 40, font: "phoenix", fs: 100, surf: "solid", rad: 10, dens: "cozy", aur: 0, anim: "none", animSpd: 100, glow: false, tilt: false, ...over } });
same("theme select → ONLY 'Theme: <name>' (bg message folded in)",
  describeChangeDiff(L(), L({ theme: "oled" })), ["Theme: OLED black"]);
same("theme → back to PhoeniX default", describeChangeDiff(L({ theme: "oled" }), L()), ["Theme: PhoeniX default"]);
same("background preset (no theme change)", describeChangeDiff(L(), L({ bg: "auroraG" })), ["Background: Aurora"]);
same("custom gradient colors", describeChangeDiff(L(), L({ bgA: "#111111" })), ["Background gradient updated"]);
same("hue", describeChangeDiff(L(), L({ hue: 300 })), ["Accent hue: 300°"]);
same("sat+lit coalesce", describeChangeDiff(L(), L({ sat: 80, lit: 70 })), ["Accent colour adjusted"]);
same("shift", describeChangeDiff(L(), L({ shift: 90 })), ["Gradient partner shift: 90°"]);
same("font (catalog name)", describeChangeDiff(L(), L({ font: "tech" })), ["Font: Tech"]);
same("text size", describeChangeDiff(L(), L({ fs: 110 })), ["Text size: 110%"]);
same("surface", describeChangeDiff(L(), L({ surf: "glass" })), ["Surface: glass"]);
same("roundness", describeChangeDiff(L(), L({ rad: 22 })), ["Roundness: 22px"]);
same("density", describeChangeDiff(L(), L({ dens: "compact" })), ["Density: compact"]);
// r26: the nav options are GONE — legacy snapshots carrying the old keys
// produce no rows, and the shipped source has no nav diff lines at all.
same("legacy navPos snapshot → no rows", describeChangeDiff(
  { ...L(), look: { ...L().look, navPos: "bottom" } },
  { ...L(), look: { ...L().look, navPos: "top" } }), []);
same("legacy navLabels snapshot → no rows", describeChangeDiff(
  { ...L(), look: { ...L().look, navLabels: false } },
  { ...L(), look: { ...L().look, navLabels: true } }), []);
ok("no nav diff lines in shipped source", !src.includes('Nav labels on') && !src.includes('"Navigation: "'));
// Accent colour: the SECTION is removed but presets/Random still move the
// HSL state — those changes stay accurately logged.
same("aurora glow", describeChangeDiff(L(), L({ aur: 55 })), ["Aurora glow: 55%"]);
same("animation", describeChangeDiff(L(), L({ anim: "breathe" })), ["Animation: breathe"]);
same("animation speed", describeChangeDiff(L(), L({ animSpd: 80 })), ["Animation speed: 80%"]);
same("glow", describeChangeDiff(L(), L({ glow: true })), ["Glow on"]);
same("3D tilt", describeChangeDiff(L(), L({ tilt: true })), ["3D tilt on"]);
same("a LOOKS preset press (several fields) → several settled entries",
  describeChangeDiff(L(), L({ theme: "oled", font: "arctic", surf: "glass", aur: 55, glow: true })).length, 5);

console.log("\n== 6. Feed store: cap + shape-gate ==");
const entries = Array.from({ length: 12 }, (_, i) => ({ m: "Entry " + i, t: NOW - i * 1000 }));
writeChangeLogStore(entries);
same("cap 8 on write", readChangeLogStore().length, 8);
same("newest first", readChangeLogStore()[0].m, "Entry 0");
store["phoenix-changes"] = JSON.stringify([{ m: "ok", t: 1 }, { garbage: true }, null, { m: 42, t: 3 }, "junk"]);
same("shape-gated read", readChangeLogStore(), [{ m: "ok", t: 1 }]);
store["phoenix-changes"] = "not json";
same("corrupt store → []", readChangeLogStore(), []);

console.log("\n== 7. Wiring contract (shipped source) ==");
const has = (needle) => src.includes(needle);
ok("card sits in Overview between Your Configuration conditional and Quick stats",
  src.indexOf('data-recent-changes') > -1
  && src.indexOf('data-recent-changes') < src.indexOf('"Quick stats"')
  && src.indexOf('data-recent-changes') > src.indexOf('"Your Configuration"'));
ok("empty state is the reference sentence, verbatim",
  has("Nothing yet. Change a source or a setting and it shows up here."));
ok("preset press carries its label into the log", has("applyPreset(preset.ids, preset.label)") && has("${presetLabel} (${count} source"));
ok("clearAll logs + suppresses", /function clearAll\(\) \{\s*\n\s*suppressChangeLog\(\);[\s\S]{0,200}logChange\("Cleared all sources"\)/.test(src));
ok("applyServerConfig suppresses restores", /function applyServerConfig\(config, opts = \{\}\) \{\s*\n\s*if \(!config[\s\S]{0,80}\n\s*suppressChangeLog\(\);/.test(src));
ok("accountSignOut suppresses then logs", /function accountSignOut\(\) \{\s*\n\s*suppressChangeLog\(\);[\s\S]*logChange\("Signed out"\)/.test(src));
ok("confirmResetConfiguration suppresses then logs", /function confirmResetConfiguration\(\) \{\s*\n\s*suppressChangeLog\(\);[\s\S]*logChange\("Reset to defaults"\)/.test(src));
ok("import suppresses then logs", /function importConfigurationData\(data, sourceLabel\) \{\s*\n\s*suppressChangeLog\(\);[\s\S]*logChange\("Imported configuration"\)/.test(src));
ok("activation suppresses + logs Activated", /async function resolveAndActivateVersion\(keyRaw, \{ fromDeepLink \} = \{\}\) \{\s*\n\s*const run = async \(\) => \{\s*\n\s*suppressChangeLog\(\);[\s\S]*logChange\(`Activated "\$\{version\.label\}"`\)/.test(src));
ok("activation key-rescue re-suppresses", /setSubKeys\(\(prev\) => \(\{\s*\n\s*subsource: prev\.subsource \|\| rescued\.subsource,[\s\S]{0,200}suppressChangeLog\(\);/.test(src));
ok("save logs (main + armed version)", has('logChange("Saved configuration to server")') && has('logChange(`Saved into "${label}"`)'));
ok("create-account logs", has('logChange("Created account — configuration saved")'));
ok("login logs Signed in", has('logChange("Signed in")'));
ok("version save/rename/delete/deactivate/save-into log", has('logChange(`Saved a config version "${label}"`)')
  && has('logChange(`Renamed version to "${label}"`)')
  && has('logChange(`Deleted "${delLabel}"`)')
  && has('logChange(`Deactivated "${label}"`)')
  && has('logChange(`Saved changes into "${version.label}"`)'));
ok("import/export log", has('logChange("Imported configuration")') && has('logChange("Exported configuration")'));
ok("formatter save/rename/update/apply/preset/default log", has('logChange(`Saved format "${label}"`)')
  && has('logChange(`Renamed format to "${label}"`)')
  && has('logChange(`Updated format "${entry.label}"`)')
  && has('logChange(`Applied format "${entry.label}"`)')
  && has("logChange(`Format preset: ${preset.label || presetKey}`)")
  && has('logChange("Format reset to default")'));
ok("diff effect stages + debounces + re-baselines", /changePendingRef\.current = snap;[\s\S]{0,400}window\.setTimeout\(\(\) => \{[\s\S]{0,400}describeChangeDiff\(prev, next\)/.test(src));
ok("suppress consumes flag and re-baselines", /if \(changeSuppRef\.current\) \{\s*\n\s*changeSuppRef\.current = false;\s*\n\s*changeBaselineRef\.current = snap;/.test(src));
ok("boot guard: no diff before the registry lands", /if \(!sourcesReady \|\| !selectedSources\) return;\s*\n\s*const snap = changeSnapshot\(/.test(src));
ok("30s ago-tick wired", has("window.setInterval(() => setAgoTick((v) => v + 1), 30000)"));
ok("feed persists (scratch pref)", has("writeChangeLogStore(changeLog)") && has('changes: "phoenix-changes"'));
ok("LS purge does NOT wipe the feed", !/localStorage\.removeItem\(LS\.changes\)/.test(src.split("const [theme, setTheme]")[0]));
ok("card rows use the reference geometry (9px rows, muted right time)",
  has('padding: "9px 0", borderBottom: "1px solid var(--line)"') && has("agoLabel(entry.t)"));

console.log(`\n== task285r25_unit: ${pass} pass / ${fail} fail ==`);
process.exit(fail ? 1 : 0);
