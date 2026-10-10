#!/bin/bash
# Task 248 — final local proof: 5s ffmpeg extract through the addon /proxy.
cd /home/z/my-project/phoenix-analysis
PORT=7251 node src/index.js > /tmp/vidy_boot4.log 2>&1 &
SRV=$!
for i in $(seq 1 20); do sleep 1; curl -s -o /dev/null --max-time 2 "http://127.0.0.1:7251/health" && break; done
curl -s --max-time 60 -H "x-forwarded-proto: http" "http://127.0.0.1:7251/stream/movie/tt1375666.json?sources=vidy" -o /tmp/vidy_stream2.json -w "stream HTTP %{http_code} in %{time_total}s\n"
PICK=$(python3 -c "
import json
d = json.load(open('/tmp/vidy_stream2.json'))
for s in d.get('streams', []):
    u = s.get('url','')
    if '/proxy?' in u and 'zenoak' in u:
        print(u); break
")
echo "PICK: ${PICK:0:70}..."
timeout 120 ffmpeg -y -v error -protocol_whitelist "file,http,https,tcp,tls,crypto,data" -allowed_extensions ALL -extension_picky 0 -i "$PICK" -t 5 -c copy /tmp/vidy_proxy5s.mp4 2>&1 | head -3
ls -la /tmp/vidy_proxy5s.mp4 2>/dev/null | awk '{print "EXTRACT BYTES:", $5}'
ffprobe -v error -show_entries stream=codec_name,width,height -of csv /tmp/vidy_proxy5s.mp4 2>/dev/null | head -2
kill $SRV 2>/dev/null
echo done
