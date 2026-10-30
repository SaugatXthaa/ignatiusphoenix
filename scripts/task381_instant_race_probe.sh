#!/bin/bash
# Task 381 — formatter instant-render RACE probe (engine lands MID-FLIGHT).
#
# Simulates the real phone case faithfully: the in-browser engine (~100ms
# load) vs a SLOW server round-trip (a 6s delaying proxy in front of the
# local server — the Render cold-start class). Pins:
#   P1  engine bundle aborted at boot → app mounts (parse-time warm fails soft)
#   P2  server fallback STILL completes honestly through the delay (card renders)
#   P3  engine becomes reachable mid-session → the NEXT keystroke's card must
#       render LOCALLY within 3s (engine beats the 6s server) and clear the
#       "Rendering preview…" label — the pre-fix code waited the full server
#       RTT (probe baseline: mid=0 at 3s, label stuck)
#   P4  ISOLATED scenario-card race: fresh page (engine re-aborted + reload,
#       loader promise reset) → scenario switch must render via the engine
#       race within 3s
#   P5  routes/proxy cleaned up, 0 page errors
#
# BASE env overrides the target (default local :7163; the proxy rides :7164).
set -u
UPSTREAM="${BASE:-http://localhost:7163}"
PROXY_PORT=7164
BASE="http://localhost:$PROXY_PORT"
DELAY_MS="${T381_DELAY_MS:-6000}"
export AGENT_BROWSER_SESSION=task381race

pass=0; fail=0
ok() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS $1${3:+ — $3}"; else fail=$((fail+1)); echo "  FAIL $1${3:+ — $3}"; fi; }
unq() { printf '%s' "$1" | sed 's/^"//; s/"$//; s/\\"/"/g'; }

# ── delaying proxy: /api/formatter-preview responses held DELAY_MS, all else direct
# (marker comment in the cmdline lets the pre-run cleanup kill stale instances)
pkill -f 'task381-delay-proxy' 2>/dev/null; sleep 0.5
UPSTREAM="$UPSTREAM" PROXY_PORT="$PROXY_PORT" DELAY_MS="$DELAY_MS" node -e '
/*task381-delay-proxy*/
const http = require("http");
const UP = new URL(process.env.UPSTREAM), DELAY = Number(process.env.DELAY_MS) || 6000;
http.createServer((req, res) => {
  // Transparent same-origin proxy: the server enforces an origin check on
  // POSTs ("Cross-site request blocked.") — rewrite Origin/Referer to the
  // upstream origin so the page on :7164 is seen as same-origin.
  const opts = { host: UP.hostname, port: UP.port, path: req.url, method: req.method, headers: { ...req.headers, host: UP.host, origin: UP.origin, referer: UP.origin + "/" } };
  const up = http.request(opts, (ur) => {
    const chunks = [];
    ur.on("data", (c) => chunks.push(c));
    ur.on("end", () => {
      const done = () => {
        res.writeHead(ur.statusCode, ur.headers);
        res.end(Buffer.concat(chunks));
      };
      if (req.url.includes("/api/formatter-preview")) setTimeout(done, DELAY); else done();
    });
  });
  up.on("error", () => { try { res.writeHead(502); res.end("proxy-upstream-error"); } catch {} });
  req.pipe(up);
}).listen(Number(process.env.PROXY_PORT), "127.0.0.1", () => console.log("proxy-up"));
' UPSTREAM="$UPSTREAM" PROXY_PORT="$PROXY_PORT" DELAY_MS="$DELAY_MS" > /tmp/t381_proxy.log 2>&1 &
PROXY_PID=$!
trap 'kill $PROXY_PID 2>/dev/null; pkill -f task381-delay-proxy 2>/dev/null; agent-browser network unroute "**/formatter-engine*" >/dev/null 2>&1; agent-browser network unroute "**/api/formatter-preview" >/dev/null 2>&1' EXIT
for i in $(seq 1 20); do grep -q proxy-up /tmp/t381_proxy.log 2>/dev/null && break; sleep 0.25; done

