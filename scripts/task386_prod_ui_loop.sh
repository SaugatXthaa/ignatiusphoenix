#!/bin/bash
# Task 386 — PROD REAL-UI E2E: the USER'S EXACT loop, on the live store, in
# the real browser:
#   set the user's EXACT uploaded format into the editor → Save-new ("Mine386")
#   → Save Configuration (Create-Password dialog, real account on the live
#   Turso store) → RELOAD the page (the user's refresh step) → Log-in
#   (uuid + password) → the Saved tab MUST show "Mine386" still APPLIED
#   (aria-selected, the persisted formatter_active_id marker) with ZERO
#   invalid_expression anywhere and the editor holding the FULL 414/2722
#   template pair. Pre-fix this exact flow showed the "invalid" error and an
#   UNSELECTED saved format on every login. Cleanup deletes the account.
set -u
BASE="https://ignatiusphoenix-7u20.onrender.com"
export AGENT_BROWSER_SESSION=task386prod
UPLOADED_B64=$(base64 -w0 /home/z/my-project/upload/phoenix-format-mine-20261028-134718.json)
PW="t386-ui-$(date +%s)-Px!9"

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }

agent-browser close --all >/dev/null 2>&1
sleep 1
agent-browser open "$BASE/configure" --viewport 430x932 >/dev/null 2>&1
MOUNTED=""
for i in $(seq 1 60); do
  MOUNTED=$(agent-browser eval "document.querySelectorAll('button').length" 2>/dev/null)
  N=$(echo "$MOUNTED" | tr -d '"')
  [[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -gt 5 ] && { MOUNTED="mounted:$N"; break; }
  sleep 2
done
ok "W0 prod app mounts" "$([[ "$MOUNTED" == mounted:* ]] && echo 1 || echo 0)" "$MOUNTED"
agent-browser eval "(() => { window.__t386p = { errors: [] }; window.addEventListener('error', (e) => window.__t386p.errors.push('page:' + e.message)); return 'ok'; })()" >/dev/null 2>&1

# Formatter tab + the USER'S EXACT templates (base64 → UTF-8 → JSON)
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 2
SET_EVAL="(() => { const o=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('$UPLOADED_B64'),c=>c.charCodeAt(0)))); const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set; const tas=[...document.querySelectorAll('textarea')]; const n=tas.find(t=>(t.placeholder||'').includes('stream name')); const d=tas.find(t=>(t.placeholder||'').includes('stream description')); if(!n||!d) return 'ta-missing'; set.call(n, o.name); n.dispatchEvent(new Event('input',{bubbles:true})); set.call(d, o.description); d.dispatchEvent(new Event('input',{bubbles:true})); return 'set:'+o.name.length+'/'+o.description.length; })()"
SETRES=$(agent-browser eval "$SET_EVAL" 2>/dev/null)
ok "W1 user's exact templates set (414/2722)" "$(echo "$SETRES" | grep -q 'set:414/2722' && echo 1 || echo 0)" "$(unq "$SETRES")"
sleep 1.5

# Save-new → "Mine386" (the commit press that makes the pair ride Save Configuration)
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.textContent||'').trim().endsWith('Save') && (x.title||'').includes('Save these templates')); if(b){b.click(); return 'dialog';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.2
agent-browser eval "(() => { const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const target=document.querySelector('[aria-label=\"Format name\"]'); if(!target) return 'name-input-missing'; s.call(target, 'Mine386'); target.dispatchEvent(new Event('input',{bubbles:true})); return 'named'; })()" >/dev/null 2>&1
sleep 0.5
agent-browser eval "(() => { const dlg=document.querySelector('.install-modal-backdrop'); if(!dlg) return 'dlg-missing'; const btn=[...dlg.querySelectorAll('button')].find(b => (b.textContent||'').trim()==='Save format'); if(!btn) return 'btn-missing'; btn.click(); return 'saved'; })()" >/dev/null 2>&1
sleep 2
W2=$(agent-browser eval "(() => { const lb=document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]'); if(!lb) return JSON.stringify({list:0}); const row=[...lb.querySelectorAll('[role=\"option\"]')].find(r => (r.textContent||'').includes('Mine386')); return JSON.stringify({ found: row?1:0, active: row && row.getAttribute('aria-selected')==='true' ? 1 : 0 }); })()" 2>/dev/null)
W2=$(unq "$W2")
ok "W2 saved format applied+selected pre-save" "$(echo "$W2" | grep -q '"found":1' && echo "$W2" | grep -q '"active":1' && echo 1 || echo 0)" "$W2"

# Save Configuration → Create-Password dialog (real account on the live store)
# (memory law: the REAL Save Configuration lives on the OVERVIEW tab)
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Overview')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null).find(x => /save configuration/i.test((x.textContent||'').trim())); if(b){b.click(); return 'save-pressed';} return 'save-missing'; })()" >/dev/null 2>&1
sleep 2
agent-browser eval "(() => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const p1 = document.querySelector('#pw1-input'); const p2 = document.querySelector('#pw2-input'); if(!p1||!p2) return 'dialog-fields-missing'; s.call(p1, '$PW'); p1.dispatchEvent(new Event('input',{bubbles:true})); s.call(p2, '$PW'); p2.dispatchEvent(new Event('input',{bubbles:true})); return 'pw-filled'; })()" >/dev/null 2>&1
sleep 0.5
agent-browser eval "(() => { const d1 = document.querySelector('#pw1-input'); let root = d1; for (let i = 0; i < 10 && root; i++) { root = root.parentElement; const btn = root && [...root.querySelectorAll('button')].find(b => /save configuration/i.test((b.textContent||'').trim())); if (btn) { btn.click(); return 'create-submitted'; } } return 'create-submit-missing'; })()" >/dev/null 2>&1
sleep 8
UUID=$(unq "$(agent-browser eval "(() => { const ls = Object.values(localStorage).join(' '); const t = document.body.innerHTML; const m = (ls + ' ' + t).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); return (m || [''])[0]; })()" 2>/dev/null)")
ok "W3 account created (real Save+Create-Password flow)" "$([[ "$UUID" =~ ^[0-9a-f]{8}- ]] && echo 1 || echo 0)" "${UUID:0:13}…"

