#!/usr/bin/env node
// Task 107 — the three UI asks, proven against the shipped bundle + live API:
//   1. WIDTH: .content opens to 1680px (was 1100px) so the Formatter's
//      Editor/Saved/Preview sections span the same full width as Filtering.
//   2. SAVE BESIDE EXPORT JSON: a Save button next to Export JSON opens a
//      naming dialog; confirming stores the format in the saved library,
//      applies it, and lands on the Saved tab with the entry selected.
//   3. SELECTABLE SAVED FORMATS: the Saved list is a listbox — the applied
//      format carries an active highlight (✓ + accent border), selecting a
//      saved format applies it to the editor AND the addon config, and any
//      hand edit / preset / Default / JSON import / delete clears the state.
//   4. SEASON PACK folderName: the scenario carries its OWN season-pack
//      folder (the base movie folderName no longer leaks — user-requested
//      change of the reference's same-to-same quirk), with the LS preview
//      store bumped v3→v4 so stale entries can't resurrect the old value.
import { readFileSync } from "node:fs";

const BASE = process.env.BASE || "http://localhost:7100";
const ROOT = process.cwd();
const JS = `${ROOT}/public/configure.js`;
const CSS = `${ROOT}/public/configure.css`;
const HTML = `${ROOT}/public/configure.html`;
let pass = 0, fail = 0;
const ok = (cond, label, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};

const js = readFileSync(JS, "utf8");
const css = readFileSync(CSS, "utf8");
const html = readFileSync(HTML, "utf8");

console.log("== 1. width: the content column opens to 1680px ==");
ok(css.includes("max-width: 1680px"), ".content max-width is 1680px");
ok(!css.includes("max-width: 1100px;"), "the old 1100px content cap declaration is gone (the @media breakpoint is unrelated)");
ok(/\.content \{[^}]*max-width: 1680px[^}]*\}/.test(css), "the cap is on .content itself (every tab widens together)");

console.log("== 2. Editor toolbar: Import → Export → Save → Reset (Task 169 dual-path Save) ==");
{
  // Task 136 moved Import to a device file picker and Task 169 gave Save a
  // dual path (in-place update of a modified saved format vs the naming
  // dialog) — the 2026-10 hunt wave-2 re-anchored these pins to the CURRENT
  // toolbar truth (the old Import-JSON/preset-chip anchors died in
  // Task 136 and were pre-existing stale, proven by 9d07104 A/B).
  const rowStart = js.indexOf('formatterImportRef.current?.click()');
  const rowEnd = js.indexOf('handleUseDefaultFormatter', rowStart);
  ok(rowStart > 0 && rowEnd > rowStart, "editor action row found (Import→Reset window)");
  const row = js.slice(rowStart, rowEnd);
  const exportIdx = row.indexOf("onClick: exportFormatterFile");
  const saveIdx = row.indexOf("savedEditDirty ? updateSavedTemplateInPlace : openSaveDialog");
  ok(exportIdx > -1 && saveIdx > exportIdx, "Save sits right AFTER Export in the same toolbar", `export@${exportIdx} save@${saveIdx}`);
  ok(row.includes('tool-button is-primary'), "Save is the standout primary tool-button");
  ok(row.includes("you'll pick a name"), "Save tooltip explains the naming dialog");
  ok(row.includes('updateSavedTemplateInPlace'), "Task 169: Save writes a modified saved format in place (no dialog)");
  ok(js.includes("const Bookmark = (p) =>"), "Bookmark icon is defined (no missing component)");
}

