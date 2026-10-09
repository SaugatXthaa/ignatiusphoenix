#!/bin/bash
# Task 223 — local verification of the CineLite vidnest-edge fallback.
# Block the vidnest API host to simulate prod's IP-gated class, boot the
# local server, probe cinelite via the debug route, then unblock.
set -u
cd /home/z/my-project/phoenix-analysis

echo "== block vidnest API host =="
cp /etc/hosts /tmp/hosts.bak.223 2>/dev/null
grep -q "new.vidnest.fun" /etc/hosts || echo "127.0.0.1 new.vidnest.fun vidnest.fun www.vidnest.fun" >> /etc/hosts
grep vidnest /etc/hosts

echo "== restart local server =="
pkill -f "node src/index.js" 2>/dev/null; sleep 1
PORT=7100 nohup node src/index.js > /tmp/task223_local.log 2>&1 &
for i in $(seq 1 30); do
  sleep 1
  curl -sf http://127.0.0.1:7100/health > /dev/null 2>&1 && break
done
curl -s http://127.0.0.1:7100/health | head -c 200; echo

echo "== probe: One Piece S1E1 (vidnest API blocked → fallback must fire) =="
curl -s "http://127.0.0.1:7100/debug/source/cinelite?type=series&id=tmdb:37854:1:1" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log('count='+j.count,'dur='+j.durationMs);for(const l of j.logs)console.log(' log:',l);for(const r of (j.results||[]))console.log(' card:',r.url&&r.url.slice(0,110),'| fmt='+r.format,'| srv='+(r.meta&&r.meta.serverName),'| subs='+((r.meta&&r.meta.subtitles)||[]).length);})"
echo
echo "== probe: Frieren S1E1 (expect derived card with 9-language subs) =="
curl -s "http://127.0.0.1:7100/debug/source/cinelite?type=series&id=tmdb:209867:1:1" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log('count='+j.count);for(const l of j.logs)console.log(' log:',l);for(const r of (j.results||[]))console.log(' card:',r.url&&r.url.slice(0,110),'| fmt='+r.format,'| srv='+(r.meta&&r.meta.serverName),'| subs='+((r.meta&&r.meta.subtitles)||[]).length);})"

echo "== unblock =="
cp /tmp/hosts.bak.223 /etc/hosts
grep -c vidnest /etc/hosts || echo "hosts restored (0 vidnest entries)"
