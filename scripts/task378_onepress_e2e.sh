#!/bin/bash
# Task 378 E2E — iOS blue-box scenario select, round 3 (img_5296).
# Round 3 root cause: iOS keeps a just-picked <select> as FIRST RESPONDER
# after the native picker dismisses — the lingering focus state paints the
# system focus ring (the "blue box") and eats the next tap. Tasks 376/377
# removed every React DOM write and the trailing commit but never released
# focus. This suite proves the three Task-378 guarantees ON TOP of the
# Task-377 pins:
#   B1  blur-after-pick: on a COARSE pointer a committed pick resigns first
#       responder within a tick (activeElement moves off the select); on a
#       FINE pointer (desktop keyboard flow) focus is preserved.
#   B2  sync + silence regression (Task 377 still holds): badge correct in
#       the pick's own frame, ZERO mutations in a 400ms window AFTER the
#       settle, same node, zero React value writes.
#   B3  engine-absent immediate fire: with the engine global nulled, a pick
#       starts the preview POST within ~100ms of the change (was a 400ms
#       debounce) and exactly ONE scenario POST lands per pick.
#   B4  grid FIELD selects get the same treatment: pick releases focus on
#       coarse pointers and produces NO trailing commits after the settle.
#   B5  sync preserved: Reset re-syncs the DOM to movie; zero page errors.
# Viewport 430x932 (user's phone class). Boots + tears down the server itself.
set -u
PORT=7163
BASE="http://127.0.0.1:$PORT"
cd "$(dirname "$0")/.."

pkill -f "node src/index.js" 2>/dev/null; sleep 1
PORT=$PORT nohup node src/index.js > /tmp/task378_server.log 2>&1 &
for i in $(seq 1 30); do
  curl -s "$BASE/health" | grep -q '"status":"ok"' && break; sleep 0.5
done
echo "── server: $(curl -s $BASE/health | head -c 100)"

export AGENT_BROWSER_SESSION=task378
agent-browser close --all >/dev/null 2>&1
sleep 1
agent-browser open "$BASE/" --viewport 430x932 >/dev/null 2>&1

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

# ── Instrumentation: value-setter traps for the top select AND the Stream
# type field select, error trap. (Traps count simulated picks too — the
# assertion is therefore "total writes == simulated picks", i.e. React added
# NONE of its own.)
cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.__t378 = { topWrites: 0, fieldWrites: 0, errors: [] };
  const selDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(HTMLSelectElement.prototype, 'value', {
    get() { return selDesc.get.call(this); },
    set(v) {
      try {
        if (this && typeof this.getAttribute === 'function') {
          const l = this.getAttribute('aria-label');
          if (l === 'Preview scenario') window.__t378.topWrites++;
          if (l === 'Stream type') window.__t378.fieldWrites++;
        }
      } catch (e) {}
      return selDesc.set.call(this, v);
    },
    configurable: true,
  });
  window.addEventListener('error', (e) => window.__t378.errors.push('page:' + e.message));
  // Save the native matchMedia BEFORE any stubbing so the fine-pointer pin
  // can restore it.
  window.__t378nativeMM = window.matchMedia.bind(window);
  return 'instrumented';
})()
EOF

# Navigate: Formatter → Preview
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

echo "── PIN B1a: COARSE pointer — committed pick resigns first responder"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const native = window.__t378nativeMM;
  window.matchMedia = (q) => (String(q).includes('pointer: coarse') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent() { return false; } } : native(q));
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  if (!sel) return JSON.stringify({ error: 'select-missing' });
  sel.__t378tag = 'orig';
  sel.focus(); // simulate the iOS post-dismissal first-responder state
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'series');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  const badgeNow = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ focusedAtPick: document.activeElement === sel, badgeSyncFrame: badgeNow ? badgeNow.textContent : null });
})()
EOF
sleep 0.3
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({
    B1a_blurred: document.activeElement !== sel,
    sameNode: !!(sel && sel.__t378tag),
    value: sel ? sel.value : null,
    badge: badge ? badge.textContent : null,
    topWrites: window.__t378.topWrites, // 1 = the simulated pick only
  });
})()
EOF

echo "── PIN B1b: FINE pointer — focus PRESERVED (desktop keyboard flow)"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.matchMedia = window.__t378nativeMM; // restore the real queries
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  sel.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'season-pack');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  const badgeNow = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ focusedAtPick: document.activeElement === sel, badgeSyncFrame: badgeNow ? badgeNow.textContent : null });
})()
EOF
sleep 0.3
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  return JSON.stringify({ B1b_stillFocused: document.activeElement === sel, value: sel ? sel.value : null, topWrites: window.__t378.topWrites });
})()
EOF

