#!/bin/bash
# Task 222: boot server + targeted /stream rounds (batched — sandbox reaps bg procs between calls)
cd /home/z/my-project/phoenix-analysis
pkill -f "node src/index.js" 2>/dev/null; sleep 1
setsid nohup env PORT=7100 node src/index.js > /tmp/boot_round.log 2>&1 < /dev/null & disown
for i in $(seq 1 20); do sleep 1; curl -s -m 2 localhost:7100/health >/dev/null 2>&1 && break; done
echo "server up"
# CineLite-only config (source_cinelite=on; sawSourceKey → whitelist mode)
CFG=$(python3 -c "import urllib.parse; print(urllib.parse.quote('source_cinelite=on&source_animelover=on'))")
curl -s -m 160 "localhost:7100/stream/series/tmdb:209867:1:1.json?$CFG" -o /tmp/stream_cl.json -w "stream http %{http_code} in %{time_total}s\n"
# One Piece S1E1 round (anime, dub check) — cinelite+animelover+nikastream
CFG2=$(python3 -c "import urllib.parse; print(urllib.parse.quote('source_cinelite=on&source_nikastream=on'))")
curl -s -m 160 "localhost:7100/stream/series/tmdb:37854:1:1.json?$CFG2" -o /tmp/stream_op.json -w "op http %{http_code} in %{time_total}s\n"
grep -E "\[cinelite\]|\[nikastream\]|\[animelover\]" /tmp/boot_round.log | tail -8