console.log("== 3. naming dialog: tap Save → name it → saved + applied ==");
{
  ok(js.includes('const [saveDialogOpen, setSaveDialogOpen] = useState(false);'), "saveDialogOpen state exists");
  ok(js.includes('const [saveDialogName, setSaveDialogName] = useState("");'), "saveDialogName state exists");
  ok(js.includes('const [saveDialogError, setSaveDialogError] = useState("");'), "saveDialogError state exists");
  ok(js.includes("function openSaveDialog() {"), "openSaveDialog() exists");
  ok(js.includes("function confirmSaveDialog() {"), "confirmSaveDialog() exists");
  ok(js.includes('saveDialogOpen ? h("div", { className: "install-modal-backdrop"'), "dialog renders in the modal backdrop");
  ok(js.includes('"Save this format"'), "dialog title is Save-this-format");
  ok(js.includes('autoFocus: true, value: saveDialogName'), "name input autofocused and bound to the dialog state");
  ok(js.includes('if (e.key === "Enter") { e.preventDefault(); confirmSaveDialog(); }'), "Enter confirms the dialog");
  ok(js.includes('if (e.key === "Escape") setSaveDialogOpen(false);'), "Escape cancels the dialog");
  ok(js.includes('onClick: confirmSaveDialog }, renameDialogId ? "Rename" : "Save format")'), "Save/Rename button wires confirmSaveDialog (Task 108: same dialog doubles as rename)");
  ok(js.includes('setSaveDialogError("Give this format a name first.");'), "empty name is rejected with a visible error");
  ok(js.includes('placeholder: "e.g. My Torrentio look"'), "placeholder suggests a name");
  // Task 108: rename + reorder wiring on the saved-format chips
  ok(js.includes("function openRenameDialog(id) {"), "openRenameDialog exists");
  ok(js.includes("function moveTemplate(id, dir) {"), "moveTemplate exists");
  ok(js.includes('renameDialogId ? "Rename this format" : "Save this format"'), "dialog title switches save↔rename");
  ok(js.includes('"aria-label": `Rename ${t.label}`'), "rename button wired per saved chip");
  ok(js.includes("onClick: () => moveTemplate(t.id, -1)"), "move-left button wired");
  ok(js.includes("onClick: () => moveTemplate(t.id, 1)"), "move-right button wired");
  ok(js.includes("disabled: i === 0"), "move-left disabled on the first entry");
  ok(js.includes("disabled: i === savedTemplates.length - 1"), "move-right disabled on the last entry");
  ok(js.includes("persistTemplates(savedTemplates.map((t) => (t.id === renameDialogId ? { ...t, label } : t)))"), "rename persists through persistTemplates");
  ok(js.includes("[list[index], list[target]] = [list[target], list[index]];"), "reorder swaps adjacent entries in place");
  // confirmSaveDialog body: persists, marks active, closes, lands on Saved
  const fnStart = js.indexOf("function confirmSaveDialog() {");
  const fnBody = js.slice(fnStart, js.indexOf("\n  }", fnStart));
  ok(/persistTemplates\(\[\.\.\.savedTemplates, entry\]\)/.test(fnBody), "confirm stores the entry in the saved library");
  ok(fnBody.includes("setActiveTemplateId(entry.id)"), "confirm marks the new entry as the applied format");
  ok(fnBody.includes('setFormatterUiTab("saved")'), "confirm lands the user on the Saved tab");
  ok(fnBody.includes("setSaveDialogOpen(false)"), "confirm closes the dialog");
}

