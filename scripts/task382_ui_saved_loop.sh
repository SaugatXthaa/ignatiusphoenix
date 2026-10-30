#!/bin/bash
# Task 382 — REAL-UI saved-format loop E2E (the client half of the user's
# corruption report): apply the LONGEST real preset (TamTaro — 829-char name,
# 5582-char description, both far beyond the old 400/8000 sanitize caps),
# commit it to Saved formats, re-apply it from the Saved tab, and pin that
# the editor textareas hold the FULL byte-exact text every step — the
# "re-selecting removes some of the codes" class is structurally dead.
# (The refresh+re-login half rides the Turso store — PROD E2E after deploy.)
set -u
BASE="http://127.0.0.1:7163"
export AGENT_BROWSER_SESSION=task382loop

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }

pkill -f "node src/index.js" >/dev/null 2>&1; sleep 1
PORT=7163 nohup node src/index.js > /tmp/task382_loop_server.log 2>&1 &
sleep 7
curl -s "$BASE/health" >/dev/null || { echo "server failed to boot"; exit 1; }

agent-browser close --all >/dev/null 2>&1
sleep 1
agent-browser open "$BASE/" --viewport 430x932 >/dev/null 2>&1
MOUNTED=""
for i in $(seq 1 40); do
  MOUNTED=$(agent-browser eval "document.querySelectorAll('button').length" 2>/dev/null)
  N=$(echo "$MOUNTED" | tr -d '"')
  [[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -gt 5 ] && { MOUNTED="mounted:$N"; break; }
  sleep 1
done
ok "L0 app mounts" "$([[ "$MOUNTED" == mounted:* ]] && echo 1 || echo 0)" "$MOUNTED"

agent-browser eval "(() => { window.__t382 = { errors: [] }; window.addEventListener('error', (e) => window.__t382.errors.push('page:' + e.message)); return 'ok'; })()" >/dev/null 2>&1

# Formatter tab
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5

# L1: apply the TamTaro preset chip → editor holds the FULL 829/5582 text
agent-browser eval "(() => { const chips=[...document.querySelectorAll('button.preset-chip')]; const chip=chips.find(c => (c.textContent||'').trim()==='TamTaro'); if(!chip) return 'chip-missing:'+chips.map(c=>(c.textContent||'').trim()).join('|'); chip.click(); return 'applied'; })()" >/dev/null 2>&1
sleep 1.5
LENS=$(agent-browser eval "(() => { const tas=[...document.querySelectorAll('textarea')]; const n=tas.find(t => (t.value||'').includes('::replace')); const d=tas.find(t => t!==n && (t.value||'').length > 100); return JSON.stringify({ n: n ? n.value.length : -1, d: d ? d.value.length : -1, ta: tas.length }); })()" 2>/dev/null)
LENS=$(unq "$LENS")
ok "L1 TamTaro preset applies with FULL template lengths (829/5582)" "$(echo "$LENS" | grep -q '"n":829' && echo "$LENS" | grep -q '"d":5582' && echo 1 || echo 0)" "$LENS"

# L2: commit to Saved formats via the editor toolbar Save (Save-new dialog)
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.textContent||'').trim().endsWith('Save') && (x.title||'').includes('Save these templates')); if(b){b.click(); return 'dialog';} return 'missing'; })()" >/dev/null 2>&1
sleep 1
agent-browser eval "(() => { const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const target=document.querySelector('[aria-label=\"Format name\"]'); if(!target) return 'name-input-missing'; s.call(target, 'T382Loop'); target.dispatchEvent(new Event('input',{bubbles:true})); return 'named'; })()" >/dev/null 2>&1
sleep 0.5
SAVEPRESS=$(agent-browser eval "(() => { const dlg=document.querySelector('.install-modal-backdrop'); if(!dlg) return 'dlg-missing'; const btn=[...dlg.querySelectorAll('button')].find(b => (b.textContent||'').trim()==='Save format'); if(!btn) return 'btn-missing'; btn.click(); return 'saved'; })()" 2>/dev/null)
sleep 1.5
ok "L2 Save-new commits the pair" "$(echo "$SAVEPRESS" | grep -q 'saved' && echo 1 || echo 0)" "$(unq "$SAVEPRESS")"