agent-browser close --all >/dev/null 2>&1
sleep 1

# ── abort the engine bundle BEFORE the page loads (warm fails, promise resets)
agent-browser network route "**/formatter-engine*" --abort >/dev/null 2>&1
agent-browser open "$BASE/" --viewport 430x932 >/dev/null 2>&1

MOUNTED=""
for i in $(seq 1 30); do
  MOUNTED=$(cat <<'EOF' | agent-browser eval --stdin 2>/dev/null
(() => (document.querySelectorAll('button').length > 5 ? 'mounted:' + document.querySelectorAll('button').length : 'waiting'))()
EOF
)
  [[ "$(unq "$MOUNTED")" == mounted:* ]] && break
  sleep 1
done
ok "P1 app mounts with engine aborted" "$([[ "$(unq "$MOUNTED")" == mounted:* ]] && echo 1 || echo 0)" "$(unq "$MOUNTED")"

cat <<'EOF' | agent-browser eval --stdin >/dev/null 2>&1
(() => {
  window.__t381 = { errors: [] };
  window.addEventListener('error', (e) => window.__t381.errors.push('page:' + e.message));
  window.__setNative = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  return 'instrumented';
})()
EOF

# ── open the Formatter section
cat <<'EOF' | agent-browser eval --stdin >/dev/null 2>&1
(() => {
  const btn = [...document.querySelectorAll('button, a, [role="tab"]')].find(b => /formatter/i.test((b.textContent || '').trim()));
  if (btn) { btn.click(); return 'formatter-opened'; }
  return 'formatter-missing';
})()
EOF
sleep 1

# ── P2: engine absent + SLOW server → the fallback still completes honestly
cat <<'EOF' | agent-browser eval --stdin >/dev/null 2>&1
(() => {
  const ta = [...document.querySelectorAll('textarea')].find(t => (t.placeholder || '').includes('stream name'));
  if (!ta) return 'name-ta-missing';
  window.__setNative(ta, 'T381RACE · {stream.title}');
  return 'typed';
})()
EOF
P2="pending"
for i in $(seq 1 40); do
  P2=$(cat <<'EOF' | agent-browser eval --stdin 2>/dev/null
(() => { const t = document.body.innerText; const i = t.indexOf('Error:'); return 'T381P2 engine=' + (window.PhoenixFormatterEngine ? 1 : 0) + ' card=' + (t.includes('T381RACE') ? 1 : 0) + ' err=' + (i >= 0 ? 1 : 0) + ' errtxt=' + encodeURIComponent(i >= 0 ? t.slice(i, i + 80) : '-'); })()
EOF
)
  echo "$P2" | grep -q 'card=1' && break
  sleep 0.5
done
echo "  P2 state: $(unq "$P2") (poll $((i/2))s)"
ok "P2 server fallback completes honestly (slow server)" "$(echo "$P2" | grep -q 'card=1' && echo "$P2" | grep -q 'err=0' && echo 1 || echo 0)" "$(unq "$P2")"

# ── P3: engine now REACHABLE, server still 6s-slow → the next keystroke must
#        render LOCALLY (≤3s) and clear the loading label
agent-browser network unroute "**/formatter-engine*" >/dev/null 2>&1
sleep 0.5
cat <<'EOF' | agent-browser eval --stdin >/dev/null 2>&1
(() => {
  const ta = [...document.querySelectorAll('textarea')].find(t => (t.placeholder || '').includes('stream name'));
  if (!ta) return 'name-ta-missing';
  window.__setNative(ta, 'T381MID · {stream.title}');
  return 'typed2';
})()
EOF
P3="pending"
for i in $(seq 1 12); do
  P3=$(cat <<'EOF' | agent-browser eval --stdin 2>/dev/null
(() => 'T381P3 eng=' + (window.PhoenixFormatterEngine ? 1 : 0) + ' mid=' + (document.body.innerText.includes('T381MID') ? 1 : 0) + ' label=' + (document.body.innerText.includes('Rendering preview') ? 1 : 0) + ' err=' + (document.body.innerText.includes('Error:') ? 1 : 0))()
EOF
)
  echo "$P3" | grep -q 'mid=1' && break
  sleep 0.25
