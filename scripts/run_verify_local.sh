#!/usr/bin/env bash
# Boot the engine on :7331 and run the 63-check security verifier against it,
# then shut down (sandbox kills background processes between tool calls).
cd "$(dirname "$0")/.." || exit 1
pkill -f "node src/index.js" 2>/dev/null; sleep 1
rm -rf /tmp/pxverify; mkdir -p /tmp/pxverify
PORT=7331 DATABASE_URL='file:///tmp/pxverify/laws.db' SECRET_KEY='dev-verify-secret' node src/index.js >/tmp/px7331.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do sleep 1; curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"' && break; done
node scripts/task451_verify_local.mjs 2>&1 | tail -6
kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
pkill -f "node src/index.js" 2>/dev/null