# ── THE USER'S REFRESH STEP ──
agent-browser open "$BASE/configure" --viewport 430x932 >/dev/null 2>&1
for i in $(seq 1 60); do
  M=$(agent-browser eval "document.querySelectorAll('button').length" 2>/dev/null | tr -d '"')
  [[ "$M" =~ ^[0-9]+$ ]] && [ "$M" -gt 5 ] && break
  sleep 2
done
sleep 2
agent-browser eval "(() => { window.__t386p = window.__t386p || { errors: [] }; return 'ok'; })()" >/dev/null 2>&1

# Log-in dialog (uuid + password)
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].find(x => /Log in with a saved configuration/.test(x.getAttribute('aria-label') || '')); if(b){b.click(); return 'login-opened';} return 'login-entry-missing'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const u = document.querySelector('#login-uuid-input'); const p = document.querySelector('#login-pw-input'); if(!u||!p) return 'login-fields-missing'; s.call(u, '$UUID'); u.dispatchEvent(new Event('input',{bubbles:true})); s.call(p, '$PW'); p.dispatchEvent(new Event('input',{bubbles:true})); return 'login-filled'; })()" >/dev/null 2>&1
sleep 0.5
agent-browser eval "(() => { const d = document.querySelector('#login-pw-input'); let root = d; for (let i = 0; i < 10 && root; i++) { root = root.parentElement; const btn = root && [...root.querySelectorAll('button')].find(b => /load configuration|load saved|sign in|open/i.test((b.textContent||'').trim())); if (btn) { btn.click(); return 'submitted'; } } if (d) { d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 'submitted-via-enter'; } return 'submit-missing'; })()" >/dev/null 2>&1
LOGIN_OK=0
for i in $(seq 1 24); do
  CHK=$(agent-browser eval "(() => { const dlgStill = !!document.querySelector('#login-pw-input'); return 'l=' + (dlgStill ? 1 : 0); })()" 2>/dev/null)
  echo "$CHK" | grep -q 'l=0' && { LOGIN_OK=1; echo "  …login settled at ${i}x2s"; break; }
  sleep 2
