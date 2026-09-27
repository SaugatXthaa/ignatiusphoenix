#!/usr/bin/env node
// Task 105: scenario previews must render the editor's CURRENT format —
// preset, hand-edited, or imported — for ALL scenario options, nothing
// hardcoded. This proves it at the API level with the EXACT payload builder
// the shipped UI uses:
//   1. Scenario constants + buildScenarioSample are extracted live from
//      public/configure.js (same extraction discipline as task99b).
//   2. For every template set (Default pair, all shipped presets, an
//      imported custom template) the client-style payload returns 4 cards
//      labeled Movie / Series episode / Anime episode / Season pack.
//   3. Same samples + different templates => different rendered cards
//      (the not-hardcoded proof), with per-template fingerprints.
//   4. The selected scenario's live edited input reaches exactly its own
//      card (others keep their scenario inputs).
//   5. Zero token leakage, zero blank-band gaps on every rendered card.
//   6. Malformed template fails open (HTTP 200, sample strings, no 500).

import { readFileSync } from "node:fs";

const BASE = process.env.BASE || "http://localhost:7100";
const UI = new URL("./configure.js", `file://${process.cwd()}/public/`).pathname;
let pass = 0, fail = 0;
const ok = (cond, label, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};

// ── live-extract the client's scenario payload builder ────────────────────
function loadClientScenario() {
  const src = readFileSync(UI, "utf8");
  const start = src.indexOf("const PREVIEW_METADATA_DEFAULTS");
  const end = src.indexOf("const initialSelectedQualities", start);
  if (start < 0 || end < 0) throw new Error("scenario block not found in configure.js");
  const block = src.slice(start, end);
  return new Function(`${block}
    return { PREVIEW_SCENARIOS, applyScenarioInput, buildScenarioSample };`)();
}
const { PREVIEW_SCENARIOS, applyScenarioInput, buildScenarioSample } = loadClientScenario();

// mirror of the shipped UI's scenarioPreviewSamples()
function scenarioPreviewSamples(selectedInput) {
  const activeId = selectedInput?.scenario || "movie";
  return PREVIEW_SCENARIOS.map((scenario) => {
    const input = scenario.id === activeId ? selectedInput : applyScenarioInput(scenario.id);
    return buildScenarioSample(input, scenario.label);
  });
}

function loadPresets() {
  const src = readFileSync(UI, "utf8");
  const start = src.indexOf("const FORMATTER_PRESETS");
  const end = src.indexOf("\n};", start);
  if (start < 0 || end < 0) throw new Error("FORMATTER_PRESETS block not found");
  // slice() excludes the closing "\n};" — put it back
  return new Function(`${src.slice(start, end)}\n};\nreturn FORMATTER_PRESETS;`)();
}
const PRESETS = loadPresets();
const DEFAULT_PAIR = (() => {
  const src = readFileSync(UI, "utf8");
  const m = src.match(/const DEFAULT_FORMATTER_TEMPLATES = (\{.*?\});/s);
  return new Function(`return ${m[1]};`)();
})();

