#!/bin/bash
# Task 248 — local E2E: boot addon, isolated vidy probes, kill server.
cd /home/z/my-project/phoenix-analysis
PORT=7248 node src/index.js > /tmp/vidy_boot.log 2>&1 &
SRV=$!
for i in $(seq 1 20); do sleep 1; curl -s -o /dev/null --max-time 2 "http://127.0.0.1:7248/health" && break; done
echo "=== server up (pid $SRV) ==="

echo "=== MOVIE: Inception (tmdb:27205) ==="
curl -s --max-time 90 "http://127.0.0.1:7248/debug/source/vidy?type=movie&id=tmdb:27205" -o /tmp/vidy_movie.json -w "HTTP %{http_code} in %{time_total}s\n"

echo "=== TV: Breaking Bad S1E1 (tmdb:1396:1:1) ==="
curl -s --max-time 90 "http://127.0.0.1:7248/debug/source/vidy?type=series&id=tmdb:1396:1:1" -o /tmp/vidy_tv.json -w "HTTP %{http_code} in %{time_total}s\n"

kill $SRV 2>/dev/null
echo "=== server stopped ==="
