#!/bin/bash
# Task 379 E2E — coarse-pointer scenario picker OVERLAY (round 4).
# The eaten-tap bug survived rounds 376/377/378 because the native picker's
# dismissal state eats the next tap and no API can re-present it. Round 379
# stops using the native picker on coarse pointers: taps on picker-class
# selects open OUR overlay panel; picks commit select.value + change.
# Pins: marker attribute on top + grid selects; pointerdown intercept
# (preventDefault proven via dispatchEvent false); panel opens with fresh
# rows; row pick commits synchronously (badge same-frame, select never
# focused, exactly ONE change per pick); back-to-back open→pick→open cycles
# (the user's failing flow); outside/scroll close; fine-pointer native path
# untouched; programmatic value-setter flow untouched; 0 preview POSTs,
# 0 page errors. BASE parametrized: local battery and prod verify share it.
set -u
BASE="${BASE:-https://ignatiusphoenix-7u20.onrender.com}"
export AGENT_BROWSER_SESSION=task379

echo "── Task 379 E2E against $BASE"
agent-browser close --all >/dev/null 2>&1
sleep 1
agent-browser open "$BASE/" --viewport 430x932 >/dev/null 2>&1

MOUNTED=""
for i in $(seq 1 30); do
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

# ── instrument: error collector + change-counter hook readiness + coarse stub
cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.__t379 = { errors: [], changes: 0 };
  window.addEventListener('error', (e) => window.__t379.errors.push('page:' + e.message));
  const native = window.matchMedia.bind(window);
  window.__t379nativeMM = native;
  window.matchMedia = (q) => (String(q).includes('pointer: coarse') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent() { return false; } } : native(q));
  return 'instrumented-coarse';
})()
EOF

# ── real account creation through the actual dialog
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const btns = [...document.querySelectorAll('button, a')];
  const newAcc = btns.find(b => /new account|create/i.test((b.textContent || '').trim()));
  if (newAcc) { newAcc.click(); return 'create-opened'; }
  return 'create-missing:' + btns.slice(0, 8).map(b => (b.textContent || '').trim().slice(0, 18)).join('|');
})()
EOF
sleep 1.5
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const inputs = [...document.querySelectorAll('input')];
  const vis = inputs.filter(i => i.offsetParent !== null);
  const pass = vis.find(i => (i.type || 'text') === 'password');
  if (!pass) return 'no-password-input:' + vis.map(i => i.type).join(',');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(pass, 't379-' + Math.random().toString(36).slice(2, 10));
  pass.dispatchEvent(new Event('input', { bubbles: true }));
  return 'password-filled';
})()
EOF
sleep 0.5
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const btns = [...document.querySelectorAll('button')].filter(b => b.offsetParent !== null);
  const go = btns.find(b => /create|continue|save|go|start/i.test((b.textContent || '').trim()));
  if (go) { go.click(); return 'submitted:' + (go.textContent || '').trim(); }
  return 'submit-missing';
})()
EOF
sleep 3

# ── Formatter → Preview
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const btns = [...document.querySelectorAll('aside button, aside a, button, a')];
  const fmt = btns.find(b => (b.textContent || '').trim().startsWith('Formatter'));
  if (fmt) fmt.click();
  return fmt ? 'formatter-open' : 'formatter-missing';
})()
EOF
sleep 1.5
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const btns = [...document.querySelectorAll('button')];
  const prev = btns.find(b => (b.textContent || '').trim() === 'Preview');
  if (prev) prev.click();
  return prev ? 'preview-open' : 'preview-missing';
})()
EOF
sleep 2

echo "── PIN1: marker attribute on picker-class selects"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const top = document.querySelector('select[aria-label="Preview scenario"]');
  if (!top) return JSON.stringify({ error: 'top-select-missing' });
  top.__t379tag = 'orig';
  top.addEventListener('change', () => { window.__t379.changes += 1; });
  const all = [...document.querySelectorAll('select[data-phoenix-picker="1"]')];
  return JSON.stringify({
    topMarked: top.getAttribute('data-phoenix-picker') === '1',
    markedCount: all.length,
    engine: !!window.PhoenixFormatterEngine,
  });
})()
EOF

echo "── PIN2: tap (pointerdown) OPENS the overlay panel, first press"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const r = sel.getBoundingClientRect();
  const ev = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 });
  const notPrevented = sel.dispatchEvent(ev); // false = overlay intercept+preventDefault live
  const panel = document.querySelector('.phoenix-picker-panel');
  return JSON.stringify({
    interceptLive: notPrevented === false,
    panelOpen: !!panel && panel.style.display === 'block' && panel.children.length > 0,
    rows: panel ? panel.children.length : 0,
    options: sel.options.length,
    selectedMarked: panel ? (panel.querySelector('[aria-selected="true"]') || {}).textContent : null,
    neverFocused: document.activeElement !== sel,
  });
})()
EOF
agent-browser screenshot /tmp/task379_panel_open.png >/dev/null 2>&1

