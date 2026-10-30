#!/bin/bash
# Task 382 — PROD REAL-UI E2E: the FULL user story on the live Turso store.
# The user's exact corruption report: import → edit → save to Saved → save
# config → REFRESH + RE-LOGIN ⇒ templates mangled + saved format UNSELECTED;
# re-selecting stripped code. This drives the REAL page through the whole
# account chain with the LONGEST real preset (TamTaro 829/5582 — far beyond
# the old 400/8000 caps):
#   P1  account created via the real Save-Configuration → Create-Password flow
#   P2  TamTaro applied → editor holds 829/5582 (real engine renders)
#   P3  Save-new "ProdLoop" → Saved row SELECTED
#   P4  Save Configuration → persisted
#   P5  wipe cookies+localStorage → reload → signed out
#   P6  re-login (header Log-in icon → uuid+password) → the ACTIVE pair
#       restored INTACT (829/5582) AND the saved format STILL SELECTED
#   P7  re-apply from Saved → FULL byte-exact text (no truncation, no stripping)
#   P8  zero page errors; test account DELETED (cleanup)
set -u
BASE="https://ignatiusphoenix-7u20.onrender.com"
export AGENT_BROWSER_SESSION=task382prod
PW="t382prod-$(date +%s)-xk7"

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }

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
ok "P0 prod app mounts" "$([[ "$MOUNTED" == mounted:* ]] && echo 1 || echo 0)" "$MOUNTED"
agent-browser eval "(() => { window.__t382p = { errors: [] }; window.addEventListener('error', (e) => window.__t382p.errors.push('page:' + e.message)); return 'ok'; })()" >/dev/null 2>&1

# ── P1: real create flow (Save Configuration signed out → Create Password)
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null).find(x => /save configuration/i.test((x.textContent||'').trim())); if(b){b.click(); return 'save-pressed';} return 'save-missing'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const p1 = document.querySelector('#pw1-input'); const p2 = document.querySelector('#pw2-input'); if(!p1||!p2) return 'dialog-fields-missing'; s.call(p1, '$PW'); p1.dispatchEvent(new Event('input',{bubbles:true})); s.call(p2, '$PW'); p2.dispatchEvent(new Event('input',{bubbles:true})); return 'pw-filled'; })()" >/dev/null 2>&1
sleep 0.5
agent-browser eval "(() => { const d1 = document.querySelector('#pw1-input'); let root = d1; for (let i = 0; i < 10 && root; i++) { root = root.parentElement; const btn = root && [...root.querySelectorAll('button')].find(b => /save configuration/i.test((b.textContent||'').trim())); if (btn) { btn.click(); return 'create-submitted'; } } return 'create-submit-missing'; })()" >/dev/null 2>&1
sleep 6
UUID=$(unq "$(agent-browser eval "(() => { const m = (Object.values(localStorage).join(' ') + document.body.innerHTML).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); return (m || [''])[0]; })()" 2>/dev/null)")
ok "P1 account created via the real create-password flow" "$([[ "$UUID" =~ ^[0-9a-f]{8}- ]] && echo 1 || echo 0)" "${UUID:0:13}…"

# ── P2: TamTaro preset → full lengths in the editor
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { const chips=[...document.querySelectorAll('button.preset-chip')]; const chip=chips.find(c => (c.textContent||'').trim()==='TamTaro'); if(!chip) return 'chip-missing'; chip.click(); return 'applied'; })()" >/dev/null 2>&1
sleep 1.5
LENS=$(unq "$(agent-browser eval "(() => { const tas=[...document.querySelectorAll('textarea')]; const n=tas.find(t => (t.value||'').includes('::replace')); const d=tas.find(t => t!==n && (t.value||'').length > 100); return JSON.stringify({ n: n ? n.value.length : -1, d: d ? d.value.length : -1, engine: window.PhoenixFormatterEngine ? 1 : 0, err: document.body.innerText.includes('invalid_expression') ? 1 : 0 }); })()" 2>/dev/null)")
ok "P2 TamTaro applies FULL (829/5582) via the real engine" "$(echo "$LENS" | grep -q '"n":829' && echo "$LENS" | grep -q '"d":5582' && echo "$LENS" | grep -q '"err":0' && echo 1 || echo 0)" "$LENS"