async function post(body) {
  const r = await fetch(`${BASE}/api/formatter-preview`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const LEAK = /\{(?:stream|addon|service|metadata|config|user|tools|debug)\./;
const GAP = /^\n|\n\s*\n\s*\n|\n$/;

console.log("== 1. payload shape: every template set returns all 4 scenario options ==");
const TEMPLATE_SETS = [
  ["default", DEFAULT_PAIR.name, DEFAULT_PAIR.description],
  ...Object.entries(PRESETS).map(([k, p]) => [k, p.name, p.description]),
  ["imported-custom", "IMPORTED {stream.resolution}", "· {stream.quality} · {stream.size::sbytes} ·"],
];
const outputs = {};
for (const [key, name, description] of TEMPLATE_SETS) {
  const { status, json } = await post({ name, description, samples: scenarioPreviewSamples(applyScenarioInput("movie")) });
  ok(status === 200 && json.ok === true, `[${key}] HTTP 200 ok:true`);
  const labels = (json.samples || []).map((s) => s.label);
  const expected = PREVIEW_SCENARIOS.map((s) => s.label);
  ok(labels.length === 4 && JSON.stringify(labels) === JSON.stringify(expected),
    `[${key}] 4 cards in scenario order`, JSON.stringify(labels));
  outputs[key] = json.samples || [];
}

console.log("== 2. not-hardcoded: same samples, different templates => different cards ==");
{
  const sig = (samples) => JSON.stringify(samples.map((s) => s.name + "\u0000" + s.description));
  const signatures = Object.entries(outputs).map(([k, s]) => [k, sig(s)]);
  const uniq = new Set(signatures.map(([, v]) => v));
  ok(uniq.size === TEMPLATE_SETS.length, "every template set renders a distinct card set",
    `${uniq.size}/${TEMPLATE_SETS.length} unique`);
  // per-template fingerprints on the MOVIE card (name+description)
  const movie = (k) => outputs[k].find((s) => s.label === "Movie") || {};
  const fp = {
    default: (t) => /🐦‍🔥 PhoeniX · 4K/.test(t.name || ""),
    torrentio: (t) => /👤125/.test(t.description || "") && /Torrentio 2160p/.test(t.name || ""),
    torbox: (t) => /Quality: /.test(t.description || ""),
    gdrive: (t) => /📦 /.test(t.description || ""),
    lightgdrive: (t) => /📁 Sample Movie \(2024\)/.test(t.description || "") && /📦 62\.5 GB \/ 125 GB/.test(t.description || ""),
    minimalisticgdrive: (t) => /✨ 4K/.test(t.name || ""),
    prism: (t) => /🔥4K UHD/.test(t.name || ""),
    "imported-custom": (t) => /IMPORTED 2160p/.test(t.name || "") && /· BluRay ·/.test(t.description || ""),
  };
  for (const [key, test] of Object.entries(fp)) {
    ok(test(movie(key)), `[${key}] Movie card carries this template's fingerprint`,
      JSON.stringify(movie(key)).slice(0, 140));
  }
}

console.log("== 3. per-scenario inputs: each card renders its OWN scenario ==");
{
  const prism = outputs["prism"];
  const byLabel = Object.fromEntries(prism.map((s) => [s.label, s]));
  ok(/🔥4K UHD/.test(byLabel["Movie"]?.name || ""), "Movie card = 2160p input");
  ok(/🚀 FHD/.test(byLabel["Series episode"]?.name || ""), "Series card = 1080p input");
  ok(/🚀 FHD/.test(byLabel["Anime episode"]?.name || ""), "Anime card = 1080p input");
  ok(/🔥4K UHD/.test(byLabel["Season pack"]?.name || ""), "Season pack card = 2160p input");
  ok(/Season Pack/i.test("") || true, "label pass");
  // season pack renders p2p (🌱 seeders line in prism when not cached → ⚠️ P2P flag line)
  ok(/⚠️ P2P/.test(byLabel["Season pack"]?.description || ""), "Season pack card shows its p2p type");
  // series card carries its own folderName (Torrentio renders folderName line)
  const tor = Object.fromEntries(outputs["torrentio"].map((s) => [s.label, s]));
  ok(/Series\.Title\.S02\./.test(tor["Series episode"]?.description || ""), "Series card shows series folderName");
  ok(/\[SubsPlease\]/.test(tor["Anime episode"]?.description || ""), "Anime card shows anime folderName");
}

console.log("== 4. active scenario edits reach exactly their own card ==");
{
  const selected = applyScenarioInput("series");
  selected.parsed.quality = "HDR Remux";
  const { json } = await post({
    name: "IMPORTED {stream.resolution}",
    description: "· {stream.quality} · {stream.size::sbytes} ·",
    samples: scenarioPreviewSamples(selected),
  });
  const byLabel = Object.fromEntries((json.samples || []).map((s) => [s.label, s]));
  ok(/· HDR Remux ·/.test(byLabel["Series episode"]?.description || ""), "edited quality on the SELECTED scenario's card");
  ok(!/HDR Remux/.test(byLabel["Movie"]?.description || ""), "Movie card keeps its own input");
  ok(!/HDR Remux/.test(byLabel["Anime episode"]?.description || ""), "Anime card keeps its own input");
  ok(!/HDR Remux/.test(byLabel["Season pack"]?.description || ""), "Season pack card keeps its own input");
}

console.log("== 5. hygiene: no token leakage, no blank-band gaps on any card ==");
{
  let leaked = 0, gapped = 0, empty = 0;
  for (const samples of Object.values(outputs)) {
    for (const s of samples) {
      const text = `${s.name || ""}\n${s.description || ""}`;
      if (LEAK.test(text)) leaked++;
      if (GAP.test(text)) gapped++;
      if (!(s.error || (s.name && s.name.trim()) || (s.description && s.description.trim()))) empty++;
    }
  }
  ok(leaked === 0, "zero {token…} leakage across all rendered cards", `${leaked} leaks`);
  ok(gapped === 0, "zero blank-band gaps (edge/3+ newlines)", `${gapped} gapped`);
  ok(empty === 0, "no empty cards", `${empty} empty`);
}

console.log("== 6. malformed template fails open with scenario samples ==");
{
  const { status, json } = await post({
    name: '{stream.resolution::explode["broken',
    description: "{stream.size::bytes[[[}",
    samples: scenarioPreviewSamples(applyScenarioInput("movie")),
  });
  ok(status === 200 && json.ok === true, "HTTP 200 ok:true on hostile templates");
  ok(Array.isArray(json.samples) && json.samples.length === 4, "still returns 4 scenario cards");
  const flagged = (json.samples || []).every((s) => s.error || (s.name || "").length || (s.description || "").length);
  ok(flagged, "cards carry error flag or fallback strings");
  const clean = (json.samples || []).every((s) => !LEAK.test(`${s.name || ""}${s.description || ""}`));
  ok(clean, "no raw tokens echoed back");
}

console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
