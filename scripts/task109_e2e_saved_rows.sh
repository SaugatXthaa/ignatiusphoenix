#!/usr/bin/env bash
# Task 109 — Browser E2E for the redesigned Saved tab (numbered provider-order-style
# rows, per-format export beside rename, removal of Name-this-template / Save current /
# Export file), plus page-fit (no horizontal slide) at 390px and 1920px.
# Runs against http://localhost:7107 (local phoenix-analysis build, v=112).
# Assertions parse eval output with python (no whitespace mangling).
set -u
BASE="${BASE:-http://localhost:7107}"
PASS=0; FAIL=0
# jhas '<json>' '<python boolean expr over dict d>' — exits 0 when true
# agent-browser eval wraps JSON.stringify results in an extra quoted layer,
# so decode twice when the first parse yields a string.
jhas() { python3 -c '
import json,sys
try:
    d=json.loads(sys.argv[1])
    if isinstance(d,str): d=json.loads(d)
    sys.exit(0 if eval(sys.argv[2]) else 1)
except SystemExit:
    raise
except Exception:
    sys.exit(1)' "$1" "$2"; }
ok() { if [ "$1" = "0" ]; then PASS=$((PASS+1)); echo "  PASS $2"; else FAIL=$((FAIL+1)); echo "  FAIL $2 ${3:-}"; fi; }
export AGENT_BROWSER_SESSION
AGENT_BROWSER_SESSION="$(agent-browser session id --scope worktree --prefix task109b 2>/dev/null)"
SHOTDIR="/home/z/my-project/phoenix-analysis/scripts/task109_shots"
mkdir -p "$SHOTDIR"
ev() { timeout 20 agent-browser eval "$@" 2>/dev/null; }
btn() { timeout 20 agent-browser eval "Array.from(document.querySelectorAll('button')).find(b => (b.textContent||'').trim().startsWith('$1'))?.click(); 'clicked'" 2>/dev/null; }
# the Editor's Save button (opens the naming dialog) — targeted by its unique title
# so "Save" can never collide with the "Saved (N)" sub-tab button
btn_save() { ev "document.querySelector('button.preset-chip[title^=\"Save these templates\"]')?.click(); 'clicked'"; }
# dialog_type: type into the naming dialog input via native setter (React-safe)
dialog_type() { ev "(() => { const i = document.querySelector('input[aria-label=\"Format name\"]'); if (!i) return 'no-input'; const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; s.call(i,'$1'); i.dispatchEvent(new Event('input',{bubbles:true})); return 'typed'; })()" >/dev/null; }
nav_formatter() { btn "Formatter" >/dev/null; sleep 0.8; }
open_saved() { nav_formatter; btn "Saved" >/dev/null; sleep 0.6; }
rows_json() { ev "JSON.stringify(Array.from(document.querySelectorAll('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"]')).map(r => ({ t: r.querySelector('button').textContent.trim(), sel: r.getAttribute('aria-selected') })))"; }

echo "== 1. fresh page @390px (iPhone width) =="
agent-browser set viewport 390 844 >/dev/null 2>&1
agent-browser open "$BASE/configure" >/dev/null 2>&1
sleep 2
ev "localStorage.clear(); 'cleared'" >/dev/null
agent-browser open "$BASE/configure" >/dev/null 2>&1
sleep 2.5
OUT=$(ev "JSON.stringify({ slide: document.documentElement.scrollWidth - window.innerWidth })")
jhas "$OUT" "d['slide']==0" ; ok $? "no horizontal page slide @390px"

echo "== 2. Save flow: naming dialog -> lands on Saved tab =="
nav_formatter
OUT=$(ev "JSON.stringify({ hasExport: Array.from(document.querySelectorAll('button')).some(b => (b.textContent||'').trim()==='Export JSON') })")
jhas "$OUT" "d['hasExport']" ; ok $? "Editor tab shows Export JSON button"
btn_save >/dev/null; sleep 0.6
OUT=$(ev "JSON.stringify({ dlg: Array.from(document.querySelectorAll('h2')).some(e => (e.textContent||'').includes('Save this format')) })")
jhas "$OUT" "d['dlg']" ; ok $? "naming dialog opens from Save beside Export JSON"
dialog_type "My Test Format A"
btn "Save format" >/dev/null; sleep 0.8
OUT=$(ev "JSON.stringify({
  onSaved: Array.from(document.querySelectorAll('button')).some(b => (b.textContent||'').trim().startsWith('Import file')),
  rows: Array.from(document.querySelectorAll('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"]')).length,
  rowText: (document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"] button')?.textContent||'').trim(),
  stale: document.body.innerText.includes('Name this template') || document.body.innerText.includes('Save current')
})")
jhas "$OUT" "d['onSaved']" ; ok $? "landed on Saved tab after save"
jhas "$OUT" "d['rows']==1" ; ok $? "one saved row rendered"
jhas "$OUT" "d['rowText']=='1. ✓ My Test Format A'" ; ok $? "row is numbered '1. ✓ My Test Format A'"
jhas "$OUT" "not d['stale']" ; ok $? "Name-this-template/Save-current gone from page"

echo "== 3. row size: bigger rows (0.9rem label, ~45px) =="
OUT=$(ev "JSON.stringify((() => { const row = document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"]'); const r = row.getBoundingClientRect(); return { h: Math.round(r.height), fs: getComputedStyle(row.querySelector('button')).fontSize }; })())")
jhas "$OUT" "d['fs']=='14.4px'" ; ok $? "label font 0.9rem = 14.4px"
jhas "$OUT" "40 <= d['h'] <= 59" ; ok $? "row height 40-59px (bigger than old chips)"

echo "== 4. second format + reorder (up/down) =="
btn "Editor" >/dev/null; sleep 0.5
btn "Torrentio" >/dev/null; sleep 0.5
btn_save >/dev/null; sleep 0.5
dialog_type "Torrentio Look"
btn "Save format" >/dev/null; sleep 0.8
OUT=$(rows_json)
jhas "$OUT" "d[0]['t']=='1. My Test Format A' and d[1]['t']=='2. ✓ Torrentio Look'" ; ok $? "two numbered rows, newest appended + selected"
ev "document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"] [aria-label=\"Move My Test Format A down\"]').click(); 'm'" >/dev/null
sleep 0.5
OUT=$(rows_json)
jhas "$OUT" "d[0]['t']=='1. ✓ Torrentio Look' and d[1]['t']=='2. My Test Format A'" ; ok $? "down-move reorders in place (applied ✓ rides along)"
OUT=$(ev "JSON.stringify((() => { const rows = document.querySelectorAll('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"]'); return { first: rows[0].querySelector('[aria-label\$=\"up\"]').disabled, last: rows[rows.length-1].querySelector('[aria-label\$=\"down\"]').disabled }; })())")
jhas "$OUT" "d['first'] and d['last']" ; ok $? "boundary move buttons disabled"

echo "== 5. rename via shared dialog =="
ev "document.querySelector('[aria-label=\"Rename Torrentio Look\"]').click(); 'rn'" >/dev/null
sleep 0.5
OUT=$(ev "JSON.stringify({ dlg: Array.from(document.querySelectorAll('h2')).some(e => (e.textContent||'').includes('Rename this format')) })")
jhas "$OUT" "d['dlg']" ; ok $? "dialog switches to rename mode"
dialog_type "Torrentio Style"
btn "Rename" >/dev/null; sleep 0.6
OUT=$(ev "JSON.stringify({ ok: document.body.innerText.includes('Torrentio Style') })")
jhas "$OUT" "d['ok']" ; ok $? "rename applied to row"

echo "== 6. per-format export (Download beside rename) =="
ev "window.__lastBlobText=null; const orig=URL.createObjectURL.bind(URL); URL.createObjectURL=(b)=>{ const u=orig(b); b.text().then(t=>{window.__lastBlobText=t;}); return u; }; 'stubbed'" >/dev/null
ev "document.querySelector('[aria-label=\"Export Torrentio Style\"]').click(); 'e'" >/dev/null
sleep 0.8
OUT=$(ev "JSON.stringify((() => { if (!window.__lastBlobText) return { got:false }; try { const p = JSON.parse(window.__lastBlobText); return { got:true, kind:p.kind, n:p.templates.length, label:p.templates[0].label }; } catch { return { got:true, parse:'fail' }; } })())")
jhas "$OUT" "d['got']" ; ok $? "export produced a JSON download"
jhas "$OUT" "d.get('kind')=='formatter-templates'" ; ok $? "export payload kind formatter-templates"
jhas "$OUT" "d.get('n')==1" ; ok $? "export contains exactly one format"
jhas "$OUT" "d.get('label')=='Torrentio Style'" ; ok $? "export payload is the clicked row's format"

echo "== 7. select applies; move up; persistence across reload =="
ev "(() => { const rows=document.querySelectorAll('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"]'); rows[1].querySelector('button').click(); return 'a'; })()" >/dev/null
sleep 0.6
OUT=$(rows_json)
jhas "$OUT" "d[1]['sel']=='true' and d[1]['t']=='2. ✓ My Test Format A'" ; ok $? "clicking a row applies it (✓ + aria-selected)"
ev "document.querySelector('[aria-label=\"Move My Test Format A up\"]').click(); 'm'" >/dev/null
sleep 0.5
OUT=$(ev "JSON.stringify({ ok: document.body.innerText.includes('1. ✓ My Test Format A') })")
jhas "$OUT" "d['ok']" ; ok $? "up-move works, applied state rides along"
agent-browser open "$BASE/configure" >/dev/null 2>&1
sleep 2.5
open_saved
OUT=$(ev "JSON.stringify((() => { const t=document.body.innerText; return { a: /1\. ✓ My Test Format A/.test(t), b: /2\. Torrentio Style/.test(t) }; })())")
jhas "$OUT" "d['a'] and d['b']" ; ok $? "reorder + rename + applied state persist across reload"

