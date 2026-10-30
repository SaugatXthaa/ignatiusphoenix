#!/bin/bash
# Task 381 — PROD REAL-UI sync-chain E2E (the §51 law, full pass).
#
# Drives the PRODUCTION configure page through the complete account chain:
#   U1  New Account dialog → account created (real create-password flow)
#   U2  Formatter template marker → preview renders it LOCALLY (engine path)
#   U3  Playback timeout → 20s segmented button goes is-active
#   U4  Save Configuration → persisted (uuid + password known)
#   U5  wipe cookies + localStorage → reload → signed out
#   U6  Load dialog (uuid + password) → store-win restores the markers in
#       the DOM (template + timeout) — the full UUID chain through the UI
#   U7  zero page errors; test account DELETED afterwards (cleanup)
set -u
BASE="https://ignatiusphoenix-7u20.onrender.com"
export AGENT_BROWSER_SESSION=task381ui
PW="t381ui-$(date +%s)-xk7"
MARKER="T381UI · {stream.title}"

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
ok "U0 prod app mounts" "$([[ "$MOUNTED" == mounted:* ]] && echo 1 || echo 0)" "$MOUNTED"

agent-browser eval "(() => { window.__t381ui = { errors: [] }; window.addEventListener('error', (e) => window.__t381ui.errors.push('page:' + e.message)); return 'ok'; })()" >/dev/null 2>&1

# ── U1: REAL flow — Save Configuration (signed out) → Create Password dialog
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null).find(x => /save configuration/i.test((x.textContent||'').trim())); if(b){b.click(); return 'save-pressed';} return 'save-missing'; })()" 2>/dev/null
sleep 1.5
agent-browser eval "(() => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const p1 = document.querySelector('#pw1-input'); const p2 = document.querySelector('#pw2-input'); if(!p1||!p2) return 'dialog-fields-missing'; s.call(p1, '$PW'); p1.dispatchEvent(new Event('input',{bubbles:true})); s.call(p2, '$PW'); p2.dispatchEvent(new Event('input',{bubbles:true})); return 'pw-filled'; })()" 2>/dev/null
sleep 0.5
agent-browser eval "(() => { const d1 = document.querySelector('#pw1-input'); let root = d1; for (let i = 0; i < 10 && root; i++) { root = root.parentElement; const btn = root && [...root.querySelectorAll('button')].find(b => /save configuration/i.test((b.textContent||'').trim())); if (btn) { btn.click(); return 'create-submitted'; } } return 'create-submit-missing'; })()" 2>/dev/null
sleep 6
UUID_RAW=$(agent-browser eval "(() => { const ls = Object.values(localStorage).join(' '); const t = document.body.innerHTML; const m = (ls + ' ' + t).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); return (m || [''])[0]; })()" 2>/dev/null)
UUID=$(unq "$UUID_RAW")
ok "U1 account created via real Save+Create-Password flow" "$([[ "$UUID" =~ ^[0-9a-f]{8}- ]] && echo 1 || echo 0)" "${UUID:0:13}…"

# ── U2: formatter template marker + instant local preview
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { const ta=[...document.querySelectorAll('textarea')].find(t => (t.placeholder||'').includes('stream name')); if(!ta) return 'ta-missing'; const s=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set; s.call(ta, '$MARKER'); ta.dispatchEvent(new Event('input',{bubbles:true})); return 'typed'; })()" >/dev/null 2>&1
sleep 2
U2=$(agent-browser eval "'T381U2 marker=' + (document.body.innerText.includes('T381UI') ? 1 : 0) + ' engine=' + (window.PhoenixFormatterEngine ? 1 : 0) + ' err=' + (document.body.innerText.includes('Error:') ? 1 : 0)" 2>/dev/null)
ok "U2 template renders via local engine (instant path)" "$(echo "$U2" | grep -q 'marker=1' && echo "$U2" | grep -q 'engine=1' && echo "$U2" | grep -q 'err=0' && echo 1 || echo 0)" "$(unq "$U2")"

