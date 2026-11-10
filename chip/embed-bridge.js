/* Stream Badge embed bridge — Task 513 (owner: exact fit like our other sections, no black
   blank box; use our own configuration UI theme settings and our UI/UX).
   The dashboard frames this page in .badges-embed-box (persistent, same-origin). Three jobs:

   1. THEME — before first paint, read the dashboard's live computed custom properties (they
      already fold in the theme state AND the Themes-tab look engine via [data-look]) and pin
      them on :root. chip/style.css consumes only variables, so the editor wears our UI with
      no dark flash. The dashboard re-writes the same properties on every theme/look flip.
   2. HEIGHT — the Task-297 Status content-sizing law: measure <body>'s own bottom edge and
      post it to the parent on every real change; the parent grows the box to exactly that
      height and the OUTER page scrolls. A viewport-constant box can never equal the real
      content height on every device — that guess is exactly what showed the black blank box.
      ⚠ The measurement MUST be body's border-box bottom — NOT documentElement.scrollHeight:
      the html element never shrinks below the iframe viewport (= the box height the parent
      SET), so a scrollHeight report ratchets (the Task-297 note on status.html). Chip's body
      has no min-height, so it is viewport-independent: it shrinks as well as grows, and the
      parent's +6 slack stays a harmless few px of same-colour background.
   3. ANCHORS — with no internal scroll left in the embed, the on-page sub-nav (Start / Style
      / Badges / Export …) and the ✎ "open the editor" jump are forwarded to the parent as
      {type:"phoenix-badge-anchor"} so the OUTER page scrolls to the right spot. Standalone
      visits (window.parent === window) keep the native behaviour. */
(() => {
  'use strict';
  const EMBED = window.parent !== window;
  const parentTok = (n) => {
    try { return getComputedStyle(window.parent.document.documentElement).getPropertyValue(n).trim(); } catch (e) { return ''; }
  };

  if (EMBED) {
    /* 1 — theme before paint: this script sits in <head> before style.css, so the tokens are
       already pinned when the stylesheet applies (inline style beats the :root defaults). */
    const sub = parentTok('--subtle'), bg = parentTok('--bg');
    if (bg) {
      const map = {
        '--bg': bg, '--panel': parentTok('--surface'), '--panel2': parentTok('--surface-2'),
        '--line': parentTok('--line'), '--line2': parentTok('--line-strong'),
        '--text': parentTok('--text'), '--mut': sub,
        '--white': parentTok('--accent'), '--ink': '#111827',
        '--dim-a': sub, '--dim-b': sub, '--dim-c': '#111827', '--dim-d': sub, '--dim-e': sub, '--dim-f': parentTok('--muted'),
      };
      for (const [k, v] of Object.entries(map)) if (v) document.documentElement.style.setProperty(k, v);
      try {
        const bf = getComputedStyle(window.parent.document.body).fontFamily;
        if (bf) document.documentElement.style.setProperty('--sans', bf);
      } catch (e) { /* parent unreachable — chip defaults stay */ }
    }
    /* 4 — VISIBLE BAND (Task 514): position:fixed inside a content-sized embed is pinned to
       the WHOLE iframe document (several thousand px), so fixed toasts/dialogs land off-screen
       — exactly why the Task-513 confirm toast never showed. chipBand() returns the band of
       this document the parent can currently see, in THIS document's coordinates:
       band.top = -frameRect.top (the iframe-doc Y that sits at the parent viewport's top),
       band.height = the parent viewport height. app.js uses it for the delete dialog and the
       toast. Same-origin only; null when the parent is unreachable. */
    try {
      window.chipBand = () => {
        try {
          const fe = window.frameElement;
          if (!fe || window.parent === window) return null;
          return { top: -fe.getBoundingClientRect().top, height: window.parent.innerHeight };
        } catch (e) { return null; }
      };
    } catch (e) { /* never blocks the bridge */ }
    /* 3 — forward in-page anchor jumps to the parent (top is made document-absolute by adding
       this window's own scrollY, which is non-zero only while the first-paint fallback is up). */
    document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href^="#"]');
      if (!a) return;
      const t = document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)));
      if (!t) return;
      e.preventDefault();
      try { window.parent.postMessage({ type: 'phoenix-badge-anchor', id: t.id, top: t.getBoundingClientRect().top + window.scrollY }, '*'); } catch (err) {}
    }, true);
  }

  /* 2 — content height to the parent, on real changes only (the change-guard kills any
     feedback loop; the rAF throttle coalesces multi-frame layout settles). */
  let posted = -1, raf = 0;
  const post = () => {
    if (!EMBED) return;
    const b = document.body;
    if (!b) return;
    const h = Math.max(0, Math.ceil(b.getBoundingClientRect().bottom + window.scrollY));
    if (h === posted) return;
    posted = h;
    try { window.parent.postMessage({ type: 'phoenix-badge-height', height: h }, '*'); } catch (e) { /* parent navigated away */ }
  };
  const queue = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; post(); }); };
  const boot = () => {
    post();
    if (typeof ResizeObserver === 'function' && document.body) new ResizeObserver(queue).observe(document.body);
    window.addEventListener('resize', queue);
    window.addEventListener('load', queue);
    setTimeout(post, 400); setTimeout(post, 1500); /* late font swaps / image decodes */
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
