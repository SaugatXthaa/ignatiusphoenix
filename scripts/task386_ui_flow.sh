#!/bin/bash
# Task 386 — REAL-UI E2E of the USER'S EXACT reported flow, with the USER'S
# EXACT uploaded format (phoenix-format-mine-20261028-134718.json):
#   U1  the shipped browser engine exposes honest validation
#       (validateTemplate('{stream.server}…') flags the unknown field — the
#       exact dead token the Task-225 injector used to plant)
#   U2  a format carrying that real invalid token is saved → the UI says
#       INVALID with the engine's own diagnostic (never "working")
#   U3  the USER'S exact pair saves CLEAN (no INVALID claim — truthful)
#       and lands in the Saved tab already applied/selected
#   U4  the user's pair renders in the editor preview with the REAL source
#       name (4KHDHub via {addon.name}) and zero invalid_expression markers
#   U5  zero page errors
# (The refresh+re-login restore half rides the Turso account store — PROD E2E
# after deploy; locally the vm pins + server E2E in task386_saved_loop_local
# cover the restore rule and the marker roundtrip.)
set -u
BASE="http://127.0.0.1:7163"
export AGENT_BROWSER_SESSION=task386flow
UPLOADED_B64=$(base64 -w0 /home/z/my-project/upload/phoenix-format-mine-20261028-134718.json)

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }
SET_TAS='(() => { const o=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob("__B64__"),c=>c.charCodeAt(0)))); const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set; const tas=[...document.querySelectorAll("textarea")]; const n=tas.find(t=>(t.placeholder||"").includes("stream name")); const d=tas.find(t=>(t.placeholder||"").includes("stream description")); if(!n||!d) return "ta-missing"; set.call(n, o.name); n.dispatchEvent(new Event("input",{bubbles:true})); set.call(d, o.description); d.dispatchEvent(new Event("input",{bubbles:true})); return "set:"+o.name.length+"/"+o.description.length; })()'

pkill -f "node src/index.js" >/dev/null 2>&1; sleep 1
PORT=7163 nohup node src/index.js > /tmp/task386_ui_server.log 2>&1 &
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
ok "U0 app mounts" "$([[ "$MOUNTED" == mounted:* ]] && echo 1 || echo 0)" "$MOUNTED"
agent-browser eval "(() => { window.__t386 = { errors: [] }; window.addEventListener('error', (e) => window.__t386.errors.push('page:' + e.message)); return 'ok'; })()" >/dev/null 2>&1
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5

# ── U1: the shipped engine exposes honest validation ──
U1=$(agent-browser eval "(() => { const E=window.PhoenixFormatterEngine; if(!E||typeof E.validateTemplate!=='function') return 'engine-missing'; const bad=E.validateTemplate('{stream.server} • {addon.name}'); return JSON.stringify({ badCount: bad.length, msg: bad[0]?String(bad[0].message):'' }); })()" 2>/dev/null)
U1=$(unq "$U1")
ok "U1 shipped engine validates honestly ({stream.server} flagged)" "$(echo "$U1" | grep -q '"badCount":1' && echo "$U1" | grep -q 'stream.server' && echo 1 || echo 0)" "$U1"

# ── U2: a REAL invalid format says INVALID at creation (never "working") ──
agent-browser eval "(() => { const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set; const tas=[...document.querySelectorAll('textarea')]; const n=tas.find(t=>(t.placeholder||'').includes('stream name')); const d=tas.find(t=>(t.placeholder||'').includes('stream description')); set.call(n,'{stream.server} • {addon.name}'); n.dispatchEvent(new Event('input',{bubbles:true})); set.call(d,'{stream.resolution}'); d.dispatchEvent(new Event('input',{bubbles:true})); return 'bad-set'; })()" >/dev/null 2>&1
sleep 0.8
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.textContent||'').trim().endsWith('Save') && (x.title||'').includes('Save these templates')); if(b){b.click(); return 'dialog';} return 'missing'; })()" >/dev/null 2>&1
sleep 1
agent-browser eval "(() => { const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const target=document.querySelector('[aria-label=\"Format name\"]'); if(!target) return 'name-input-missing'; s.call(target, 'Bad386'); target.dispatchEvent(new Event('input',{bubbles:true})); return 'named'; })()" >/dev/null 2>&1
sleep 0.5
agent-browser eval "(() => { const dlg=document.querySelector('.install-modal-backdrop'); if(!dlg) return 'dlg-missing'; const btn=[...dlg.querySelectorAll('button')].find(b => (b.textContent||'').trim()==='Save format'); if(!btn) return 'btn-missing'; btn.click(); return 'saved'; })()" >/dev/null 2>&1
sleep 2
U2=$(agent-browser eval "(() => { const txt=document.body.innerText; return JSON.stringify({ invalid: txt.includes('INVALID format'), diag: txt.includes('unknown field') && txt.includes('stream.server'), row: txt.includes('Bad386') }); })()" 2>/dev/null)
U2=$(unq "$U2")
ok "U2 invalid format reports INVALID + the engine diagnostic at save time" "$(echo "$U2" | grep -q '"invalid":true' && echo "$U2" | grep -q '"diag":true' && echo 1 || echo 0)" "$U2"

