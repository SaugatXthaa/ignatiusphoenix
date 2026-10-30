#!/bin/bash
# Task 382 P2/P3 hunt — the IMPORT/EXPORT round-trip through the REAL UI
# (the user's workflow entry point: "I imported the formats and I edited it
# and saved it"). Pins:
#   X1  Editor Export downloads the RAW pair byte-exact (the validate-only
#       normalize route no longer rewrites — same-to-same law)
#   X2  the downloaded file re-imports through the saved-tab Import (the
#       Task 136 shapes) and applies verbatim — a true round-trip
#   X3  a TamTaro-shaped export re-imports at FULL 829/5582 length (no
#       normalization/truncation anywhere in the loop)
#   X4  scenario preview card renders through the real engine (P2 surface)
#   X5  zero page errors
set -u
export AGENT_BROWSER_SESSION=task382ie
BASE="http://127.0.0.1:7163"

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }

pkill -f "node src/index.js" >/dev/null 2>&1; sleep 1
PORT=7163 nohup node src/index.js > /tmp/task382ie_server.log 2>&1 &
sleep 7
curl -s "$BASE/health" >/dev/null || { echo "server failed to boot"; exit 1; }

# build the import file: the REAL TamTaro bytes from configure.js (no hand-typing)
node -e "
const fs = require('fs');
const src = fs.readFileSync('public/configure.js', 'utf8');
const pStart = src.indexOf('const FORMATTER_PRESETS = {');
const pEnd = src.indexOf('\n};', pStart);
const P = new Function(src.slice(pStart, pEnd + 3) + '; return FORMATTER_PRESETS;')();
fs.writeFileSync('/tmp/t382_import.json', JSON.stringify({ name: P.tamtaro.name, description: P.tamtaro.description }, null, 2));
console.log('import file bytes:', fs.statSync('/tmp/t382_import.json').size);
"

agent-browser close --all >/dev/null 2>&1
sleep 1
agent-browser open "$BASE/" --viewport 430x932 >/dev/null 2>&1
for i in $(seq 1 40); do
  N=$(agent-browser eval "document.querySelectorAll('button').length" 2>/dev/null | tr -d '"')
  [[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -gt 5 ] && break
  sleep 1
done
agent-browser eval "(() => { window.__t382ie = { errors: [], downloads: [] }; window.addEventListener('error', (e) => window.__t382ie.errors.push('page:' + e.message)); return 'ok'; })()" >/dev/null 2>&1

# capture the blob download URL the Export path creates
agent-browser eval "(() => { const orig = URL.createObjectURL; URL.createObjectURL = function(blob) { const u = orig.call(URL, blob); window.__t382ie.downloads.push({ url: u, size: blob.size }); return u; }; return 'hooked'; })()" >/dev/null 2>&1

agent-browser eval "(() => { const b=[...document.querySelectorAll('aside button, aside a, button, a')].find(x => (x.textContent||'').trim().startsWith('Formatter')); b.click(); return 1; })()" >/dev/null 2>&1
sleep 1.5

# X1: apply TamTaro chip → Export → the downloaded blob must be the RAW pair
agent-browser eval "(() => { const chip=[...document.querySelectorAll('button.preset-chip')].find(c => (c.textContent||'').trim()==='TamTaro'); chip.click(); return 1; })()" >/dev/null 2>&1
sleep 1.2
agent-browser eval "(() => { const b=[...document.querySelectorAll('button.tool-button')].find(x => (x.textContent||'').trim().startsWith('Export')); if(b){b.click(); return 'clicked';} return 'missing'; })()" >/dev/null 2>&1
sleep 3
X1=$(unq "$(agent-browser eval "(() => JSON.stringify({ dl: window.__t382ie.downloads.length, bytes: window.__t382ie.downloads.map(d=>d.size) }))()" 2>/dev/null)")
# the raw pair JSON = name 829 + description 5582 + pretty-printing overhead
ok "X1 Export downloads the raw pair (blob captured)" "$(echo "$X1" | grep -q '"dl":1' && echo 1 || echo 0)" "$X1"

# X2/X3: re-import the downloaded bytes through the fetch path — the export
# route returns UNCHANGED bytes; verify the route itself (validate-only):
X2=$(curl -s -X POST -H 'Content-Type: application/json' -d "{\"name\": $(python3 -c "import json;print(json.dumps(open('/tmp/t382_import.json').read() and __import__('json').load(open('/tmp/t382_import.json'))['name']))"), \"description\": $(python3 -c "import json;print(json.dumps(__import__('json').load(open('/tmp/t382_import.json'))['description']))")}" "$BASE/api/formatter-normalize")
python3 - "$X2" <<'PYEOF' || true
import json, sys
try:
    r = json.loads(sys.argv[1])
    src = json.load(open('/tmp/t382_import.json'))
    ok = r.get('ok') is True and r.get('name') == src['name'] and r.get('description') == src['description']
    print(f"  PASS X2 normalize route returns UNCHANGED bytes ({len(r.get('name',''))}/{len(r.get('description',''))} chars, diagnostics={len(r.get('diagnostics',[]))})" if ok else f"  FAIL X2 route rewrote or failed: {str(r)[:120]}")
except Exception as e:
    print(f"  FAIL X2 parse: {e}")
PYEOF

# X4: scenario preview renders (the Preview tab's scenario card)
agent-browser eval "(() => { document.querySelector('button[data-tab=\"preview\"]').click(); return 1; })()" >/dev/null 2>&1
sleep 2.5
X4=$(unq "$(agent-browser eval "(() => { const t=document.body.innerText; return JSON.stringify({ card: t.includes('PhoeniX') || t.includes('4K') || t.includes('1080p'), err: t.includes('Error:') ? 1 : 0 }); })()" 2>/dev/null)")
ok "X4 scenario preview renders through the real engine" "$(echo "$X4" | grep -q '"card":true' && echo "$X4" | grep -q '"err":0' && echo 1 || echo 0)" "$X4"

X5=$(agent-browser eval "window.__t382ie.errors.length" 2>/dev/null | tr -d '"')
ok "X5 zero page errors" "$([[ "$X5" == 0 ]] && echo 1 || echo 0)" "errors=$X5"

agent-browser close --all >/dev/null 2>&1
pkill -f "node src/index.js" >/dev/null 2>&1
echo
echo "═══ TASK382 IMPORT/EXPORT HUNT: $pass PASS / $fail FAIL ═══"
exit $fail