echo "== 8. Import file round-trip =="
OUT=$(ev "(() => { const json = JSON.stringify({ app:'PhoeniX', kind:'formatter-templates', version:1, templates:[{ id:'tX', label:'Imported Row', name:'{stream.title}', description:'{stream.quality}', savedAt:new Date().toISOString() }] }); const dt = new DataTransfer(); dt.items.add(new File([json], 'imp.json', { type:'application/json' })); const input = document.querySelector('input[type=file]'); if (!input) return JSON.stringify({ ok:false, why:'no-input' }); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles:true })); return JSON.stringify({ ok:true }); })()")
jhas "$OUT" "d['ok']" ; ok $? "file input receives the injected file"
sleep 0.8
OUT=$(ev "JSON.stringify({ ok: document.body.innerText.includes('Imported Row'), n: Array.from(document.querySelectorAll('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"]')).length })")
jhas "$OUT" "d['ok'] and d['n']==3" ; ok $? "Import file adds the exported format back (3 rows)"

echo "== 9. width parity + no slide @390px and @1920px =="
OUT=$(ev "JSON.stringify({ slide: document.documentElement.scrollWidth - window.innerWidth })")
jhas "$OUT" "d['slide']==0" ; ok $? "no horizontal slide @390px with rows"
agent-browser set viewport 1920 1080 >/dev/null 2>&1
agent-browser open "$BASE/configure" >/dev/null 2>&1
sleep 2.5
open_saved
OUT=$(ev "JSON.stringify({ slide: document.documentElement.scrollWidth - window.innerWidth, listW: Math.round(document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]')?.getBoundingClientRect().width || 0), contW: Math.round(document.querySelector('.content')?.getBoundingClientRect().width || 0) })")
jhas "$OUT" "d['slide']==0" ; ok $? "no horizontal slide @1920px"
jhas "$OUT" "d['listW']>=0.9*d['contW']" ; ok $? "saved list spans the section width @1920px ($OUT)"

echo "== 10. delete guard + per-row buttons all present =="
OUT=$(ev "JSON.stringify((() => { const row = document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"] [role=\"option\"]'); return Array.from(row.querySelectorAll('button')).map(b => b.getAttribute('aria-label') || b.textContent.trim()); })())")
jhas "$OUT" "sum(1 for l in d if (l or '').startswith('Move '))==2" ; ok $? "each row has Move up + Move down"
jhas "$OUT" "any((l or '').startswith('Rename ') for l in d) and any((l or '').startswith('Export ') for l in d) and any((l or '').startswith('Delete ') for l in d)" ; ok $? "row carries rename/export/delete beside the moves"

echo "== 11. page errors =="
ERRS=$(timeout 20 agent-browser errors 2>/dev/null | grep -cE "." || true)
[ "${ERRS:-0}" = "0" ] ; ok $? "zero page errors"

timeout 20 agent-browser screenshot "$SHOTDIR/task109_saved_tab.png" >/dev/null 2>&1
agent-browser close >/dev/null 2>&1
echo ""
echo "RESULT: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "ALL GREEN" || echo "HAS FAILURES"
exit $FAIL
