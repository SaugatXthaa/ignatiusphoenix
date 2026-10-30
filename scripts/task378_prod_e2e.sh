#!/bin/bash
# Task 378 PROD E2E — blue-box scenario select round 3, against production.
# Real-account path: create fresh account → Formatter → Preview → the
# Task-378 pins (blur on coarse pick, one-press switching, reset re-sync,
# engine loaded, zero errors). Viewport 430x932 (user's phone class).
set -u
BASE="https://ignatiusphoenix-7u20.onrender.com"
export AGENT_BROWSER_SESSION=task378prod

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

cat <<'EOF' | agent-browser eval --stdin
(() => {
  window.__t378 = { errors: [] };
  window.addEventListener('error', (e) => window.__t378.errors.push('page:' + e.message));
  const native = window.matchMedia.bind(window);
  window.__t378nativeMM = native;
  window.matchMedia = (q) => (String(q).includes('pointer: coarse') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent() { return false; } } : native(q));
  return 'instrumented-coarse';
})()
EOF

# ── Real account creation through the actual dialog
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
  setter.call(pass, 't378-prod-' + Math.random().toString(36).slice(2, 10));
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
  return 'submit-missing:' + btns.map(b => (b.textContent || '').trim().slice(0, 14)).join('|');
})()
EOF
sleep 3
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const t = document.body.textContent || '';
  const uuid = (location.pathname.match(/[0-9a-f-]{36}/i) || [])[0] || (t.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i) || [])[0];
  return JSON.stringify({ uuid: uuid ? uuid.slice(0, 8) + '…' : null, mounted: document.querySelectorAll('button').length > 5 });
})()
EOF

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

echo "── PROD PIN1: engine loaded + blur wiring live"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  if (!sel) return JSON.stringify({ error: 'select-missing' });
  sel.__t378tag = 'orig';
  sel.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'series');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ engine: !!window.PhoenixFormatterEngine, focusedAtPick: document.activeElement === sel, badgeSyncFrame: badge ? badge.textContent : null });
})()
EOF
sleep 0.3
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const badge = document.querySelector('.formatter-preview .stream-card-badge');
  return JSON.stringify({ P1_blurred: document.activeElement !== sel, sameNode: !!(sel && sel.__t378tag), value: sel ? sel.value : null, badge: badge ? badge.textContent : null });
})()
EOF

echo "── PROD PIN2: one-press back-to-back picks"
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'season-pack');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ value: sel.value, badge: (document.querySelector('.formatter-preview .stream-card-badge') || {}).textContent });
})()
EOF
sleep 0.3
cat <<'EOF' | agent-browser eval --stdin
(() => {
  const sel = document.querySelector('select[aria-label="Preview scenario"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'anime');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ value: sel.value, badge: (document.querySelector('.formatter-preview .stream-card-badge') || {}).textContent, blurred: document.activeElement !== sel });
})()
EOF
sleep 0.3

echo "── PROD PIN3: reset re-sync + zero errors + zero preview POSTs"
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
  return JSON.stringify({
    P3_value: sel ? sel.value : null,
    sameNode: !!(sel && sel.__t378tag),
    badge: badge ? badge.textContent : null,
    previewPOSTs: performance.getEntriesByType('resource').filter(r => r.name.includes('formatter-preview')).length,
    engineLoaded: !!window.PhoenixFormatterEngine,
    errors: window.__t378.errors,
  });
})()
EOF

agent-browser screenshot /tmp/task378_prod_final.png >/dev/null 2>&1
agent-browser close --all >/dev/null 2>&1
echo "── PROD E2E complete (screenshot: /tmp/task378_prod_final.png)"
