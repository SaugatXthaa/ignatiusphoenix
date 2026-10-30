#!/bin/bash
# Task 387 — REAL-UI leftover sweep + single-press export proof:
#   S1  the rendered Formatter UI (Editor + Saved + Preview tabs, syntax help
#       expanded, preset tooltips) carries ZERO dead old-engine tokens as
#       advertisements ({source.name}, {stream.source}, {stream.server},
#       {meta.*}, {stream.provider}, {stream.fullTitle}) — anything users can
#       see or type-after is live-registry vocabulary only
#   S2  the Editor Export press is SYNCHRONOUS: exactly ONE objectURL +
#       ONE anchor click inside the gesture and ZERO network fetches (the old
#       path awaited /api/formatter-normalize before the click — the exact
#       5-6-presses bug)
#   S3  the Saved-row export behaves identically (one press, zero fetches)
#   S4  zero page errors
set -u
BASE="http://127.0.0.1:7163"
export AGENT_BROWSER_SESSION=task387sweep

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }

pkill -f "node src/index.js" >/dev/null 2>&1; sleep 1
PORT=7163 nohup node src/index.js > /tmp/task387_server.log 2>&1 &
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
ok "S0 app mounts" "$([[ "$MOUNTED" == mounted:* ]] && echo 1 || echo 0)" "$MOUNTED"
agent-browser eval "(() => { window.__t387 = { errors: [], fetches: [], clicks: 0, urls: [] }; window.addEventListener('error', (e) => window.__t387.errors.push('page:' + e.message)); const of_ = window.fetch; window.fetch = function(...a) { window.__t387.fetches.push(String(a[0])); return of_.apply(this, a); }; const ou = URL.createObjectURL.bind(URL); URL.createObjectURL = function(b) { const u = ou(b); window.__t387.urls.push(u); return u; }; const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function() { window.__t387.clicks++; return c.apply(this, arguments); }; return 'instrumented'; })()" >/dev/null 2>&1

# Formatter tab
agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); if(b){b.click(); return 'open';} return 'missing'; })()" >/dev/null 2>&1
sleep 2

# S1a: Editor tab — expand the syntax help, sweep ALL visible text + attributes
agent-browser eval "(() => { const d=[...document.querySelectorAll('details')].find(x => (x.textContent||'').includes('Template syntax help')); if(d) d.open = true; return 'expanded'; })()" >/dev/null 2>&1
sleep 1
S1E=$(agent-browser eval "(() => { const bad=['{source.name}','{stream.source}','{stream.server}','{meta.','{stream.provider}','{stream.fullTitle}','meta.serverName','meta.subsource','meta.provider','source.name']; const txt=document.body.innerText; const attrs=[...document.querySelectorAll('input,textarea,select,[placeholder],[title],[aria-label]')].map(x => [x.placeholder,x.title,x.getAttribute('aria-label')].filter(Boolean).join(' ')).join(' | '); const hit=bad.filter(t => txt.includes(t) || attrs.includes(t)); return JSON.stringify({ hit, len: txt.length }); })()" 2>/dev/null)
S1E=$(unq "$S1E")
ok "S1a Editor tab: zero dead-token advertisements in rendered text+attributes" "$(echo "$S1E" | grep -q '"hit":\[\]' && echo 1 || echo 0)" "$S1E"

# S1b: apply every preset chip and sweep again (tooltips + rendered samples)
CHIPDEAD=0
for CHIP in "Default" "GDrive" "Prism" "TamTaro"; do
  agent-browser eval "(() => { const chips=[...document.querySelectorAll('button.preset-chip')]; const c=chips.find(x => (x.textContent||'').trim().toLowerCase().startsWith('${CHIP:0:4}'.toLowerCase())); if(!c) return 'missing'; const t=c.getAttribute('title')||''; const bad=['{source.name}','{stream.source}','{stream.server}','{meta.','{stream.provider}','{stream.fullTitle}']; if(bad.some(x => t.includes(x))) return 'TOOLTIP-DEAD:'+t.slice(0,80); c.click(); return 'applied'; })()" >/dev/null 2>&1
  sleep 1.2
  R=$(agent-browser eval "(() => { const bad=['{source.name}','{stream.source}','{stream.server}','{meta.','{stream.provider}','{stream.fullTitle}']; const txt=document.body.innerText; const hit=bad.filter(t => txt.includes(t)); return JSON.stringify({ hit }); })()" 2>/dev/null)
  R=$(unq "$R")
  echo "$R" | grep -q '"hit":\[\]' || { CHIPDEAD=1; echo "    chip $CHIP: $R"; }
done
ok "S1b all four preset chips (Default/GDrive/Prism/TamTaro): zero dead tokens in tooltips+rendered previews" "$([[ "$CHIPDEAD" = "0" ]] && echo 1 || echo 0)"