# ── U2b: COMMIT the pair (Task 170: typing is a draft — Save-new is the press
# that makes it ship with Save Configuration)
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.textContent||'').trim().endsWith('Save') && (x.title||'').includes('Save these templates')); if(b){b.click(); return 'save-dialog-open';} return 'save-tool-missing:' + [...document.querySelectorAll('button.tool-button')].map(x=>(x.textContent||'').trim()).join('|'); })()" 2>/dev/null
sleep 1
agent-browser eval "(() => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const inp = [...document.querySelectorAll('input')].find(i => (i.placeholder||'').includes('My Torrentio look')); if(!inp) return 'label-input-missing'; s.call(inp, 'T381UI format'); inp.dispatchEvent(new Event('input',{bubbles:true})); return 'label-filled'; })()" 2>/dev/null
sleep 0.5
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null).find(x => /save format/i.test((x.textContent||'').trim())); if(b){b.click(); return 'format-saved';} return 'save-format-missing'; })()" 2>/dev/null
sleep 1.5
U2b=$(agent-browser eval "'T381U2b committed=' + (document.body.innerText.includes('T381UI format') ? 1 : 0)" 2>/dev/null)
ok "U2b format committed via Save-new (Task 170 press)" "$(echo "$U2b" | grep -q 'committed=1' && echo 1 || echo 0)" "$(unq "$U2b")"

# ── U3: Playback timeout → 20s
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Playback')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.segmented-btn')].find(x => (x.textContent||'').trim() === '30s'); if(b){b.click(); return 'clicked';} return 'missing:' + [...document.querySelectorAll('button.segmented-btn')].map(x=>(x.textContent||'').trim()).join(','); })()" 2>/dev/null
sleep 1
U3=$(agent-browser eval "'T381U3 active=' + (([...document.querySelectorAll('button.segmented-btn')].find(x => (x.textContent||'').trim()==='30s')||{}).className || '').includes('is-active')" 2>/dev/null)
ok "U3 timeout 30s is-active" "$(echo "$U3" | grep -q 'active=true' && echo 1 || echo 0)" "$(unq "$U3")"

# ── U4: Save Configuration (Overview press)
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Overview')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null).find(x => /save configuration/i.test((x.textContent||'').trim())); if(b){b.click(); return 'save-pressed';} return 'save-missing:' + [...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null).slice(0,12).map(x=>(x.textContent||'').trim().slice(0,16)).join('|'); })()" 2>/dev/null
sleep 5
U4=$(agent-browser eval "'T381U4 saved=' + ((document.body.innerText.match(/[Ss]aved|[Ss]tored|[Ss]ynced/i) || [])[0] || 'no-indicator')" 2>/dev/null)
ok "U4 Save Configuration pressed (indicator present)" "$(echo "$U4" | grep -qE 'saved=(saved|Saved|stored|Stored|synced|Synced)' && echo 1 || echo 0)" "$(unq "$U4")"

