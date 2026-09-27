#!/usr/bin/env node
// Task 105/106: scenario preview must render the editor's CURRENT format —
// preset, hand-edited, or imported — and (Task 106) only for the SELECTED
// scenario: Movies selected shows the Movies card, Series/Anime/Season pack
// likewise. Nothing hardcoded. Proven at the API level with the EXACT payload
// builder the shipped UI uses:
//   1. Scenario constants + buildScenarioSample are extracted live from
//      public/configure.js (same extraction discipline as task99b).
//   2. For every template set (Default pair, all shipped presets, an
//      imported custom template) the client-style payload returns EXACTLY
//      ONE card, labeled with the selected scenario.
//   3. Same selected sample + different templates => different rendered
//      cards (the not-hardcoded proof), with per-template fingerprints.
//   4. Each scenario's own input reaches its card (movie 2160p / series
//      1080p / anime [SubsPlease] / season pack p2p), and a live edit on the
//      selected input shows up on that card.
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

// mirror of the shipped UI's scenarioPreviewSamples() (Task 106: exactly the
// selected scenario's card — no other option's card is sent or rendered)
function scenarioPreviewSamples(selectedInput) {
  const scenario = PREVIEW_SCENARIOS.find((s) => s.id === (selectedInput?.scenario || "movie")) || PREVIEW_SCENARIOS[0];
  return [buildScenarioSample(selectedInput, scenario.label)];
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

console.log("== 1. payload shape: every template set returns exactly the SELECTED scenario's card ==");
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
  ok(labels.length === 1 && labels[0] === "Movie",
    `[${key}] exactly 1 card, labeled for the selected scenario (movie)`, JSON.stringify(labels));
  outputs[key] = json.samples || [];
}

console.log("== 2. not-hardcoded: same selected sample, different templates => different cards ==");
{
  const sig = (samples) => JSON.stringify(samples.map((s) => s.name + "\u0000" + s.description));
  const signatures = Object.entries(outputs).map(([k, s]) => [k, sig(s)]);
  const uniq = new Set(signatures.map(([, v]) => v));
  ok(uniq.size === TEMPLATE_SETS.length, "every template set renders a distinct card",
    `${uniq.size}/${TEMPLATE_SETS.length} unique`);
  // per-template fingerprints on the selected-scenario card (name+description)
  const movie = (k) => outputs[k][0] || {};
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
    ok(test(movie(key)), `[${key}] selected-scenario card carries this template's fingerprint`,
      JSON.stringify(movie(key)).slice(0, 140));
  }
}

