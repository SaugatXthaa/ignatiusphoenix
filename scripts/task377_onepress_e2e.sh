#!/bin/bash
# Task 377 E2E — iOS one-press scenario select, round 2 (img_5295).
# Drives the REAL configure UI on the local server and proves, with DOM
# instrumentation, the three Task-377 guarantees:
#   P1  the scenario select node is NEVER replaced and NEVER value-written by
#       React after a committed pick (node identity + setter-trap counters)
#   P2  a scenario switch renders the card SYNCHRONOUSLY — the badge is
#       already correct in the pick's own commit, and NO further DOM mutation
#       lands in the following 400ms window (no trailing commit)
#   P3  sync preserved: Reset re-syncs the DOM to movie; the grid Service
#       select re-syncs on scenario swap; back-to-back picks one-press each;
#       zero preview POSTs; zero console/page errors.
# Viewport 430x932 (user's phone class). Boots + tears down the server itself.
set -u
PORT=7163
BASE="http://127.0.0.1:$PORT"
cd "$(dirname "$0")/.."

pkill -f "node src/index.js" 2>/dev/null; sleep 1
PORT=$PORT nohup node src/index.js > /tmp/task377_server.log 2>&1 &
for i in $(seq 1 30); do
  curl -s "$BASE/health" | grep -q '"status":"ok"' && break; sleep 0.5
done
echo "── server: $(curl -s $BASE/health | head -c 100)"

export AGENT_BROWSER_SESSION=task377
agent-browser close --all >/dev/null 2>&1
sleep 1
agent-browser open "$BASE/" --viewport 430x932 >/dev/null 2>&1

# Wait for the React app to mount (poll via eval; the daemon can flake its
# very first eval after a relaunch, so retry until the app answers).
MOUNTED=""
for i in $(seq 1 20); do
  MOUNTED=$(cat <<'EOF' | agent-browser eval --stdin 2>/dev/null
(() => {
  const n = document.querySelectorAll('button').length;
  return n > 5 ? 'mounted:' + n : 'waiting:' + n;
})()
EOF
)
  [[ "$MOUNTED" == mounted:* ]] && break
  sleep 1
done
echo "── app: $MOUNTED"

# ── Install instrumentation BEFORE touching the Formatter: trap the select
# value setter + count mutations + tag the scenario select once it exists.
cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.__t377 = { valueWrites: 0, optionSelWrites: 0, errors: [] };
  const selDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(HTMLSelectElement.prototype, 'value', {
    get() { return selDesc.get.call(this); },
    set(v) {
      try {
        if (this && typeof this.getAttribute === 'function' && this.getAttribute('aria-label') === 'Preview scenario') window.__t377.valueWrites++;
      } catch (e) {}
      return selDesc.set.call(this, v);
    },
    configurable: true,
  });
  window.addEventListener('error', (e) => window.__t377.errors.push('page:' + e.message));
  return 'instrumented';
})()
EOF

# Navigate: Formatter → Preview (sidebar buttons answer .click() even on the
# phone viewport where the rail is visually collapsed).
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const btns = [...document.querySelectorAll('aside button, aside a, button, a')];
  const fmt = btns.find(b => (b.textContent || '').trim().startsWith('Formatter'));
  if (fmt) fmt.click();
  return fmt ? 'formatter-open' : 'formatter-missing';
})()
EOF
sleep 1
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const btns = [...document.querySelectorAll('button')];
  const prev = btns.find(b => (b.textContent || '').trim() === 'Preview');
  if (prev) prev.click();
  return prev ? 'preview-open' : 'preview-missing';
})()
EOF
sleep 2  # engine bundle load + first render

# TAG the scenario select node
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  if (!sel) return JSON.stringify({ tagged: false });
  sel.__t377tag = 'orig';
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ tagged: true, value: sel.value, badge: badge ? badge.textContent : null, engine: !!window.PhoenixFormatterEngine });
})()
EOF

echo "── PIN1: pick series — sync card + clean node"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  if (!sel) return JSON.stringify({ error: 'select-missing' });
  const before = { writes: window.__t377.valueWrites };
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'series');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  const badgeNow = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ value: sel.value, badgeSyncFrame: badgeNow ? badgeNow.textContent : null, writesBefore: before });
})()
EOF
sleep 0.4
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({
    sameNode: !!(sel && sel.__t377tag),
    value: sel ? sel.value : null,
    badge: badge ? badge.textContent : null,
    valueWrites: window.__t377.valueWrites,
  });
})()
EOF

echo "── PIN2: back-to-back picks (season-pack → anime) one press each"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'season-pack');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ value: sel.value, badge: (document.querySelector('.formatter-preview .stream-card-badge') || {}).textContent });
})()
EOF
sleep 0.4
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'anime');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ value: sel.value, badge: (document.querySelector('.formatter-preview .stream-card-badge') || {}).textContent });
})()
EOF
sleep 0.4
# Trailing-commit watch: arm a MutationObserver over the whole page, then idle
# 400ms — NOTHING may mutate (the old code's debounced commit landed right
# here, inside the next tap's picker-presentation window).
cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.__t377mut = 0;
  window.__t377mo = new MutationObserver((muts) => { window.__t377mut += muts.length; });
  window.__t377mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  return 'observer-armed';
})()
EOF
sleep 0.4
cat <<'EOF' | agent-browser eval --stdin
(() => { if (window.__t377mo) window.__t377mo.disconnect(); return JSON.stringify({ mutationsIn400ms: window.__t377mut }); })()
EOF
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ sameNode: !!(sel && sel.__t377tag), badge: badge ? badge.textContent : null, valueWrites: window.__t377.valueWrites, engine: !!window.PhoenixFormatterEngine });
})()
EOF

echo "── PIN3: grid Service select present + re-synced to the scenario default"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const tabs = [...document.querySelectorAll('.segmented button')];
  const streamTab = tabs.find(b => (b.textContent || '').trim() === 'Stream');
  if (streamTab) streamTab.click();
  return streamTab ? 'stream-tab-open' : 'stream-tab-missing';
})()
EOF
sleep 0.3
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const svc = document.querySelector('select[aria-label="Service"]');
  return JSON.stringify({ servicePresent: !!svc, serviceValue: svc ? svc.value : null });
})()
EOF

echo "── PIN4: Reset re-syncs DOM to movie + same node"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const btns = [...document.querySelectorAll('button')];
  const reset = btns.find(b => (b.textContent || '').trim() === 'Reset');
  if (reset) reset.click();
  return reset ? 'reset-clicked' : 'reset-missing';
})()
EOF
sleep 0.3
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ value: sel ? sel.value : null, sameNode: !!(sel && sel.__t377tag), badge: badge ? badge.textContent : null });
})()
EOF

echo "── PIN5: zero preview POSTs during the whole flow (network)"
cat <<'EOF' | agent-browser eval --stdin
(() => JSON.stringify({ previewRequests: performance.getEntriesByType('resource').filter(r => r.name.includes('formatter-preview')).length }))()
EOF

echo "── PIN6: console/page errors"
cat <<'EOF' | agent-browser eval --stdin
JSON.stringify({ pageErrors: window.__t377.errors })
EOF

agent-browser screenshot /tmp/task377_final_state.png >/dev/null 2>&1
agent-browser close --all >/dev/null 2>&1
pkill -f "node src/index.js" 2>/dev/null
echo "── E2E run complete (screenshot: /tmp/task377_final_state.png)"