console.log("== 4. saved formats selectable + applying ==");
{
  ok(js.includes('const [activeTemplateId, setActiveTemplateId] = useState(null);'), "activeTemplateId tracks the applied format");
  ok(js.includes('role: "listbox", "aria-label": "Saved formats"'), "Saved list is a real listbox");
  ok(js.includes('"aria-selected": isActive'), "each entry exposes aria-selected");
  ok(js.includes('fontWeight: isActive ? 700 : 500'), "applied entry gets the bold active label (Task 109 numbered rows)");
  ok(js.includes('isActive ? "1px solid var(--accent)" : "1px solid var(--line)"'), "applied entry gets the accent border");
  ok(js.includes('isActive ? "✓ " : ""'), "applied entry is marked with ✓");
  ok(js.includes('title: isActive ? "Applied — this format is active" : "Apply this format"'), "tooltips explain select = apply");
  ok(js.includes('onClick: () => loadTemplate(t.id)'), "selecting an entry applies it");
  // loadTemplate applies to editor + preview + marks active
  const loadStart = js.indexOf("function loadTemplate(id) {");
  const loadBody = js.slice(loadStart, js.indexOf("\n  }", loadStart));
  ok(loadBody.includes("setFormatterName(entry.name || \"\")") && loadBody.includes("setFormatterDescription(entry.description || \"\")"), "apply loads the saved templates into the editor");
  ok(loadBody.includes("setActiveTemplateId(id)"), "apply marks the entry active");
  ok(loadBody.includes("scheduleFormatterPreview({ name: entry.name || \"\", description: entry.description || \"\" })"), "apply refreshes the live preview");
  ok(loadBody.includes('Applied "${entry.label}" — this format is now active.'), "apply message says APPLIED");
  // clearing the active state — the count grew with the Task-169 in-place
  // save path and the Task-368 import sites (hand edits ×2, Default, preset
  // flip, import, Saved-tab row actions…): every saved-format-leave path
  // must clear the applied state, so the pin stays EXACT on the live count.
  ok((js.match(/setActiveTemplateId\(null\)/g) || []).length === 8, "every leave path clears the applied state (8 current sites)", String((js.match(/setActiveTemplateId\(null\)/g) || []).length));
  ok(js.includes("setActiveTemplateId((current) => (current === id ? null : current));"), "deleting the applied entry clears the state");
  // Task 196 REPLACED the old on-load auto-match (\"a saved format matching
  // the restored config starts selected\") BY DESIGN: the formatter boots to
  // the DEFAULT pair, nothing auto-applies, and login restores the UUID's
  // server copy. The pin now guards the Task-196 contract itself.
  ok(js.includes("useState(DEFAULT_FORMATTER_TEMPLATES.name)"), "Task 196: formatter boots to the DEFAULT pair (no auto-apply)");
  ok(js.includes("nothing auto-applies"), "Task 196: no-auto-apply contract is documented at the boot site");
  ok(js.includes("setActiveTemplateId(entry.id);"), "legacy Save-current path also marks its entry active");
}

console.log("== 5. season pack folderName: own value, no base inheritance ==");
{
  const start = js.indexOf("const PREVIEW_METADATA_DEFAULTS");
  const end = js.indexOf("const initialSelectedQualities", start);
  ok(start > 0 && end > start, "scenario block extractable");
  const { PREVIEW_SCENARIOS, applyScenarioInput } = new Function(`${js.slice(start, end)}
    return { PREVIEW_SCENARIOS, applyScenarioInput };`)();
  const sp = PREVIEW_SCENARIOS.find((s) => s.id === "season-pack");
  ok(sp && "folderName" in sp.input, "season-pack scenario defines its own folderName");
  ok(sp?.input?.folderName === "Series.Title.S02.2160p.WEB-DL.DV.HDR10.DDP5.1.H.265-GROUP", "season-pack folderName is the S02 pack folder", sp?.input?.folderName);
  ok(!/Movie\.Title/.test(sp?.input?.folderName || ""), "season-pack folderName is not the movie base value");
  const merged = applyScenarioInput("season-pack");
  ok(merged.folderName === "Series.Title.S02.2160p.WEB-DL.DV.HDR10.DDP5.1.H.265-GROUP", "merged season-pack input carries the pack folder");
  ok(applyScenarioInput("movie").folderName.includes("Movie.Title.2023"), "movie scenario keeps its own folderName (no regression)");
  ok(applyScenarioInput("series").folderName.includes("Series.Title.S02.1080p"), "series scenario keeps its own folderName (no regression)");
  // r30 PURGED the localStorage-v4 preview store entirely (previewInput is
  // memory-only — the unsaved draft dies on reload by design, which also
  // killed the localStorage attack surface the 2026-10 hunt verified). The
  // old v4 pins guard code that no longer exists; the pin is now the purge
  // itself.
  ok(!js.includes('raw?.version === 4') && !js.includes('{ version: 4, input: previewInput }'), "r30: no localStorage-v4 preview store remains");
  ok(js.includes("localStorage persist is GONE") || js.includes("memory-only"), "r30: memory-only preview state is documented");
}