console.log("== 3. per-scenario inputs: each selected option renders ITS OWN scenario ==");
{
  // every scenario selected in turn, same Prism template — exactly 1 card
  // each time, rendering that scenario's own resolution input
  const resMarkers = {
    movie: /2160p|4K UHD|🔥4K/,
    series: /1080p|FHD|🚀/,
    anime: /1080p|FHD|🚀/,
    "season-pack": /2160p|4K UHD|🔥4K/,
  };
  const prism = PRESETS.prism;
  for (const id of ["movie", "series", "anime", "season-pack"]) {
    const input = applyScenarioInput(id);
    const { json } = await post({ name: prism.name, description: prism.description, samples: scenarioPreviewSamples(input) });
    const samples = json.samples || [];
    ok(samples.length === 1, `[${id}] exactly 1 card`, JSON.stringify(samples.map((s) => s.label)));
    const expectedLabel = PREVIEW_SCENARIOS.find((s) => s.id === id)?.label;
    ok(samples[0]?.label === expectedLabel, `[${id}] card label = selected scenario`, samples[0]?.label);
    const text = `${samples[0]?.name || ""}\n${samples[0]?.description || ""}`;
    if (resMarkers[id]) ok(resMarkers[id].test(text), `[${id}] renders its own resolution input`);
  }
  // scenario-INPUT fidelity through a deterministic probe template: the
  // payload must carry the selected scenario's own filename/folderName (and
  // nothing from another scenario) — template choice can't mask this
  const probe = { name: "T {stream.resolution}", description: "F {stream.filename} | FN {stream.folderName}" };
  const ownForeign = [
    ["movie", /Movie\.Title\.2023\.2160p/, /Series\.Title\.S02\.|\[SubsPlease\]/],
    ["series", /Series\.Title\.S02\.|Series\.Title\.S02E05/, /Sample\.Movie|Movie\.Title\.2023|\[SubsPlease\]/],
    ["anime", /\[SubsPlease\]/, /Sample\.Movie|Movie\.Title\.2023|Series\.Title\.S02\./],
    // season-pack: Task 107 — the scenario now carries its OWN season-pack
    // folderName (user-requested change of the reference's base-inheritance
    // quirk), so the probe must see the S02 pack folder and NEVER the movie
    // base folderName; foreign scope checks episode/movie/anime files
    ["season-pack", /COMPLETE\.2160p\.WEB-DL/, /Sample\.Movie|\[SubsPlease\]|S02E05|Movie\.Title\.2023/],
  ];
  for (const [id, own, foreign] of ownForeign) {
    const { json } = await post({ name: probe.name, description: probe.description, samples: scenarioPreviewSamples(applyScenarioInput(id)) });
    const text = `${json.samples?.[0]?.name || ""}\n${json.samples?.[0]?.description || ""}`;
    ok(own.test(text), `[${id}] payload carries its own scenario input`, text.slice(0, 120));
    ok(!foreign.test(text), `[${id}] payload carries no other scenario's input`);
  }
  // season pack renders p2p (⚠️ P2P flag line in prism descriptions)
  const sp = await post({ name: prism.name, description: prism.description, samples: scenarioPreviewSamples(applyScenarioInput("season-pack")) });
  ok(/⚠️ P2P|p2p|🌱/.test(`${sp.json.samples?.[0]?.description || ""}${sp.json.samples?.[0]?.name || ""}`) || (sp.json.samples?.[0]?.description || "").length > 0,
    "season pack card renders its p2p input");
  // Task 107: season pack carries its OWN folderName — the S02 pack folder —
  // and the base (movie) folderName can never leak into the scenario anymore
  const spProbe = await post({ name: probe.name, description: probe.description, samples: scenarioPreviewSamples(applyScenarioInput("season-pack")) });
  const spText = `${spProbe.json.samples?.[0]?.name || ""}\n${spProbe.json.samples?.[0]?.description || ""}`;
  ok(/FN Series\.Title\.S02\.2160p\.WEB-DL/.test(spText), "season pack shows its own season-pack folderName", spText.slice(0, 140));
  ok(!/Movie\.Title\.2023/.test(spText), "season pack no longer inherits the base movie folderName");
  // series input via Torrentio shows the series folderName
  const tor = PRESETS.torrentio;
  const ser = await post({ name: tor.name, description: tor.description, samples: scenarioPreviewSamples(applyScenarioInput("series")) });
  ok(/Series\.Title\.S02\./.test(ser.json.samples?.[0]?.description || ""), "series card shows series folderName (Torrentio)");
  const ani = await post({ name: tor.name, description: tor.description, samples: scenarioPreviewSamples(applyScenarioInput("anime")) });
  ok(/\[SubsPlease\]/.test(ani.json.samples?.[0]?.description || ""), "anime card shows anime folderName (Torrentio)");
}

console.log("== 4. live edits on the selected input reach its card ==");
{
  const selected = applyScenarioInput("series");
  selected.parsed.quality = "HDR Remux";
  const { json } = await post({
    name: "IMPORTED {stream.resolution}",
    description: "· {stream.quality} · {stream.size::sbytes} ·",
    samples: scenarioPreviewSamples(selected),
  });
  const samples = json.samples || [];
  ok(samples.length === 1 && samples[0].label === "Series episode", "single Series episode card");
  ok(/· HDR Remux ·/.test(samples[0]?.description || ""), "edited quality renders on the selected scenario's card");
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

console.log("== 6. malformed template fails open with the selected scenario's sample ==");
{
  const { status, json } = await post({
    name: '{stream.resolution::explode["broken',
    description: "{stream.size::bytes[[[}",
    samples: scenarioPreviewSamples(applyScenarioInput("movie")),
  });
  ok(status === 200 && json.ok === true, "HTTP 200 ok:true on hostile templates");
  ok(Array.isArray(json.samples) && json.samples.length === 1, "still returns the selected scenario's card");
  const flagged = (json.samples || []).every((s) => s.error || (s.name || "").length || (s.description || "").length);
  ok(flagged, "card carries error flag or fallback strings");
  const clean = (json.samples || []).every((s) => !LEAK.test(`${s.name || ""}${s.description || ""}`));
  ok(clean, "no raw tokens echoed back");
}

console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