# ── U5: wipe cookies + localStorage → reload → signed out
agent-browser cookies clear >/dev/null 2>&1
agent-browser storage local clear >/dev/null 2>&1
agent-browser reload >/dev/null 2>&1
for i in $(seq 1 30); do
  N=$(agent-browser eval "document.querySelectorAll('button').length" 2>/dev/null | tr -d '"')
  [[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -gt 5 ] && break
  sleep 1
done
agent-browser eval "(() => { window.__t381ui = { errors: [] }; window.addEventListener('error', (e) => window.__t381ui.errors.push('page:' + e.message)); return 're-instrumented'; })()" >/dev/null 2>&1
U5=$(agent-browser eval "'T381U5 signedOut=' + (document.body.innerText.includes('T381UI') ? 0 : 1)" 2>/dev/null)
ok "U5 wipe → signed out (marker gone from DOM)" "$(echo "$U5" | grep -q 'signedOut=1' && echo 1 || echo 0)" "$(unq "$U5")"

# ── U6: header Log-in icon button → Load dialog → uuid + password → markers restored
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].find(x => /Log in with a saved configuration/.test(x.getAttribute('aria-label') || '')); if(b){b.click(); return 'login-opened';} return 'login-entry-missing:' + [...document.querySelectorAll('button')].slice(0,8).map(x=>(x.getAttribute('aria-label')||(x.textContent||'')).trim().slice(0,20)).join('|'); })()" 2>/dev/null
sleep 1.5
agent-browser eval "(() => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const u = document.querySelector('#login-uuid-input'); const p = document.querySelector('#login-pw-input'); if(!u||!p) return 'login-fields-missing'; s.call(u, '$UUID'); u.dispatchEvent(new Event('input',{bubbles:true})); s.call(p, '$PW'); p.dispatchEvent(new Event('input',{bubbles:true})); return 'login-filled'; })()" 2>/dev/null
sleep 0.5
agent-browser eval "(() => { const d = document.querySelector('#login-pw-input'); let root = d; for (let i = 0; i < 10 && root; i++) { root = root.parentElement; const btn = root && [...root.querySelectorAll('button')].find(b => /load configuration|load saved|sign in|open/i.test((b.textContent||'').trim())); if (btn) { btn.click(); return 'submitted:' + (btn.textContent||'').trim().slice(0,20); } } if (d) { d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 'submitted-via-enter'; } return 'submit-missing'; })()" 2>/dev/null
LOGIN_OK=0
for i in $(seq 1 24); do
  sleep 1
  CHK=$(agent-browser eval "(() => { const t = document.body.innerText; return 'l=' + (/Load Saved Configuration/.test(t) ? 1 : 0) + ' msg=' + encodeURIComponent((t.match(/Load failed[^\\n]*|Invalid[^\\n]*|Server waking[^\\n]*|Try again[^\\n]*/) || ['-'])[0].slice(0, 60)); })()" 2>/dev/null)
  echo "$CHK" | grep -q 'l=0' && { LOGIN_OK=1; echo "  …login settled at ${i}s: $(unq "$CHK")"; break; }
done
[ "$LOGIN_OK" = "0" ] && echo "  …login dialog STILL open after 24s — possible rate-limit"
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 2
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Playback')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5
U6b=$(agent-browser eval "'T381U6b timeout30=' + (([...document.querySelectorAll('button.segmented-btn')].find(x => (x.textContent||'').trim()==='30s')||{}).className || '').includes('is-active')" 2>/dev/null)
ok "U6b timeout 30s restored (store-win through the UI)" "$(echo "$U6b" | grep -q 'timeout30=true' && echo 1 || echo 0)" "$(unq "$U6b")"
# back to the Formatter tab BEFORE reading the template (the textareas only
# exist there — the previous run read them on Playback and got undefined)
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 2
U6=$(agent-browser eval "(() => { const ta=[...document.querySelectorAll('textarea')].find(t => (t.placeholder||'').includes('stream name')); return 'T381U6 restored=' + (ta && (ta.value.includes('T381UI') ? 1 : 0)) + ' previewOk=' + (document.body.innerText.includes('T381UI') ? 1 : 0); })()" 2>/dev/null)
ok "U6 committed template restored after re-login (store-win through the UI)" "$(echo "$U6" | grep -q 'restored=1' && echo "$U6" | grep -q 'previewOk=1' && echo 1 || echo 0)" "$(unq "$U6")"

# ── U7: zero page errors + cleanup
U7=$(agent-browser eval "'T381U7 errors=' + ((window.__t381ui?.errors || []).length)" 2>/dev/null)
ok "U7 zero page errors" "$(echo "$U7" | grep -q 'errors=0' && echo 1 || echo 0)" "$(unq "$U7")"

if [[ "$UUID" =~ ^[0-9a-f]{8}- ]]; then
  DEL=$(curl -s -X DELETE "$BASE/api/config/delete-user/$UUID" -H "Content-Type: application/json" -H "Origin: $BASE" -d "{\"password\":\"$PW\"}")
  ok "U7 test account deleted (cleanup)" "$(echo "$DEL" | grep -q '"success":true' && echo 1 || echo 0)" "$(echo "$DEL" | head -c 60)"
fi

echo "════ task381 prod UI sync-chain: $pass PASS / $fail FAIL ════"
exit $([ "$fail" = "0" ] && echo 0 || echo 1)
