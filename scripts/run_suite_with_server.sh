#!/usr/bin/env bash
# Task 568 floor helper: boot the :7788 dev server, run ONE suite, kill the server.
# (The sandbox reaps detached processes between tool calls, so server+suite must
# share one invocation.)
cd "$(dirname "$0")/.." || exit 1
SUITE="$1"
pkill -f "node src/index.js" 2>/dev/null; sleep 1
rm -rf /tmp/task558dev; mkdir -p /tmp/task558dev
PORT=7788 DATABASE_URL='file:///tmp/task558dev/laws.db' SECRET_KEY='dev558-secret' node src/index.js >/tmp/px7788.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do sleep 1; curl -s --max-time 2 http://127.0.0.1:7788/health | grep -q '"status":"ok"' && break; done
echo "=== health: $(curl -s --max-time 2 http://127.0.0.1:7788/health | head -c 80)"
timeout 700 node "scripts/${SUITE}.mjs" 2>&1 | tail -4
kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
pkill -f "node src/index.js" 2>/dev/null
