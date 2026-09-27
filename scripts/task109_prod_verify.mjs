#!/usr/bin/env node
// Task 109 — prod verify. Gates:
//   1. configure.html serves v=112 assets (cache-busted Task 109 bundle).
//   2. Served JS ships the redesigned Saved tab: numbered provider-order-style
//      rows (row buttons ↑/↓/✎/export/✕), per-format exportTemplateFile, and
//      the REMOVAL of the old Saved-tab controls (Name this template / Save
//      current / bulk Export file).
//   3. The Editor's Save-beside-Export-JSON flow and the shared save/rename
//      dialog remain intact (Task 107/108 contract).
//   4. Served CSS keeps the Task 107/108 width + no-slide guards.
// Run: BASE=https://... node scripts/task109_prod_verify.mjs
import { readFileSync } from "node:fs";

const BASE = process.env.PROD_BASE || "http://localhost:7100";
let pass = 0, fail = 0;
const ok = (cond, label, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};

async function get(path) {
  const r = await fetch(BASE + path);
  return { status: r.status, text: await r.text() };
}

console.log(`── gate: v=112 served at ${BASE} ──`);
let html = "", js = "", css = "", ready = false;
for (let i = 0; i < 60; i++) {
  try {
    const h = await get("/configure");
    if (h.status === 200 && h.text.includes("v=112")) { html = h.text; ready = true; break; }
  } catch {}
  await new Promise((r) => setTimeout(r, 5000));
}
ok(ready, "configure.html serves v=112 assets (deploy picked up)");
if (!ready) { console.log(`RESULT: ${pass} PASS / ${fail} FAIL (deploy gate not reached)`); process.exit(1); }

const jsRes = await get("/public/configure.js?v=112");
const cssRes = await get("/public/configure.css?v=112");
js = jsRes.text; css = cssRes.text;
ok(jsRes.status === 200 && js.includes("exportTemplateFile"), "served JS: per-format exportTemplateFile shipped");
ok(jsRes.status === 200 && cssRes.status === 200, "served assets reachable (js + css)");

console.log("== saved rows: numbered, bigger, provider-order style ==");
ok(js.includes("`${i + 1}. ${isActive ? \"✓ \" : \"\"}${t.label}`"), "row label is numbered with the applied ✓");
ok(js.includes('role: "listbox", "aria-label": "Saved formats"'), "saved list remains a real listbox");
ok(js.includes('"aria-selected": isActive'), "rows expose aria-selected");
ok(js.includes('fontWeight: isActive ? 700 : 500'), "applied row gets the bold label");
ok(js.includes('fontSize: "0.9rem"'), "row label is the bigger 0.9rem");
ok(js.includes('padding: "8px 12px"'), "rows use the roomier 8x12 padding");
ok(js.includes('display: "grid", gap: "6px", marginTop: "10px"'), "rows stack vertically like Provider order");

console.log("== per-row controls: move up/down, rename, export, delete ==");
ok(js.includes('onClick: () => moveTemplate(t.id, -1)') && js.includes('`Move ${t.label} up`'), "move up wired (provider-order style)");
ok(js.includes('onClick: () => moveTemplate(t.id, 1)') && js.includes('`Move ${t.label} down`'), "move down wired");
ok(js.includes('disabled: i === 0') && js.includes('disabled: i === savedTemplates.length - 1'), "boundary moves disabled");
ok(js.includes('"aria-label": `Rename ${t.label}`'), "rename button per row");
ok(js.includes('"aria-label": `Export ${t.label}`'), "EXPORT button per row (beside rename)");
ok(js.includes("onClick: () => exportTemplateFile(t.id) }, h(Download, { size: 14 })"), "export button uses the Download icon");
ok(js.includes('"aria-label": `Delete ${t.label}`'), "delete button per row");
ok(js.includes('kind: "formatter-templates", version: 1'), "export payload keeps the importer-compatible kind");
ok(js.includes("templates: [{ id: entry.id, label: entry.label, name: entry.name, description: entry.description, savedAt: entry.savedAt }]"), "export payload carries exactly the clicked format");

console.log("== removals: Saved tab no longer has the old controls ==");
ok(!js.includes('"Export file"'), "bulk 'Export file' button removed");
ok(!js.includes('"Save current"'), "'Save current' button removed");
ok(!js.includes("Name this template"), "'Name this template' input removed");
ok(!js.includes("function saveCurrentTemplate"), "dead saveCurrentTemplate() removed");
ok(!js.includes("function exportTemplatesFile"), "dead exportTemplatesFile() removed");
ok(js.includes('"Import file"'), "'Import file' kept");
ok(js.includes("function importTemplatesFile"), "import flow kept");

console.log("== Task 107/108 contracts intact ==");
ok(js.includes('"Save this format"') && js.includes('renameDialogId ? "Rename this format" : "Save this format"'), "save/rename dialog intact");
ok(js.includes('onClick: confirmSaveDialog }, renameDialogId ? "Rename" : "Save format")'), "dialog confirm dual-mode");
ok(js.includes("function loadTemplate(id) {"), "apply-on-select intact");
ok(js.includes("function openSaveDialog() {"), "Save beside Export JSON intact");
ok(js.includes("setSaveDialogOpen(false);\n    setFormatterUiTab(\"saved\")") || js.includes('setFormatterUiTab("saved")'), "confirm lands on the Saved tab");
ok(css.includes("max-width: 1680px"), "CSS: 1680px content width intact");
ok(css.includes("max-width: min(60ch, 100%)"), "CSS: tab-head shrink guard intact");
ok(css.includes("overflow-x: clip"), "CSS: no-slide overflow guard intact");

console.log(`\nRESULT: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