echo "── PIN3: row pick commits synchronously (value + badge + 1 change)"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const panel = document.querySelector('.phoenix-picker-panel');
  const row = [...panel.children].find(c => (c.textContent || '').trim().startsWith('Anime'));
  if (!row) return JSON.stringify({ error: 'anime-row-missing', rows: [...panel.children].map(c => c.textContent) });
  row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch' }));
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({
    value: sel.value,
    badgeSyncFrame: badge ? badge.textContent : null,
    panelClosed: panel.style.display === 'none',
    changesAfterPick: window.__t379.changes,
    neverFocused: document.activeElement !== sel,
    sameNode: !!(sel && sel.__t379tag),
  });
})()
EOF

echo "── PIN4: back-to-back open→pick cycles, no second press (the bug flow)"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const open = () => {
    const sel = document.querySelector('select[aria-label="Preview scenario"]');
    const r = sel.getBoundingClientRect();
    sel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: r.x + 5, clientY: r.y + 5 }));
    const panel = document.querySelector('.phoenix-picker-panel');
    return panel && panel.style.display === 'block' ? panel : null;
  };
  const pick = (txt) => {
    const panel = open();
    if (!panel) return 'OPEN-FAILED';
    const row = [...panel.children].find(c => (c.textContent || '').trim().startsWith(txt));
    if (!row) return 'ROW-MISSING:' + txt;
    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch' }));
    return 'picked';
  };
  const results = [];
  results.push(pick('Season pack'));
  results.push(pick('Movie'));
  results.push(pick('Series'));
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({
    cycles: results,
    finalValue: sel.value,
    finalBadge: badge ? badge.textContent : null,
    totalChanges: window.__t379.changes,
    panelClosedAfter: document.querySelector('.phoenix-picker-panel').style.display === 'none',
  });
})()
EOF

echo "── PIN4b: GRID field select (Stream tab) — marker + tap-open + pick"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const tabs = [...document.querySelectorAll('button[role="tab"]')];
  const streamTab = tabs.find(b => (b.textContent || '').trim() === 'Stream');
  if (streamTab) streamTab.click();
  return streamTab ? 'stream-tab-open' : 'stream-tab-missing';
})()
EOF
sleep 0.6
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const grid = document.querySelector('select[aria-label="Stream type"]');
  if (!grid) return JSON.stringify({ error: 'grid-select-missing', markedCount: document.querySelectorAll('select[data-phoenix-picker="1"]').length });
  const r = grid.getBoundingClientRect();
  const notPrevented = grid.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: r.x + 5, clientY: r.y + 5 }));
  const panel = document.querySelector('.phoenix-picker-panel');
  const before = grid.value;
  const row = panel && panel.children[1];
  if (row) row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch' }));
  return JSON.stringify({
    gridMarked: grid.getAttribute('data-phoenix-picker') === '1',
    markedCount: document.querySelectorAll('select[data-phoenix-picker="1"]').length,
    interceptLive: notPrevented === false,
    panelOpened: !!panel && panel.style.display === 'block',
    rows: panel ? panel.children.length : 0,
    pickedSecondRow: row ? 'yes' : 'no',
    valueBefore: before,
    valueAfter: grid.value,
    panelClosed: panel ? panel.style.display === 'none' : null,
    neverFocused: document.activeElement !== grid,
  });
})()
EOF

echo "── PIN5: outside tap closes; PIN6: scroll closes"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const r = sel.getBoundingClientRect();
  sel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: r.x + 5, clientY: r.y + 5 }));
  const panel = document.querySelector('.phoenix-picker-panel');
  const openBefore = panel.style.display === 'block';
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: 10, clientY: 400 }));
  const closedByOutside = panel.style.display === 'none';
  sel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: r.x + 5, clientY: r.y + 5 }));
  const reopened = panel.style.display === 'block';
  document.dispatchEvent(new Event('scroll'));
  const closedByScroll = panel.style.display === 'none';
  return JSON.stringify({ openBefore, closedByOutside, reopened, closedByScroll });
})()
EOF

echo "── PIN7: fine pointer (gate off) keeps the NATIVE select path"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.matchMedia = window.__t379nativeMM; // restore — desktop reality
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const panel = document.querySelector('.phoenix-picker-panel');
  const r = sel.getBoundingClientRect();
  const notPrevented = sel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', clientX: r.x + 5, clientY: r.y + 5 }));
  return JSON.stringify({
    nativeNotIntercepted: notPrevented === true,
    panelStillClosed: panel.style.display === 'none',
    focusableOnFinePointer: (sel.focus(), document.activeElement === sel, sel.blur(), document.activeElement !== sel),
  });
})()
EOF

echo "── PIN8: programmatic native flow still green + hygiene"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'season-pack');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({
    programmaticValue: sel.value,
    badge: badge ? badge.textContent : null,
    changesTotal: window.__t379.changes,
    previewPOSTs: performance.getEntriesByType('resource').filter(r => r.name.includes('formatter-preview')).length,
    errors: window.__t379.errors,
  });
})()
EOF

agent-browser screenshot /tmp/task379_final.png >/dev/null 2>&1
agent-browser close --all >/dev/null 2>&1
echo "── Task 379 E2E complete (screenshots: /tmp/task379_panel_open.png, /tmp/task379_final.png)"
