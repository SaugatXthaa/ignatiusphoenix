#!/usr/bin/env bash
# Task 380 round 2 — battery for the FINAL German source roster
# (kinoger, filmpalast, megakino, hdfilme, vavoovod, moflix).
set -u
cd /home/z/my-project/phoenix-analysis

pkill -f "node src/index.js" 2>/dev/null
sleep 1

PORT=7163 node src/index.js > /tmp/task380_boot.log 2>&1 &
SERVER_PID=$!

for i in $(seq 1 30); do
  if curl -s -o /dev/null http://127.0.0.1:7163/health 2>/dev/null; then break; fi
  sleep 1
done
echo "server up (pid $SERVER_PID)"

probe() {
  local sid="$1" stype="$2" tid="$3"
  local out
  out=$(curl -s "http://127.0.0.1:7163/debug/source/${sid}?type=${stype}&id=${tid}" --max-time 75)
  echo "=== ${sid} ${stype} ${tid} ==="
  echo "${out}" | node -e '
    let raw = "";
    process.stdin.on("data", (c) => raw += c);
    process.stdin.on("end", () => {
      try {
        const j = JSON.parse(raw);
        const n = j.count ?? (j.results ? j.results.length : 0);
        console.log(`count=${n} durationMs=${j.durationMs ?? "?"}${j.error ? " ERROR=" + String(j.error).slice(0, 120) : ""}`);
        for (const r of (j.results || []).slice(0, 6)) {
          console.log(`  ${r.url.href || r.url}`);
        }
      } catch {
        console.log(`RAW: ${raw.slice(0, 250)}`);
      }
    });
  '
}

# Movies
probe kinoger    movie tmdb:27205   # Inception
probe moflix     movie tmdb:27205   # Inception (Accept: */* fix)
probe hdfilme    movie tmdb:27205   # Inception
probe megakino   movie tmdb:27205   # Inception
probe filmpalast movie tmdb:27205   # Inception
probe vavoovod   movie tmdb:27205   # Inception

# Series
probe kinoger    series tmdb:1399:1:1  # GoT S1E1 (commented-rows rescue)
probe hdfilme    series tmdb:1399:1:1  # GoT S1E1 (commented-rows rescue)
probe moflix     series tmdb:1399:1:1  # GoT S1E1
probe filmpalast series tmdb:1399:1:1  # GoT S1E1
probe vavoovod   series tmdb:1399:1:1  # GoT S1E1

# Anime (rides TV path / movie path via TMDB)
probe kinoger    series tmdb:85937:1:1   # Odd Taxi S1E1
probe moflix     series tmdb:111110:1:1  # Solo Leveling S1E1
probe hdfilme    series tmdb:111110:1:1  # Solo Leveling S1E1
probe vavoovod   series tmdb:111110:1:1  # Solo Leveling S1E1
probe megakino   movie  tmdb:1292050     # Demon Slayer Mugen Train
probe kinoger    movie  tmdb:1292050     # Demon Slayer Mugen Train

pkill -f "node src/index.js" 2>/dev/null
echo "battery round 2 done"