# ── P3: Save-new "ProdLoop" → Saved row selected
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.textContent||'').trim().endsWith('Save') && (x.title||'').includes('Save these templates')); if(b){b.click(); return 'dialog';} return 'missing'; })()" >/dev/null 2>&1
sleep 1
agent-browser eval "(() => { const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const target=document.querySelector('[aria-label=\"Format name\"]'); if(!target) return 'name-input-missing'; s.call(target, 'ProdLoop'); target.dispatchEvent(new Event('input',{bubbles:true})); return 'named'; })()" >/dev/null 2>&1
sleep 0.5
P3S=$(unq "$(agent-browser eval "(() => { const dlg=document.querySelector('.install-modal-backdrop'); if(!dlg) return 'dlg-missing'; const btn=[...dlg.querySelectorAll('button')].find(b => (b.textContent||'').trim()==='Save format'); if(!btn) return 'btn-missing'; btn.click(); return 'saved'; })()" 2>/dev/null)")
sleep 1.5
agent-browser eval "(() => { document.querySelector('button[data-tab=\"saved\"]').click(); return 'saved-tab'; })()" >/dev/null 2>&1
sleep 1
P3=$(unq "$(agent-browser eval "(() => { const lb=document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]'); if(!lb) return 'list-missing'; const row=[...lb.querySelectorAll('[role=\"option\"]')].find(r => (r.textContent||'').includes('ProdLoop')); if(!row) return 'row-missing'; return JSON.stringify({ found: 1, active: row.getAttribute('aria-selected')==='true' ? 1 : 0 }); })()" 2>/dev/null)")
ok "P3 saved format committed and SELECTED" "$(echo "$P3S" | grep -q 'saved' && echo "$P3" | grep -q '"found":1' && echo "$P3" | grep -q '"active":1' && echo 1 || echo 0)" "$P3S $P3"

# ── P4: Save Configuration (the config + library ride to the store).
# HARNESS LAW: the button lives on the OVERVIEW tab — /save configuration/i
# elsewhere matches the inert Account "Saved configuration…" text row (a
# false press fires no request; P4 once false-passed exactly that way).
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Overview')); if(b) b.click(); return 1; })()" >/dev/null 2>&1
sleep 1.5
P4P=$(unq "$(agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null).find(x => (x.textContent||'').trim()==='Save Configuration'); if(!b) return 'btn-missing'; b.click(); window.__t382p.p4 = 'pressed'; return 'pressed'; })()" 2>/dev/null)")
sleep 7
P4=$(unq "$(agent-browser eval "(() => { const okText = /configuration saved|saved successfully|saved\b/i.test(document.body.innerText); return JSON.stringify({ press: window.__t382p.p4 || '?', saved: okText ? 1 : 0 }); })()" 2>/dev/null)")
ok "P4 Save Configuration pressed and persisted" "$(echo "$P4P" | grep -q 'pressed' && echo "$P4" | grep -q '"saved":1' && echo 1 || echo 0)" "$P4P $P4"

# ── P5: wipe cookies + localStorage → reload → signed out (browser-level
# clearing — HttpOnly session cookies are not JS-clearable; the Task 381 law)
agent-browser cookies clear >/dev/null 2>&1
agent-browser storage local clear >/dev/null 2>&1
agent-browser reload >/dev/null 2>&1
for i in $(seq 1 30); do
  N=$(agent-browser eval "document.querySelectorAll('button').length" 2>/dev/null | tr -d '"')
  [[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -gt 5 ] && break
  sleep 1
done
agent-browser eval "(() => { window.__t382p = { errors: [] }; window.addEventListener('error', (e) => window.__t382p.errors.push('page:' + e.message)); return 're-instrumented'; })()" >/dev/null 2>&1
SIGNEDOUT=$(unq "$(agent-browser eval "'T382P5 signedOut=' + (document.body.innerText.includes('ProdLoop') ? 0 : 1)" 2>/dev/null)")
ok "P5 session wiped — signed out after reload" "$(echo "$SIGNEDOUT" | grep -q 'signedOut=1' && echo 1 || echo 0)" "$SIGNEDOUT"

# ── P6: re-login via the header Log-in icon → uuid + password
agent-browser eval "(() => { const b=document.querySelector('button[aria-label*=\"Log in with a saved configuration\"]') || [...document.querySelectorAll('button')].find(x => /log in/i.test((x.getAttribute('aria-label')||''))); if(!b) return 'login-icon-missing'; b.click(); return 'login-dialog'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const u=document.querySelector('#login-uuid-input'); const p=document.querySelector('#login-pw-input'); if(!u||!p) return 'fields-missing'; s.call(u, '$UUID'); u.dispatchEvent(new Event('input',{bubbles:true})); s.call(p, '$PW'); p.dispatchEvent(new Event('input',{bubbles:true})); return 'filled'; })()" >/dev/null 2>&1
sleep 0.5
agent-browser eval "(() => { const d = document.querySelector('#login-pw-input'); let root = d; let clicked = false; for (let i = 0; i < 10 && root; i++) { root = root.parentElement; const btn = root && [...root.querySelectorAll('button')].find(b => /load configuration|load saved|sign in|log in|open/i.test((b.textContent||'').trim())); if (btn) { btn.click(); clicked = true; break; } } if (!clicked && d) { d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); } return 'submitted'; })()" >/dev/null 2>&1
LOGIN_OK=0
for i in $(seq 1 24); do
  sleep 1
  CHK=$(agent-browser eval "(() => { const t = document.body.innerText; return 'l=' + (/Log in with a saved configuration/.test(t) && document.querySelector('#login-uuid-input') ? 1 : 0); })()" 2>/dev/null)
  echo "$CHK" | grep -q 'l=0' && { LOGIN_OK=1; echo "  …login settled at ${i}s"; break; }
done
[ "$LOGIN_OK" = "0" ] && echo "  …login dialog STILL open after 24s"

# the ACTIVE pair + saved selection after the store roundtrip
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 2
P6A=$(unq "$(agent-browser eval "(() => { const tas=[...document.querySelectorAll('textarea')]; const n=tas.find(t => (t.value||'').includes('::replace')); const d=tas.find(t => t!==n && (t.value||'').length > 100); return JSON.stringify({ n: n ? n.value.length : -1, d: d ? d.value.length : -1 }); })()" 2>/dev/null)")
ok "P6a active pair restored INTACT after re-login (829/5582)" "$(echo "$P6A" | grep -q '"n":829' && echo "$P6A" | grep -q '"d":5582' && echo 1 || echo 0)" "$P6A"
agent-browser eval "(() => { document.querySelector('button[data-tab=\"saved\"]').click(); return 'saved-tab'; })()" >/dev/null 2>&1
sleep 1.5
P6B=$(unq "$(agent-browser eval "(() => { const lb=document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]'); if(!lb) return 'list-missing'; const row=[...lb.querySelectorAll('[role=\"option\"]')].find(r => (r.textContent||'').includes('ProdLoop')); if(!row) return 'row-missing'; return JSON.stringify({ found: 1, active: row.getAttribute('aria-selected')==='true' ? 1 : 0 }); })()" 2>/dev/null)")
ok "P6b saved format STILL SELECTED after re-login (the deselection bug is dead)" "$(echo "$P6B" | grep -q '"found":1' && echo "$P6B" | grep -q '"active":1' && echo 1 || echo 0)" "$P6B"

# ── P7: re-apply from Saved → FULL text (the exact 're-select' step)
agent-browser eval "(() => { const lb=document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]'); const row=[...lb.querySelectorAll('[role=\"option\"]')].find(r => (r.textContent||'').includes('ProdLoop')); const apply=row && row.querySelector('button[title*=\"Apply\"], button[title*=\"Applied\"]'); if(!apply) return 'apply-missing'; apply.click(); return 'reapplied'; })()" >/dev/null 2>&1
sleep 2
agent-browser eval "(() => { document.querySelector('button[data-tab=\"editor\"]').click(); return 'editor'; })()" >/dev/null 2>&1
sleep 1
P7=$(unq "$(agent-browser eval "(() => { const tas=[...document.querySelectorAll('textarea')]; const n=tas.find(t => (t.value||'').includes('::replace')); const d=tas.find(t => t!==n && (t.value||'').length > 100); return JSON.stringify({ n: n ? n.value.length : -1, d: d ? d.value.length : -1 }); })()" 2>/dev/null)")
ok "P7 re-apply loads the FULL byte-exact text (no code stripped)" "$(echo "$P7" | grep -q '"n":829' && echo "$P7" | grep -q '"d":5582' && echo 1 || echo 0)" "$P7"

# ── P8: page errors + cleanup (delete the test account)
NERR=$(agent-browser eval "window.__t382p.errors.length" 2>/dev/null | tr -d '"')
ok "P8 zero page errors" "$([[ "$NERR" == 0 ]] && echo 1 || echo 0)" "errors=$NERR"
DEL=$(curl -s -X DELETE -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/delete-user/$UUID" 2>/dev/null | head -c 200)
ok "P8b test account deleted" "$(echo "$DEL" | grep -qi '"success":true' && echo 1 || echo 0)" "$DEL"

agent-browser close --all >/dev/null 2>&1
echo
echo "═══ TASK382 PROD LOOP: $pass PASS / $fail FAIL ═══"
exit $fail
