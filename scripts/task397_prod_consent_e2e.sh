#!/bin/bash
# Task 397 — PRODUCTION consent-flow E2E against live Render 1.9.193.
set -u
BASE="https://ignatiusphoenix-7u20.onrender.com"
export AGENT_BROWSER_SESSION=task397prod

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }
J() { agent-browser eval "$1" 2>/dev/null; }
WAIT() { local out=""; for i in $(seq 1 "${3:-45}"); do out=$(unq "$(J "$1")"); echo "$out" | grep -qE "$2" && { echo "$out"; return 0; }; sleep 2; done; echo "$out"; return 1; }

HV=$(curl -s --max-time 30 "$BASE/health" | grep -o '"version":"[^"]*"' | head -1)
ok "P1 production health" "$(echo "$HV" | grep -q '1.9.193' && echo 1 || echo 0)" "$HV"

agent-browser close --all >/dev/null 2>&1; sleep 1
agent-browser set viewport 430 932 >/dev/null 2>&1
agent-browser open "$BASE/" >/dev/null 2>&1
P2=$(WAIT "(() => { const g=document.querySelector('.legal-gate-modal'); return g ? 'gate' : 'no'; })()" '^gate' 45)
ok "P2 gate mounts on production fresh load" "$(echo "$P2" | grep -qE '^gate' && echo 1 || echo 0)" "$P2"

P3=$(J "(() => { const a=document.querySelector('.legal-gate-actions'); if(!a) return 'no-actions'; const bs=[...a.querySelectorAll('button')].map(b=>b.textContent.trim()); const last=[...a.parentElement.children].pop()===a; return JSON.stringify({buttons:bs, actionsIsLast: last}); })()" 2>/dev/null)
P3=$(unq "$P3")
ok "P3 gate = two buttons only, nothing below the row" \
  "$(echo "$P3" | grep -qE '"buttons":\["I CONSENT","I DO NOT CONSENT"\]' && echo "$P3" | grep -qE '"actionsIsLast":true' && echo 1 || echo 0)" "$P3"

J "(() => { [...document.querySelectorAll('.legal-decline-btn')].pop().click(); return 'pressed'; })()" >/dev/null 2>&1
sleep 2
P4=$(J "(() => JSON.stringify({title: document.title, notfound: !!document.querySelector('.legal-notfound'), gate: !!document.querySelector('.legal-gate-modal')}))()" 2>/dev/null)
P4=$(unq "$P4")
ok "P4 ONE press I DO NOT CONSENT → IMMEDIATE 404 on production" \
  "$(echo "$P4" | grep -qE '"title":"404 Not Found"' && echo "$P4" | grep -qE '"notfound":true' && echo "$P4" | grep -qE '"gate":false' && echo 1 || echo 0)" "$P4"

agent-browser open "$BASE/" >/dev/null 2>&1
P5=$(WAIT "(() => document.querySelector('.legal-gate-modal') ? 'gate-again' : 'no')()" '^gate-again' 45)
ok "P5 reload → gate re-asks (every-load law, production)" "$(echo "$P5" | grep -qE '^gate-again' && echo 1 || echo 0)" "$P5"

J "(() => { document.querySelector('.legal-consent-btn').click(); return 'ok'; })()" >/dev/null 2>&1
P6=$(WAIT "(() => { const f=document.querySelector('.app-footer'); if(!f) return 'no'; const ls=[...document.querySelectorAll('.app-footer-link')]; return ls.length===2 ? 'links:'+ls.map(b=>b.textContent.trim()).join('|') : 'links-bad'; })()" '^links:Privacy Policy\|Disclaimer' 60)
ok "P6 consent → dashboard; footer Privacy Policy + Disclaimer" "$(echo "$P6" | grep -qE '^links:Privacy Policy\|Disclaimer' && echo 1 || echo 0)" "$P6"

J "(() => { [...document.querySelectorAll('.app-footer-link')].find(b=>b.textContent.trim()==='Privacy Policy').click(); return 'ok'; })()" >/dev/null 2>&1
sleep 2
P7=$(J "(() => { const m=document.querySelector('.legal-notice-modal'); if(!m) return 'no-modal'; const txt=m.innerText||''; return JSON.stringify({labelledby: m.getAttribute('aria-labelledby'), hasNotHold: /not hold/i.test(txt), hasDMCA: /DMCA/i.test(txt)}); })()" 2>/dev/null)
P7=$(unq "$P7")
ok "P7 Privacy modal = own notice on production" \
  "$(echo "$P7" | grep -qE '"labelledby":"privacy-modal-title"' && echo "$P7" | grep -qE '"hasNotHold":true' && echo "$P7" | grep -qE '"hasDMCA":false' && echo 1 || echo 0)" "$P7"

J "(() => { const m=document.querySelector('.legal-notice-modal'); if(!m) return; const t=[...m.querySelectorAll('button')].find(b=>/close/i.test(b.textContent)); if(t) t.click(); return 'c'; })()" >/dev/null 2>&1
sleep 1
J "(() => { [...document.querySelectorAll('.app-footer-link')].find(b=>b.textContent.trim()==='Disclaimer').click(); return 'ok'; })()" >/dev/null 2>&1
sleep 2
P8=$(J "(() => { const m=document.querySelector('.legal-notice-modal'); if(!m) return 'no-modal'; const txt=m.innerText||''; return JSON.stringify({labelledby: m.getAttribute('aria-labelledby'), hasLegal: /LEGAL DISCLAIMER/i.test(txt), hasDMCA: /DMCA/i.test(txt)}); })()" 2>/dev/null)
P8=$(unq "$P8")
ok "P8 Disclaimer modal = LEGAL DISCLAIMER on production" \
  "$(echo "$P8" | grep -qE '"labelledby":"disclaimer-modal-title"' && echo "$P8" | grep -qE '"hasLegal":true' && echo "$P8" | grep -qE '"hasDMCA":true' && echo 1 || echo 0)" "$P8"

P9=$(J "(() => JSON.stringify({iw: window.innerWidth, overflow: document.documentElement.scrollWidth > window.innerWidth}))()" 2>/dev/null)
P9=$(unq "$P9")
ok "P9 mobile 430 production: no horizontal overflow" \
  "$(echo "$P9" | grep -qE '"iw":430' && echo "$P9" | grep -qE '"overflow":false' && echo 1 || echo 0)" "$P9"

echo ""
echo "==================================="
echo "PRODUCTION CONSENT E2E: $pass pass, $fail fail"
exit 0
