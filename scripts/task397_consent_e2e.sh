#!/bin/bash
# Task 397 — REAL-UI consent-flow E2E v2 (harness fixed: plain-quote greps,
# poll-after-open, viewport re-pinned after every open).
set -u
BASE="http://127.0.0.1:7163"
export AGENT_BROWSER_SESSION=task397consent2
LOG=/tmp/task397_e2e.log

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }
J() { agent-browser eval "$1" 2>/dev/null; }
# wait until eval returns a value matching grep pattern (arg1=eval, arg2=grep-ere, arg3=secs)
WAIT() { local out=""; for i in $(seq 1 "${3:-30}"); do out=$(unq "$(J "$1")"); echo "$out" | grep -qE "$2" && { echo "$out"; return 0; }; sleep 1; done; echo "$out"; return 1; }
OPENM() { agent-browser set viewport 430 932 >/dev/null 2>&1; agent-browser open "$BASE/" >/dev/null 2>&1; }

echo "== boot server =="
pkill -f "node src/index.js" >/dev/null 2>&1; sleep 1
cd /home/z/my-project/phoenix-analysis
PORT=7163 nohup node src/index.js > "$LOG" 2>&1 &
UP=0
for i in $(seq 1 40); do
  curl -s --max-time 2 "$BASE/health" 2>/dev/null | grep -q '"status":"ok"' && { UP=1; break; }
  sleep 1
done
ok "server boots (1.9.193)" "$UP" "$(curl -s $BASE/health | head -c 80)"
[ "$UP" != "1" ] && { echo "server dead"; exit 1; }

echo ""
echo "== MOBILE 430x932 =="
agent-browser close --all >/dev/null 2>&1; sleep 1
OPENM
M1=$(WAIT "(() => { const g=document.querySelector('.legal-gate-modal'); return g ? 'gate:'+g.className : 'no'; })()" '^gate:.*legal-gate-modal' 30)
ok "M1 gate mounts on fresh load" "$(echo "$M1" | grep -qE '^gate:.*legal-gate-modal' && echo 1 || echo 0)" "$M1"

J "(() => { window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(e.message)); return 'ok'; })()" >/dev/null 2>&1

M2=$(J "(() => { const a=document.querySelector('.legal-gate-actions'); if(!a) return 'no-actions'; const bs=[...a.querySelectorAll('button')].map(b=>b.textContent.trim()); const last=[...a.parentElement.children].pop()===a; return JSON.stringify({buttons:bs, actionsIsLast: last}); })()" 2>/dev/null)
M2=$(unq "$M2")
ok "M2 actions row = exactly [I CONSENT, I DO NOT CONSENT], last child (nothing below)" \
  "$(echo "$M2" | grep -qE '"buttons":\["I CONSENT","I DO NOT CONSENT"\]' && echo "$M2" | grep -qE '"actionsIsLast":true' && echo 1 || echo 0)" "$M2"

M3=$(J "(() => JSON.stringify({warn: !!document.querySelector('.legal-decline-warn'), totalBtns: document.querySelectorAll('.legal-gate-modal button').length}))()" 2>/dev/null)
M3=$(unq "$M3")
ok "M3 no confirmation strip; whole gate modal carries exactly 2 buttons" \
  "$(echo "$M3" | grep -qE '"warn":false' && echo "$M3" | grep -qE '"totalBtns":2' && echo 1 || echo 0)" "$M3"

J "(() => { [...document.querySelectorAll('.legal-decline-btn')].pop().click(); return 'pressed-once'; })()" >/dev/null 2>&1
sleep 1.5
M4=$(J "(() => JSON.stringify({title: document.title, notfound: !!document.querySelector('.legal-notfound'), gate: !!document.querySelector('.legal-gate-modal'), app: !!document.querySelector('.app-footer'), confirmStrip: !!document.querySelector('.legal-decline-warn')}))()" 2>/dev/null)
M4=$(unq "$M4")
ok "M4 ONE press I DO NOT CONSENT → IMMEDIATE 404 (no confirm, no UI)" \
  "$(echo "$M4" | grep -qE '"title":"404 Not Found"' && echo "$M4" | grep -qE '"notfound":true' && echo "$M4" | grep -qE '"gate":false' && echo "$M4" | grep -qE '"app":false' && echo "$M4" | grep -qE '"confirmStrip":false' && echo 1 || echo 0)" "$M4"

OPENM
M5=$(WAIT "(() => document.querySelector('.legal-gate-modal') ? 'gate-again' : 'no')()" '^gate-again' 30)
ok "M5 reload after decline → gate re-asks" "$(echo "$M5" | grep -qE '^gate-again' && echo 1 || echo 0)" "$M5"

J "(() => { document.querySelector('.legal-consent-btn').click(); return 'consented'; })()" >/dev/null 2>&1
M6=$(WAIT "(() => document.querySelector('.app-footer') ? 'footer' : 'no')()" '^footer' 45)
ok "M6 I CONSENT → dashboard mounts (footer visible)" "$(echo "$M6" | grep -qE '^footer' && echo 1 || echo 0)" "$M6"

M7=$(J "(() => { const ls=[...document.querySelectorAll('.app-footer-link')]; if(ls.length!==2) return 'links:'+ls.length; const r1=ls[0].getBoundingClientRect(), r2=ls[1].getBoundingClientRect(); return JSON.stringify({first: ls[0].textContent.trim(), second: ls[1].textContent.trim(), sameRow: Math.abs(r1.top-r2.top)<6, orderOK: r1.left<r2.right}); })()" 2>/dev/null)
M7=$(unq "$M7")
ok "M7 footer: Privacy Policy FIRST, Disclaimer beside it, same row" \
  "$(echo "$M7" | grep -qE '"first":"Privacy Policy"' && echo "$M7" | grep -qE '"second":"Disclaimer"' && echo "$M7" | grep -qE '"sameRow":true' && echo "$M7" | grep -qE '"orderOK":true' && echo 1 || echo 0)" "$M7"

