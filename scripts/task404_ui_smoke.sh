#!/usr/bin/env bash
# Task 404 real-UI smoke v2 — native-setter fills (React onChange law),
# progressive output, tight sleeps. Boot + full flow in ONE call.
set -u
cd /home/z/my-project/phoenix-analysis
pkill -f "node src/index.js" 2>/dev/null; sleep 1
rm -rf /tmp/t404-ui; mkdir -p /tmp/t404-ui
# NOTE: booted WITHOUT ADDON_PASSWORD — matching the production deployment
# shape. (With it set, the login dialog itself demands the addon-password
# second factor for a fresh account — a pre-existing deployment interaction,
# covered at API level by task404 §2's trust legs. The trust-row UI branch is
# statically pinned in §1 and renders only when requiresAddonPassword.)
PORT=7169 DATABASE_URL=file:///tmp/t404-ui/main.db CONFIG_SYNC_FILE=/tmp/t404-ui/sync.json SECRET_KEY=task404-ui-smoke node src/index.js > /tmp/t404-ui/boot.log 2>&1 &
for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:7169/health 2>/dev/null && break; sleep 0.5; done
UUID=$(curl -s -X POST http://127.0.0.1:7169/api/user -H 'Content-Type: application/json' -d '{"password":"UiSmoke!404","config":{"source_4khdhub":"on"}}' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log(j.userUUID||j.uuid||'')})")
echo "uuid=$UUID"

ab() { agent-browser "$@" 2>/dev/null; }
ab close
ab open "http://127.0.0.1:7169/configure"
ab set viewport 1280 900
sleep 1.5
echo "GATE: $(ab eval "(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='I CONSENT'); if(b){b.click(); return 'ok';} return 'none'; })()")"
sleep 0.8
echo "LOGIN: $(ab eval "(() => { const b=[...document.querySelectorAll('button')].find(x=>(x.getAttribute('aria-label')||'').includes('Log in with a saved configuration')); if(!b) return 'no-btn'; b.click(); return 'open'; })()")"
sleep 0.8
ab eval "((u) => { const set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; const i=document.querySelector('#login-uuid-input'); set.call(i,u); i.dispatchEvent(new Event('input',{bubbles:true})); const p=document.querySelector('#login-pw-input'); set.call(p,'UiSmoke!404'); p.dispatchEvent(new Event('input',{bubbles:true})); return 'f'; })(\"$UUID\")" > /dev/null
echo "LOAD: $(ab eval "(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Load'); if(!b) return 'no-btn'; b.click(); return 'clicked'; })()")"
sleep 3
echo "TAB: $(ab eval "(() => { const t=[...document.querySelectorAll('button,a,[role=tab]')].find(x=>x.textContent.trim().toLowerCase()==='account'); if(!t) return 'no-tab'; t.click(); return 'ok'; })()")"
sleep 1.5
echo '--- card assertions ---'
ab eval "(() => {
  const sec = [...document.querySelectorAll('.section-title')].map(x => x.textContent.trim());
  const idx = (n) => sec.findIndex(s => s.toLowerCase().includes(n));
  const body = document.body.innerText;
  return JSON.stringify({ order: idx('security email') >= 0 && idx('addon access') > idx('security email') && idx('danger zone') > idx('addon access'), openStatus: body.includes('Open (anyone with the link)'), protectBtn: !!([...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Protect addon')), trustRow: body.includes('Trusted status') });
})()"
echo '--- protect flow ---'
echo "ARM: $(ab eval "(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Protect addon'); if(!b) return 'no-btn'; b.click(); return 'armed'; })()")"
sleep 0.5
echo "CONFIRM: $(ab eval "(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Really protect? Press again'); if(!b) return 'no-armed'; b.click(); return 'sent'; })()")"
sleep 3
ab eval "(() => { const body=document.body.innerText; return JSON.stringify({ protected: body.includes('Protected (auth URL)'), urlField: body.includes('Your protected install URL'), honestMsg: body.includes('reinstall'), unlockBtn: !!([...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Unlock addon')) }); })()"
echo '--- server cross-check ---'
curl -s "http://127.0.0.1:7169/api/config/is-trusted/$UUID"; echo
curl -s -o /dev/null -w 'legacy manifest after UI protect: %{http_code}\n' "http://127.0.0.1:7169/stremio/$UUID/manifest.json"
ab screenshot /tmp/t404-ui/protected.png
pkill -f "node src/index.js" 2>/dev/null
ab close
echo smoke-done