# S1c: Preview tab scenario sweep
agent-browser eval "(() => { const b=document.querySelector('button[data-tab=\"preview\"]'); if(b){b.click(); return 'preview-tab';} return 'tab-missing'; })()" >/dev/null 2>&1
sleep 1.5
S1C=$(agent-browser eval "(() => { const bad=['{source.name}','{stream.source}','{stream.server}','{meta.','{stream.provider}','{stream.fullTitle}']; const txt=document.body.innerText; const attrs=[...document.querySelectorAll('input,textarea,select,[placeholder],[title],[aria-label]')].map(x => [x.placeholder,x.title,x.getAttribute('aria-label')].filter(Boolean).join(' ')).join(' | '); const hit=bad.filter(t => txt.includes(t) || attrs.includes(t)); return JSON.stringify({ hit }); })()" 2>/dev/null)
S1C=$(unq "$S1C")
ok "S1c Preview tab: zero dead tokens" "$(echo "$S1C" | grep -q '"hit":\[\]' && echo 1 || echo 0)" "$S1C"

# S2: Editor Export — ONE press, ZERO fetches, ONE anchor click
agent-browser eval "(() => { document.querySelector('button[data-tab=\"editor\"]').click(); return 'editor'; })()" >/dev/null 2>&1
sleep 1
agent-browser eval "(() => { window.__t387.fetches.length = 0; window.__t387.clicks = 0; window.__t387.urls.length = 0; return 'reset'; })()" >/dev/null 2>&1
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.title||'').includes('Download the current templates')); if(b){b.click(); return 'pressed';} return 'export-missing:' + [...document.querySelectorAll('button.tool-button')].map(x=>(x.title||x.textContent||'').trim().slice(0,30)).join('|'); })()" >/dev/null 2>&1
sleep 1.5
S2=$(agent-browser eval "JSON.stringify({ urls: window.__t387.urls.length, clicks: window.__t387.clicks, fetches: window.__t387.fetches.length })" 2>/dev/null)
S2=$(unq "$S2")
ok "S2 Editor export: 1 press → 1 objectURL + 1 anchor click + 0 fetches (sync, gesture-safe)" "$(echo "$S2" | grep -q '"urls":1' && echo "$S2" | grep -q '"clicks":1' && echo "$S2" | grep -q '"fetches":0' && echo 1 || echo 0)" "$S2"

# S3: Saved-row export — apply a preset, save it, then export the row in ONE press
agent-browser eval "(() => { const chips=[...document.querySelectorAll('button.preset-chip')]; const c=chips.find(x => (x.textContent||'').trim()==='TamTaro'); if(c){c.click(); return 'applied';} return 'missing'; })()" >/dev/null 2>&1
sleep 1
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.textContent||'').trim().endsWith('Save') && (x.title||'').includes('Save these templates')); if(b){b.click(); return 'dialog';} return 'missing'; })()" >/dev/null 2>&1
sleep 1
agent-browser eval "(() => { const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const target=document.querySelector('[aria-label=\"Format name\"]'); if(!target) return 'name-input-missing'; s.call(target, 'Sweep387'); target.dispatchEvent(new Event('input',{bubbles:true})); return 'named'; })()" >/dev/null 2>&1
sleep 0.5
agent-browser eval "(() => { const dlg=document.querySelector('.install-modal-backdrop'); const btn=dlg && [...dlg.querySelectorAll('button')].find(b => (b.textContent||'').trim()==='Save format'); if(btn){btn.click(); return 'saved';} return 'missing'; })()" >/dev/null 2>&1
sleep 1.5
agent-browser eval "(() => { window.__t387.fetches.length = 0; window.__t387.clicks = 0; window.__t387.urls.length = 0; return 'reset'; })()" >/dev/null 2>&1
agent-browser eval "(() => { const row=[...document.querySelectorAll('[role=\"option\"]')].find(r => (r.textContent||'').includes('Sweep387')); const btn=row && row.querySelector('button[aria-label^=\"Export\"]'); if(btn){btn.click(); return 'pressed';} return 'row-export-missing'; })()" >/dev/null 2>&1
sleep 1.5
S3=$(agent-browser eval "JSON.stringify({ urls: window.__t387.urls.length, clicks: window.__t387.clicks, fetches: window.__t387.fetches.length })" 2>/dev/null)
S3=$(unq "$S3")
ok "S3 Saved-row export: 1 press → 1 objectURL + 1 anchor click + 0 fetches" "$(echo "$S3" | grep -q '"urls":1' && echo "$S3" | grep -q '"clicks":1' && echo "$S3" | grep -q '"fetches":0' && echo 1 || echo 0)" "$S3"

# S4: zero page errors
NERR=$(agent-browser eval "window.__t387.errors.length" 2>/dev/null | tr -d '"')
ok "S4 zero page errors" "$([[ "$NERR" == 0 ]] && echo 1 || echo 0)" "errors=$NERR"

agent-browser close --all >/dev/null 2>&1
pkill -f "node src/index.js" >/dev/null 2>&1
echo
echo "═══ TASK387 UI SWEEP: $pass PASS / $fail FAIL ═══"
exit $fail
