#!/usr/bin/env bash
# Task 285 r4 local verify — subtitle save-echo + resilient-login fixes.
# Boots the real server on :7163 and verifies the r4 contract end to end.
set -u
BASE="http://127.0.0.1:7163"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); echo "PASS: $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL: $1"; }

# 1. Boot
PORT=7163 node src/index.js > /tmp/task285_r4_boot.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; wait $SRV 2>/dev/null' EXIT
for i in $(seq 1 40); do
  sleep 0.5
  curl -sf "$BASE/manifest.json" > /tmp/r4_manifest.json 2>/dev/null && break
done
grep -q '"version": *"1.9.34"' /tmp/r4_manifest.json && ok "manifest boots 1.9.34" || bad "manifest version"

# 2. configure.js carries the r4 markers
curl -s "$BASE/public/configure.js?v=215" > /tmp/r4_configure.js
for marker in "fetchResilient" "WAKE_RETRY_STATUS" "subStateFromConfigMap" "serverSubStateRef" "Subtitle settings changed" "subtitleState"; do
  grep -q "$marker" /tmp/r4_configure.js && ok "configure.js marker: $marker" || bad "configure.js marker: $marker"
done

# 3. configure.css carries the warn vars; html carries new busters
curl -s "$BASE/public/configure.css?v=172" | grep -q -- "--warn:" && ok "css --warn var" || bad "css --warn var"
curl -s "$BASE/configure" | grep -q "configure.js?v=215" && ok "html js buster v=215" || bad "html js buster"
curl -s "$BASE/configure" | grep -q "configure.css?v=172" && ok "html css buster v=172" || bad "html css buster"

# 4. Local env has NO DATABASE_URL → userStore degrades to a clean 503 and the
#    addon keeps booting (documented contract). The REAL save/update echo +
#    dual-subtitle chain is verified on PRODUCTION after deploy (prod carries
#    the Neon store) — see scripts/task285_r4_prod_verify.sh.
SAVE_CODE=$(curl -s -o /tmp/r4_save.json -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"config":{},"password":"x"}' "$BASE/api/config/save")
[ "$SAVE_CODE" = "503" ] && ok "save degrades clean 503 without DB (local)" || bad "save local code=$SAVE_CODE (want 503)"
grep -q "database not configured" /tmp/r4_save.json && ok "503 body shape intact" || bad "503 body"

# 5. Server echo wiring present in index.js (echo verified live on prod)
grep -q "subtitleState: subtitleStateOf(persistedConfig || configWithTimestamp)" src/index.js && ok "save route echoes subtitleState" || bad "save echo wiring"
grep -q "subtitleState: subtitleStateOf(persistedConfig || configWithTimestamp)" src/index.js && grep -c "subtitleState: subtitleStateOf" src/index.js | grep -q "^2$" && ok "update route echoes subtitleState" || bad "update echo wiring"

# 6. Unit-check subtitleStateOf behavior via a node harness that stubs the
#    module-free function body (copied verbatim from src/index.js at test time
#    so the test ALWAYS matches shipped code).
node -e '
const fs = require("fs");
const src = fs.readFileSync("src/index.js", "utf8");
const m = src.match(/function subtitleStateOf\(cfg\) \{[\s\S]*?\n\}/);
if (!m) { console.error("FAIL: subtitleStateOf not found"); process.exit(1); }
const fn = new Function("return " + m[0])();
const s1 = fn({ subsource_api_key: "k1", wyzie_api_key: "k2", sub_langs_primary: "en", sub_langs_secondary: "ko,ja", sub_dual: "on", local_versions: [{ id: 1 }] });
if (s1.keys !== 2 || JSON.stringify(s1.primary) !== JSON.stringify(["en"]) || JSON.stringify(s1.secondary) !== JSON.stringify(["ko","ja"]) || s1.dual !== true) { console.error("FAIL state1", JSON.stringify(s1)); process.exit(1); }
if (JSON.stringify(s1.providers) !== JSON.stringify(["subsource","wyzie"])) { console.error("FAIL providers", JSON.stringify(s1.providers)); process.exit(1); }
const s2 = fn({ sub_dual: true });
if (s2.keys !== 0 || s2.dual !== true || JSON.stringify(s2.primary) !== "[]") { console.error("FAIL state2", JSON.stringify(s2)); process.exit(1); }
const s3 = fn(null);
if (s3.keys !== 0 || s3.dual !== false) { console.error("FAIL null", JSON.stringify(s3)); process.exit(1); }
console.log("subtitleStateOf unit OK");
' && ok "subtitleStateOf unit (keys/langs/dual/null-safety)" || bad "subtitleStateOf unit"

# 7. client compare helpers unit (subStateFromConfigMap + subStatesEqual)
node scripts/task285_r4_client_unit.mjs && ok "client subState helpers unit" || bad "client subState helpers unit"

echo ""
echo "== r4 local verify: $PASS passed, $FAIL failed =="
exit $FAIL