J "(() => { [...document.querySelectorAll('.app-footer-link')].find(b=>b.textContent.trim()==='Privacy Policy').click(); return 'open-privacy'; })()" >/dev/null 2>&1
sleep 1.2
M8=$(J "(() => { const m=document.querySelector('.legal-notice-modal'); if(!m) return 'no-modal'; const txt=m.innerText||''; return JSON.stringify({labelledby: m.getAttribute('aria-labelledby'), hasNotHold: /not hold/i.test(txt), hasDMCA: /DMCA/i.test(txt), hasLegalHeading: /LEGAL DISCLAIMER/i.test(txt)}); })()" 2>/dev/null)
M8=$(unq "$M8")
ok "M8 Privacy modal = its OWN notice (holds-data lead, no DMCA, no LEGAL DISCLAIMER)" \
  "$(echo "$M8" | grep -qE '"labelledby":"privacy-modal-title"' && echo "$M8" | grep -qE '"hasNotHold":true' && echo "$M8" | grep -qE '"hasDMCA":false' && echo "$M8" | grep -qE '"hasLegalHeading":false' && echo 1 || echo 0)" "$M8"

J "(() => { const m=document.querySelector('.legal-notice-modal'); if(!m) return; const t=[...m.querySelectorAll('button')].find(b=>/close/i.test(b.textContent)); if(t) t.click(); return 'closed'; })()" >/dev/null 2>&1
sleep 0.8
J "(() => { [...document.querySelectorAll('.app-footer-link')].find(b=>b.textContent.trim()==='Disclaimer').click(); return 'open-disclaimer'; })()" >/dev/null 2>&1
sleep 1.2
M9=$(J "(() => { const m=document.querySelector('.legal-notice-modal'); if(!m) return 'no-modal'; const txt=m.innerText||''; return JSON.stringify({labelledby: m.getAttribute('aria-labelledby'), hasLegalHeading: /LEGAL DISCLAIMER/i.test(txt), hasDMCA: /DMCA/i.test(txt), hasNotHold: /not hold/i.test(txt)}); })()" 2>/dev/null)
M9=$(unq "$M9")
ok "M9 Disclaimer modal = LEGAL DISCLAIMER only (DMCA present, no privacy lead)" \
  "$(echo "$M9" | grep -qE '"labelledby":"disclaimer-modal-title"' && echo "$M9" | grep -qE '"hasLegalHeading":true' && echo "$M9" | grep -qE '"hasDMCA":true' && echo "$M9" | grep -qE '"hasNotHold":false' && echo 1 || echo 0)" "$M9"

J "(() => { const m=document.querySelector('.legal-notice-modal'); if(!m) return; const t=[...m.querySelectorAll('button')].find(b=>/close/i.test(b.textContent)); if(t) t.click(); return 'closed'; })()" >/dev/null 2>&1
sleep 0.5

M10=$(J "(() => JSON.stringify({iw: window.innerWidth, sw: document.documentElement.scrollWidth, overflow: document.documentElement.scrollWidth > window.innerWidth}))()" 2>/dev/null)
M10=$(unq "$M10")
ok "M10 mobile 430: no horizontal overflow (iw=430, sw<=430)" \
  "$(echo "$M10" | grep -qE '"iw":430' && echo "$M10" | grep -qE '"overflow":false' && echo 1 || echo 0)" "$M10"

OPENM
M11=$(WAIT "(() => document.querySelector('.legal-gate-modal') ? 'gate-again' : 'no')()" '^gate-again' 30)
ok "M11 reload after consent → gate re-asks (every-load law)" "$(echo "$M11" | grep -qE '^gate-again' && echo 1 || echo 0)" "$M11"

MERR=$(J "(() => JSON.stringify(window.__errs||[]))()" 2>/dev/null | sed 's/^"//; s/"$//')
ok "M12 zero page errors (mobile flow)" "$([ "$MERR" == "[]" ] && echo 1 || echo 0)" "$MERR"

echo ""
echo "== DESKTOP 1280x800 sanity =="
agent-browser set viewport 1280 800 >/dev/null 2>&1
agent-browser open "$BASE/" >/dev/null 2>&1
D1=$(WAIT "(() => document.querySelector('.legal-gate-modal') ? 'gate' : 'no')()" '^gate' 30)
ok "D1 gate mounts on desktop" "$(echo "$D1" | grep -qE '^gate' && echo 1 || echo 0)" "$D1"
J "(() => { document.querySelector('.legal-consent-btn').click(); return 'ok'; })()" >/dev/null 2>&1
D2=$(WAIT "(() => { const ls=[...document.querySelectorAll('.app-footer-link')]; return ls.length===2 ? 'links:'+ls.map(b=>b.textContent.trim()).join('|') : 'no'; })()" '^links:Privacy Policy\|Disclaimer' 45)
ok "D2 desktop: consent → dashboard, footer [Privacy Policy|Disclaimer]" "$(echo "$D2" | grep -qE '^links:Privacy Policy\|Disclaimer' && echo 1 || echo 0)" "$D2"

echo ""
echo "==================================="
echo "CONSENT E2E: $pass pass, $fail fail"
pkill -f "node src/index.js" 2>/dev/null
exit 0