console.log("== 6. shipped asset references ==");
// Hunt wave-2: the v=113 pins predate the Task-358 sha1-buster middleware
// (which rewrites numeric busters to content hashes at SERVE time — these
// are the SOURCE-file numbers) and had gone stale through v261/v265.
ok(html.includes("configure.css?v=261") && html.includes("configure.js?v=269"), "configure.html ships numbered busters (css v=261, js v=269)");

console.log("== 7. live API: the season-pack card renders the pack folder, movie card unchanged ==");
{
  const start = js.indexOf("const PREVIEW_METADATA_DEFAULTS");
  const end = js.indexOf("const initialSelectedQualities", start);
  const { PREVIEW_SCENARIOS, applyScenarioInput, buildScenarioSample } = new Function(`${js.slice(start, end)}
    return { PREVIEW_SCENARIOS, applyScenarioInput, buildScenarioSample };`)();
  const scenarioPreviewSamples = (input) => {
    const scenario = PREVIEW_SCENARIOS.find((s) => s.id === (input?.scenario || "movie")) || PREVIEW_SCENARIOS[0];
    return [buildScenarioSample(input, scenario.label)];
  };
  const post = async (body) => {
    const r = await fetch(`${BASE}/api/formatter-preview`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  const probe = { name: "T {stream.resolution}", description: "F {stream.filename} | FN {stream.folderName}" };
  const LEAK = /\{(?:stream|addon|service|metadata|config|user|tools|debug)\./;
  const GAP = /^\n|\n\s*\n\s*\n|\n$/;

  const sp = await post({ ...probe, samples: scenarioPreviewSamples(applyScenarioInput("season-pack")) });
  ok(sp.status === 200 && sp.json.ok, "season-pack preview POST ok");
  const spText = `${sp.json.samples?.[0]?.name || ""}\n${sp.json.samples?.[0]?.description || ""}`;
  ok(/FN Series\.Title\.S02\.2160p\.WEB-DL\.DV\.HDR10/.test(spText), "engine renders the season-pack folder", spText.slice(0, 160));
  ok(!/Movie\.Title\.2023/.test(spText), "engine output has zero movie-base folderName");
  ok(!/S02E05|\[SubsPlease\]/.test(spText), "no other scenario's input leaks in");

  const mv = await post({ ...probe, samples: scenarioPreviewSamples(applyScenarioInput("movie")) });
  const mvText = `${mv.json.samples?.[0]?.name || ""}\n${mv.json.samples?.[0]?.description || ""}`;
  ok(/FN Movie\.Title\.2023\.2160p/.test(mvText), "movie card still shows the movie folder (no regression)");

  // default real-world template still renders the season-pack look end-to-end
  const spReal = await post({
    name: "{stream.quality} - {stream.title}",
    description: "{?{stream.folderName}?}\n{?{stream.filename}?}\n{stream.size::>0[\"💾{stream.size::bytes2}\"||\"\"]}{?👤{stream.seeders}?}",
    samples: scenarioPreviewSamples(applyScenarioInput("season-pack")),
  });
  const spRealText = `${spReal.json.samples?.[0]?.name || ""}\n${spReal.json.samples?.[0]?.description || ""}`;
  ok(spReal.json.ok && !GAP.test(spReal.json.samples?.[0]?.description || ""), "real-world template: no blank-band gaps");
  ok(!LEAK.test(spRealText), "real-world template: zero token leakage");
  ok(/Series\.Title\.S02\.2160p/.test(spRealText), "real-world template shows the pack folder line");
}

console.log(`\ntask107_ui_save_flow: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
