#!/usr/bin/env bash
# task285r24_storage_watch.sh — poll prod /api/status db block until the
# probe-artifact purge + vacuum shrink lands (or 55 min cap), then record.
B="https://ignatiusphoenix-r82q.onrender.com"
OUT=/home/z/my-project/phoenix-fix/scripts/task285r24_storage_watch.json
for i in $(seq 1 22); do
  read -r BYTES FREE UP SC <<<"$(curl -s "$B/api/status" | python3 -c "import json,sys; d=json.load(sys.stdin).get('db') or {}; print(d.get('bytes'), d.get('freeBytes'), d.get('uploadsBytes'), d.get('streamCacheRows'))" 2>/dev/null)"
  echo "$(date -u +%H:%M:%S) bytes=$BYTES free=$FREE uploads=$UP streamCache=$SC"
  if [ -n "$BYTES" ] && [ "$BYTES" -lt 90000000 ]; then
    echo "SHRUNK: $BYTES bytes (<90MB) — purge + vacuum landed"
    printf '{"shrunk":true,"bytes":%s,"freeBytes":%s,"uploadsBytes":%s,"streamCacheRows":%s,"at":"%s"}\n' "$BYTES" "$FREE" "$UP" "$SC" "$(date -u +%FT%TZ)" > "$OUT"
    exit 0
  fi
  sleep 150
done
printf '{"shrunk":false,"lastBytes":%s,"uploadsBytes":%s,"at":"%s"}\n' "$BYTES" "$UP" "$(date -u +%FT%TZ)" > "$OUT"
