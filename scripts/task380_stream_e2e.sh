#!/usr/bin/env bash
# Task 380 — end-to-end /stream tests (full pipeline: sources → extractors → cards)
set -u
cd /home/z/my-project/phoenix-analysis

pkill -f "node src/index.js" 2>/dev/null
sleep 1

PORT=7163 node src/index.js > /tmp/task380_boot.log 2>&1 &
for i in $(seq 1 30); do
  if curl -s -o /dev/null http://127.0.0.1:7163/health 2>/dev/null; then break; fi
  sleep 1
done
echo "server up"

stream_test() {
  local path="$1" label="$2"
  local out
  out=$(curl -s "http://127.0.0.1:7163${path}" --max-time 75)
  echo "=== ${label} ==="
  echo "${out}" | node -e '
    let raw = "";
    process.stdin.on("data", (c) => raw += c);
    process.stdin.on("end", () => {
      try {
        const j = JSON.parse(raw);
        const streams = j.streams || [];
        console.log("cards:", streams.length);
        const german = streams.filter(s => (s.title || "").match(/KinoGer|Filmpalast|MegaKino|HDFilme|Moflix|Vavoo/i)
          || (s.name || "").match(/KinoGer|Filmpalast|MegaKino|HDFilme|Moflix|Vavoo/i));
        console.log("german-wave cards:", german.length);
        for (const s of german.slice(0, 8)) {
          console.log(`  [${s.name || "?"}] ${(s.title || "").slice(0, 70)}`);
        }
        const fourK = streams.filter(s => /2160|4k/i.test(s.name || s.title || ""));
        console.log("4K cards (all sources):", fourK.length);
      } catch (e) {
        console.log("PARSE FAIL:", e.message, raw.slice(0, 200));
      }
    });
  '
}

stream_test "/stream/movie/tt1375666.json" "Inception (movie)"
stream_test "/stream/series/tt0944947:1:1.json" "GoT S1E1 (series)"
stream_test "/stream/series/tt2202441:1:1.json" "Solo Leveling S1E1 (anime series)"
stream_test "/stream/movie/tt568124.json" "Your Name (anime movie)"

pkill -f "node src/index.js" 2>/dev/null
echo "e2e done"