# fresh mount for the user's exact flow (library boots empty without a login — Task 198)
agent-browser close --all >/dev/null 2>&1
sleep 1
agent-browser open "$BASE/" --viewport 430x932 >/dev/null 2>&1
for i in $(seq 1 40); do
  M=$(agent-browser eval "document.querySelectorAll('button').length" 2>/dev/null | tr -d '"')
  [[ "$M" =~ ^[0-9]+$ ]] && [ "$M" -gt 5 ] && break
  sleep 1
done
agent-browser eval "(() => { window.__t386 = { errors: [] }; window.addEventListener('error', (e) => window.__t386.errors.push('page:' + e.message)); return 'ok'; })()" >/dev/null 2>&1
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5

# ── U3: the USER'S EXACT format saves CLEAN and lands applied/selected ──
SET_EVAL=${SET_TAS/__B64__/$UPLOADED_B64}
U3SET=$(agent-browser eval "$SET_EVAL" 2>/dev/null)
U3SET=$(unq "$U3SET")
ok "U3a user's exact templates set into the editor" "$(echo "$U3SET" | grep -q '^set:414/2722' && echo 1 || echo 0)" "$U3SET"
sleep 1
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.textContent||'').trim().endsWith('Save') && (x.title||'').includes('Save these templates')); if(b){b.click(); return 'dialog';} return 'missing'; })()" >/dev/null 2>&1
sleep 1
agent-browser eval "(() => { const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const target=document.querySelector('[aria-label=\"Format name\"]'); if(!target) return 'name-input-missing'; s.call(target, 'Mine386'); target.dispatchEvent(new Event('input',{bubbles:true})); return 'named'; })()" >/dev/null 2>&1
sleep 0.5
agent-browser eval "(() => { const dlg=document.querySelector('.install-modal-backdrop'); if(!dlg) return 'dlg-missing'; const btn=[...dlg.querySelectorAll('button')].find(b => (b.textContent||'').trim()==='Save format'); if(!btn) return 'btn-missing'; btn.click(); return 'saved'; })()" >/dev/null 2>&1
sleep 2.5
U3=$(agent-browser eval "(() => { const lb=document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]'); if(!lb) return JSON.stringify({list:0, txt:document.body.innerText.slice(0,120)}); const row=[...lb.querySelectorAll('[role=\"option\"]')].find(r => (r.textContent||'').includes('Mine386')); if(!row) return JSON.stringify({row:0}); const txt=document.body.innerText; return JSON.stringify({ active: row.getAttribute('aria-selected')==='true'?1:0, appliedMsg: txt.includes('applied and selected')?1:0, noInvalid: txt.includes('INVALID format')?0:1 }); })()" 2>/dev/null)
U3=$(unq "$U3")
ok "U3b user's format saved applied+selected with NO false INVALID claim" "$(echo "$U3" | grep -q '"active":1' && echo "$U3" | grep -q '"appliedMsg":1' && echo "$U3" | grep -q '"noInvalid":1' && echo 1 || echo 0)" "$U3"

# ── U4: the user's pair renders the REAL source name with zero error markers ──
# (Save-new lands on the Saved tab — the editor preview cards only mount there;
#  the same render already proved byte-identical server-side in §2.10/2.11)
agent-browser eval "(() => { document.querySelector('button[data-tab=\"editor\"]').click(); return 'editor'; })()" >/dev/null 2>&1
sleep 2
U4=$(agent-browser eval "'src=' + (document.body.innerText.includes('4KHDHub') ? 1 : 0) + ' res=' + (document.body.innerText.includes('4K UHD') ? 1 : 0) + ' err=' + (document.body.innerText.includes('invalid_expression') ? 1 : 0)" 2>/dev/null)
ok "U4 preview renders {addon.name}=4KHDHub + 4K UHD, zero invalid_expression" "$(echo "$U4" | grep -q 'src=1' && echo "$U4" | grep -q 'res=1' && echo "$U4" | grep -q 'err=0' && echo 1 || echo 0)" "$(unq "$U4")"

# ── U5: zero page errors ──
NERR=$(agent-browser eval "window.__t386.errors.length" 2>/dev/null | tr -d '"')
ok "U5 zero page errors" "$([[ "$NERR" == 0 ]] && echo 1 || echo 0)" "errors=$NERR"

agent-browser close --all >/dev/null 2>&1
pkill -f "node src/index.js" >/dev/null 2>&1
echo
echo "═══ TASK386 UI FLOW: $pass PASS / $fail FAIL ═══"
exit $fail