done
ok "W4 re-login restored the account" "$([[ "$LOGIN_OK" = "1" ]] && echo 1 || echo 0)"

# ── W5: THE LOOP-KILLER — Saved tab shows Mine386 APPLIED after re-login ──
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 2
agent-browser eval "(() => { const b=document.querySelector('button[data-tab=\"saved\"]'); if(b){b.click(); return 'saved-tab';} return 'tab-missing'; })()" >/dev/null 2>&1
sleep 1.5
W5=$(agent-browser eval "(() => { const lb=document.querySelector('[role=\"listbox\"][aria-label=\"Saved formats\"]'); if(!lb) return JSON.stringify({list:0, body:document.body.innerText.slice(0,100)}); const row=[...lb.querySelectorAll('[role=\"option\"]')].find(r => (r.textContent||'').includes('Mine386')); if(!row) return JSON.stringify({row:0, rows:lb.querySelectorAll('[role=\"option\"]').length}); const txt=document.body.innerText; return JSON.stringify({ active: row.getAttribute('aria-selected')==='true'?1:0, noInvalid: txt.includes('invalid_expression')?0:1, noFalseInvalid: txt.includes('INVALID format')?0:1 }); })()" 2>/dev/null)
W5=$(unq "$W5")
ok "W5 THE LOOP-KILLER: saved format STILL APPLIED after refresh+re-login, zero invalid markers" "$(echo "$W5" | grep -q '"active":1' && echo "$W5" | grep -q '"noInvalid":1' && echo "$W5" | grep -q '"noFalseInvalid":1' && echo 1 || echo 0)" "$(unq "$W5")"

# W6: the editor holds the FULL user pair (byte-stable through the live round-trip)
agent-browser eval "(() => { document.querySelector('button[data-tab=\"editor\"]').click(); return 'editor'; })()" >/dev/null 2>&1
sleep 1.5
W6=$(agent-browser eval "(() => { const tas=[...document.querySelectorAll('textarea')]; const n=tas.find(t => (t.value||'').includes('{addon.name}')); const d=tas.find(t => t!==n && (t.value||'').length > 500); return JSON.stringify({ n: n?n.value.length:-1, d: d?d.value.length:-1, exact: n && n.value.length===414 && d && d.value.length===2722 ? 1 : 0 }); })()" 2>/dev/null)
W6=$(unq "$W6")
ok "W6 editor holds the FULL user pair (414/2722) after the live round-trip" "$(echo "$W6" | grep -q '"exact":1' && echo 1 || echo 0)" "$(unq "$W6")"

# W7: zero page errors
NERR=$(agent-browser eval "(window.__t386p.errors || []).length" 2>/dev/null | tr -d '"')
ok "W7 zero page errors" "$([[ "$NERR" == 0 ]] && echo 1 || echo 0)" "errors=$NERR"

# cleanup (the harness's own account; the user's real account is untouched)
if [[ "$UUID" =~ ^[0-9a-f]{8}- ]]; then
  DEL=$(curl -s -X DELETE "$BASE/api/config/delete-user/$UUID" -H "Content-Type: application/json" -H "Origin: $BASE" -d "{\"password\":\"$PW\"}")
  echo "  cleanup: delete=$(echo "$DEL" | head -c 60)"
fi

agent-browser close --all >/dev/null 2>&1
echo
echo "═══ TASK386 PROD UI LOOP: $pass PASS / $fail FAIL ═══"
exit $fail