echo "── PIN B2: Task-377 regression — pick, settle, then 400ms of SILENCE"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  // back to coarse for the device-class pins
  const native = window.__t378nativeMM;
  window.matchMedia = (q) => (String(q).includes('pointer: coarse') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent() { return false; } } : native(q));
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  sel.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'anime');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return 'pick-dispatched';
})()
EOF
sleep 0.5  # settle window (incl. the deferred blur)
cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.__t378mut = 0;
  window.__t378mo = new MutationObserver((muts) => { window.__t378mut += muts.length; });
  window.__t378mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  return 'observer-armed-after-settle';
})()
EOF
sleep 0.4
cat <<'EOF' | agent-browser eval --stdin
(() => {
  if (window.__t378mo) window.__t378mo.disconnect();
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ B2_mutationsAfterSettle: window.__t378mut, badge: badge ? badge.textContent : null, sameNode: !!(sel && sel.__t378tag), blurred: document.activeElement !== sel, topWrites: window.__t378.topWrites });
})()
EOF

echo "── PIN B4: grid field select (Stream type) — same treatment"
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
  const type = document.querySelector('select[aria-label="Stream type"]');
  const svc = document.querySelector('select[aria-label="Service"]');
  if (!type) return JSON.stringify({ error: 'type-select-missing' });
  const opts = [...type.options].map(o => o.value).filter(Boolean);
  const target = opts.find(v => v !== type.value) || opts[0];
  type.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(type, target);
  type.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ picked: target, options: opts, serviceValue: svc ? svc.value : null });
})()
EOF
sleep 0.5  # settle
cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.__t378mut2 = 0;
  const mo = new MutationObserver((muts) => { window.__t378mut2 += muts.length; });
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  window.__t378mo2 = mo;
  return 'observer2-armed';
})()
EOF
sleep 0.4
cat <<'EOF' | agent-browser eval --stdin
(() => {
  if (window.__t378mo2) window.__t378mo2.disconnect();
  const type = document.querySelector('select[aria-label="Stream type"]');
  return JSON.stringify({ B4_mutationsAfterSettle: window.__t378mut2, typeValue: type ? type.value : null, blurred: document.activeElement !== type, fieldWrites: window.__t378.fieldWrites, topWrites: window.__t378.topWrites });
})()
EOF

echo "── PIN B3: engine-absent — immediate single POST"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  // The bundle declares `var PhoenixFormatterEngine` at top level → the
  // global property is NON-CONFIGURABLE (delete silently fails). Assigning
  // null works (var properties are writable) and renderPreviewLocal keys off
  // the falsy flag — the exact engine-absent state.
  window.__t378engine = window.PhoenixFormatterEngine;
  window.PhoenixFormatterEngine = null;
  const posts = performance.getEntriesByType('resource').filter(r => r.name.includes('formatter-preview'));
  window.__t378posts = posts.length;
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const t0 = performance.now();
  window.__t378t0 = t0;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'movie');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ engineNulled: window.PhoenixFormatterEngine === null, postsBefore: window.__t378posts });
})()
EOF
sleep 0.15
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const t0 = window.__t378t0;
  const posts = performance.getEntriesByType('resource').filter(r => r.name.includes('formatter-preview') && r.startTime >= t0 - 5);
  return JSON.stringify({ B3_postsStarted: posts.length, firstStartDeltaMs: posts.length ? Math.round(Math.min(...posts.map(p => p.startTime)) - t0) : null });
})()
EOF
sleep 1.5
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const posts = performance.getEntriesByType('resource').filter(r => r.name.includes('formatter-preview') && r.startTime >= window.__t378t0 - 5);
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ B3_totalPostsForPick: posts.length, badgeAfterResponse: badge ? badge.textContent : null });
})()
EOF
cat <<'EOF' | agent-browser eval --stdin
(() => { window.PhoenixFormatterEngine = window.__t378engine; return JSON.stringify({ engineRestored: !!window.PhoenixFormatterEngine }); })()
EOF

echo "── PIN B5: Reset re-syncs DOM to movie + same node + zero errors"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const btns = [...document.querySelectorAll('button')];
  const reset = btns.find(b => (b.textContent || '').trim() === 'Reset');
  if (reset) reset.click();
  return reset ? 'reset-clicked' : 'reset-missing';
})()
EOF
sleep 0.4
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ value: sel ? sel.value : null, sameNode: !!(sel && sel.__t378tag), badge: badge ? badge.textContent : null, errors: window.__t378.errors });
})()
EOF

agent-browser screenshot /tmp/task378_final_state.png >/dev/null 2>&1
agent-browser close --all >/dev/null 2>&1
pkill -f "node src/index.js" 2>/dev/null
echo "── E2E run complete (screenshot: /tmp/task378_final_state.png)"