done
echo "  P3 state: $(unq "$P3") (poll ${i}×0.25s)"
ok "P3 engine lands mid-flight → LOCAL render wins ≤3s, label cleared" "$(echo "$P3" | grep -q 'mid=1' && echo "$P3" | grep -q 'label=0' && echo "$P3" | grep -q 'eng=1' && echo "$P3" | grep -q 'err=0' && echo 1 || echo 0)" "$(unq "$P3")"

# ── P4: ISOLATED scenario race — re-abort engine + reload (fresh loader),
#        then engine reachable + server still slow → switch must render ≤3s
agent-browser network route "**/formatter-engine*" --abort >/dev/null 2>&1
agent-browser reload >/dev/null 2>&1
for i in $(seq 1 30); do
  RE=$(cat <<'EOF' | agent-browser eval --stdin 2>/dev/null
(() => (document.querySelectorAll('button').length > 5 ? 'mounted' : 'waiting'))()
EOF
)
  [[ "$(unq "$RE")" == mounted ]] && break
  sleep 1
done
cat <<'EOF' | agent-browser eval --stdin >/dev/null 2>&1
(() => {
  const btn = [...document.querySelectorAll('button, a, [role="tab"]')].find(b => /formatter/i.test((b.textContent || '').trim()));
  if (btn) { btn.click(); return 'formatter-opened'; }
  return 'formatter-missing';
})()
EOF
sleep 1
agent-browser network unroute "**/formatter-engine*" >/dev/null 2>&1
cat <<'EOF' | agent-browser eval --stdin >/dev/null 2>&1
(() => {
  window.__t381 = { errors: [] }; // re-instrument AFTER the reload (P5 reads this)
  window.addEventListener('error', (e) => window.__t381.errors.push('page:' + e.message));
  const tabs = [...document.querySelectorAll('button, [role="tab"]')];
  const prev = tabs.find(b => /^preview$/i.test((b.textContent || '').trim()));
  if (prev) { prev.click(); return 'preview-tab'; }
  return 'preview-tab-missing';
})()
EOF
sleep 1
cat <<'EOF' | agent-browser eval --stdin >/dev/null 2>&1
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  if (!sel) return 'scenario-select-missing';
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  const target = [...sel.options].find(o => o.value === 'series') ? 'series' : sel.options[1]?.value;
  setter.call(sel, target);
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return 'scenario-set:' + target;
})()
EOF
P4="pending"
for i in $(seq 1 12); do
  P4=$(cat <<'EOF' | agent-browser eval --stdin 2>/dev/null
(() => 'T381P4 err=' + (document.body.innerText.includes('Error:') ? 1 : 0) + ' cards=' + document.querySelectorAll('.formatter-preview .stream-card').length + ' eng=' + (window.PhoenixFormatterEngine ? 1 : 0))()
EOF
)
  echo "$P4" | grep -qE 'cards=[1-9]' && break
  sleep 0.25
done
echo "  P4 state: $(unq "$P4") (poll ${i}×0.25s)"
ok "P4 scenario card renders via engine race ≤3s (no error)" "$(echo "$P4" | grep -q 'err=0' && echo "$P4" | grep -qE 'cards=[1-9]' && echo "$P4" | grep -q 'eng=1' && echo 1 || echo 0)" "$(unq "$P4")"

# ── P5: cleanup + page errors
P5=$(cat <<'EOF' | agent-browser eval --stdin 2>/dev/null
(() => 'T381P5 errors=' + ((window.__t381?.errors || []).length))()
EOF
)
ok "P5 zero page errors" "$(echo "$P5" | grep -q 'errors=0' && echo 1 || echo 0)" "$(unq "$P5")"

echo "════ task381 instant-race probe: $pass PASS / $fail FAIL ════"
exit $([ "$fail" = "0" ] && echo 0 || echo 1)