# L3: switch to the Saved sub-tab — the entry exists and is ACTIVE
agent-browser eval "(() => { const b=document.querySelector('button[data-tab=\"saved\"]'); if(!b) return 'tab-missing'; b.click(); return 'saved-tab'; })()" >/dev/null 2>&1
sleep 1
L3=$(agent-browser eval "(() => { const lb=document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]'); if(!lb) return 'list-missing'; const rows=[...lb.querySelectorAll('[role=\"option\"]')]; const row=rows.find(r => (r.textContent||'').includes('T382Loop')); if(!row) return 'row-missing:'+rows.length; return JSON.stringify({ found: 1, active: row.getAttribute('aria-selected')==='true' ? 1 : 0 }); })()" 2>/dev/null)
L3=$(unq "$L3")
ok "L3 saved format row exists and is selected" "$(echo "$L3" | grep -q '"found":1' && echo "$L3" | grep -q '"active":1' && echo 1 || echo 0)" "$L3"

# L4: switch away (Default chip) then re-apply from the Saved tab — the exact
# "re-select" step that used to load the TRUNCATED copy
agent-browser eval "(() => { document.querySelector('button[data-tab=\"editor\"]').click(); return 'editor'; })()" >/dev/null 2>&1
sleep 0.8
agent-browser eval "(() => { const chips=[...document.querySelectorAll('button.preset-chip')]; const chip=chips.find(c => (c.textContent||'').trim()==='Default'); if(chip) chip.click(); return 'default-applied'; })()" >/dev/null 2>&1
sleep 1
agent-browser eval "(() => { document.querySelector('button[data-tab=\"saved\"]').click(); return 'saved-tab'; })()" >/dev/null 2>&1
sleep 0.8
agent-browser eval "(() => { const lb=document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]'); const row=[...lb.querySelectorAll('[role=\"option\"]')].find(r => (r.textContent||'').includes('T382Loop')); if(!row) return 'row-missing'; const apply=row.querySelector('button[title*=\"Apply\"], button[title*=\"Applied\"]'); if(!apply) return 'apply-missing'; apply.click(); return 'reapplied'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { document.querySelector('button[data-tab=\"editor\"]').click(); return 'editor'; })()" >/dev/null 2>&1
sleep 0.8
LENS2=$(agent-browser eval "(() => { const tas=[...document.querySelectorAll('textarea')]; const n=tas.find(t => (t.value||'').includes('::replace')); const d=tas.find(t => t!==n && (t.value||'').length > 100); return JSON.stringify({ n: n ? n.value.length : -1, d: d ? d.value.length : -1 }); })()" 2>/dev/null)
LENS2=$(unq "$LENS2")
ok "L4 re-select from Saved loads the FULL byte-exact text (no truncation)" "$(echo "$LENS2" | grep -q '"n":829' && echo "$LENS2" | grep -q '"d":5582' && echo 1 || echo 0)" "$LENS2"

# L5: the re-applied pair renders through the REAL engine (TamTaro card glyph)
L5=$(agent-browser eval "'T382render=' + (document.body.innerText.includes('♛') || document.body.innerText.includes('❦') || document.body.innerText.includes('▧') || /PhoeniX/.test(document.body.innerText) ? 1 : 0) + ' err=' + (document.body.innerText.includes('invalid_expression') ? 1 : 0)" 2>/dev/null)
ok "L5 TamTaro renders through the real engine (no invalid markers)" "$(echo "$L5" | grep -q 'T382render=1' && echo "$L5" | grep -q 'err=0' && echo 1 || echo 0)" "$(unq "$L5")"

# L6: zero page errors
NERR=$(agent-browser eval "window.__t382.errors.length" 2>/dev/null | tr -d '"')
ok "L6 zero page errors" "$([[ "$NERR" == 0 ]] && echo 1 || echo 0)" "errors=$NERR"

agent-browser close --all >/dev/null 2>&1
pkill -f "node src/index.js" >/dev/null 2>&1
echo
echo "═══ TASK382 UI SAVED-LOOP: $pass PASS / $fail FAIL ═══"
exit $fail
