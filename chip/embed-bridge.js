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
    /* Task 541 bug hunt: --ink (the text painted ON accent surfaces — hovered buttons, active
       tabs, the toast) was pinned #111827 for EVERY theme. A dashboard theme with a DARK
       accent rendered accent-on-accent text (~1.2:1, unreadable). Parse the accent's
       luminance when it is a hex/rgb() colour and flip --ink to the light text for dark
       accents; unparseable formats keep the old bytes exactly. */
    const accentTok = parentTok('--accent');
    const accentLum = (() => {
      try {
        const c = String(accentTok || '').trim().toLowerCase();
        let r, g, b;
        const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
        if (hex) {
          let h = hex[1];
          if (h.length === 3) h = h.split('').map((x) => x + x).join('');
          const n = parseInt(h, 16); r = ((n >> 16) & 255) / 255; g = ((n >> 8) & 255) / 255; b = (n & 255) / 255;
        } else {
          const rm = c.match(/^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/);
          if (!rm) return null;
          r = rm[1] / 255; g = rm[2] / 255; b = rm[3] / 255;
        }
        const lin = (u) => (u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4));
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      } catch (e) { return null; }
    })();
    const inkTok = accentLum != null && accentLum < 0.35 ? '#EBEBEE' : '#111827';
    /* Task 567: the look engine's OWN on-accent ink (--lk-on, computed with the same
       luminance law the dashboard publishes) is authoritative under a look — prefer it,
       fall back to the Task-541 computation for plain themes (which have no --lk-on). */
    const onTok = parentTok('--lk-on');
    if (bg) {
      const map = {
        '--bg': bg, '--panel': parentTok('--surface'), '--panel2': parentTok('--surface-2'),
        '--line': parentTok('--line'), '--line2': parentTok('--line-strong'),
        '--text': parentTok('--text'), '--mut': sub,
        '--white': accentTok, '--ink': onTok || inkTok,
        '--dim-a': sub, '--dim-b': sub, '--dim-c': '#111827', '--dim-d': sub, '--dim-e': sub, '--dim-f': parentTok('--muted'),
        /* Task 516: the REST of the Themes engine — corner roundness (--lk-radius → the
           OUTER-box radius law in style.css), text size (--lk-fs), spacing (--lk-pad /
           --lk-gap), animation speed, and the theme canvas (--lk-bgc / --lk-bgimg). The
           style.css defaults reproduce the old bytes, so a missed forward changes nothing. */
        '--boxR': parentTok('--lk-radius'), '--chipFs': parentTok('--lk-fs'),
        '--chipPadV': parentTok('--lk-pad'), '--chipGap': parentTok('--lk-gap'),
        '--chipSpd': parentTok('--lk-anim-spd'),
        '--chipBgC': parentTok('--lk-bgc'), '--chipBgI': parentTok('--lk-bgimg'),
        /* Task 520: the Themes HEAD font rides too — the dashboard's h2-class
           headings wear --lk-font-head while the chip's h2 labels inherited
           the body font, so a Sora/Manrope/Fredoka pick looked different
           inside the editor than everywhere else. Same-to-same parity. */
        '--chipHead': parentTok('--lk-font-head'),
        /* Task 567 (owner: "all themes/looks/styles/background/colors … and every settings
           from themes sections setting"): the LAST missing look tokens ride too — the
           readability veil (--lk-bgscrim → the canvas stack law), the aurora slider
           (--lk-aur) and its accent-2 orb, the look-corrected accent-as-text ink
           (--accent-ink → the themed Valid-chip law) and the theme danger (--danger → the
           themed Invalid-chip law + the regex checks list). Defaults reproduce the old
           bytes, so a missed forward changes nothing. */
        '--chipBgScrim': parentTok('--lk-bgscrim'),
        '--chipAur': parentTok('--lk-aur'), '--chipA2': parentTok('--lk-accent-2'),
        '--accentInk': parentTok('--accent-ink'), '--bad': parentTok('--danger'),
      };
      for (const [k, v] of Object.entries(map)) if (v) document.documentElement.style.setProperty(k, v);
      try {
        const pd = window.parent.document.documentElement;
        /* Task 516: the surface style / motion / glow ride the same data-attributes the
           dashboard's own look CSS keys on.
           Task 567: the aurora + readability-scrim attributes and the theme TONE ride too —
           the scrim's light-tone halo law keys on [data-theme="light"] and the aurora layer
           displays on [data-look-aur="on"], exactly like the dashboard's own CSS. */
        if (pd.dataset.look) document.documentElement.dataset.look = 'on';
        if (pd.dataset.lookSurf) document.documentElement.dataset.lookSurf = pd.dataset.lookSurf;
        if (pd.dataset.lookAnim) document.documentElement.dataset.lookAnim = pd.dataset.lookAnim;
        if (pd.dataset.lookGlow) document.documentElement.dataset.lookGlow = pd.dataset.lookGlow;
        if (pd.dataset.lookAur) document.documentElement.dataset.lookAur = pd.dataset.lookAur;
        if (pd.dataset.lookScrim) document.documentElement.dataset.lookScrim = pd.dataset.lookScrim;
        if (pd.dataset.theme) document.documentElement.dataset.theme = pd.dataset.theme;
        const bf = getComputedStyle(window.parent.document.body).fontFamily;
        if (bf) document.documentElement.style.setProperty('--sans', bf);
      } catch (e) { /* parent unreachable — chip defaults stay */ }
    }
    /* Task 520 — the ONE-SHOT motion latch (owner: the badge↔regex switch and every
       tab/options move felt "too slow"): the Themes entry animation replayed on EVERY
       tab re-entry (each .sec unhides per switch). The first run of each section latches
       .anim-done (style.css kills further replays); when the parent flips the motion
       STYLE the latch clears so the new move still plays once. Delegated + observed, so
       BOTH chip pages (badges + regex) get it from this shared script. */
    document.addEventListener('animationend', (ev) => {
      const sec = ev.target && ev.target.closest && ev.target.closest('.main .sec');
      if (sec) sec.classList.add('anim-done');
    }, true);
    try {
      new MutationObserver(() => {
        document.querySelectorAll('.main .sec.anim-done').forEach((n) => n.classList.remove('anim-done'));
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-look-anim'] });
    } catch (e) { /* observer optional */ }
    /* Task 516 — ZOOM AWARENESS: the Themes text-size law scales this document with
       body{zoom:var(--chipFs)}. Every px value this bridge exchanges with the parent
       (the content height, the anchor offsets, the visible band) is measured in THIS
       document's (zoomed) CSS px while the parent lives in unzoomed px — so the raw
       numbers are converted with chipZoom() at every crossing. At the default 100%
       zoom this is exactly 1 and every value is byte-identical to the old behaviour. */
    try {
      window.chipZoom = () => {
        try { const z = parseFloat(getComputedStyle(document.body).zoom); return Number.isFinite(z) && z > 0 ? z : 1; }
        catch (e) { return 1; }
      };
    } catch (e) { /* never blocks the bridge */ }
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
          /* Task 516: the parent-px band is converted into THIS document's (zoomed) px. */
          const z = (typeof window.chipZoom === 'function') ? window.chipZoom() : 1;
          return { top: -fe.getBoundingClientRect().top / z, height: window.parent.innerHeight / z };
        } catch (e) { return null; }
      };
    } catch (e) { /* never blocks the bridge */ }
    /* 3 — forward in-page anchor jumps to the parent (top is made document-absolute by adding
       this window's own scrollY, which is non-zero only while the first-paint fallback is up;
       Task 516: converted out of this document's zoomed px into parent px). */
    document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href^="#"]');
      if (!a) return;
      /* Task 541 bug hunt: a malformed anchor fragment (#%E0%A4%A) threw an uncaught URIError
         inside this capture listener — harden the decode. */
      let frag = '';
      try { frag = decodeURIComponent(a.getAttribute('href').slice(1)); } catch (err) { return; }
      const t = document.getElementById(frag);
      if (!t) return;
      e.preventDefault();
      try {
        const z = (typeof window.chipZoom === 'function') ? window.chipZoom() : 1;
        window.parent.postMessage({ type: 'phoenix-badge-anchor', id: t.id, top: (t.getBoundingClientRect().top + window.scrollY) * z }, '*');
      } catch (err) {}
    }, true);

    /* Task 521 — INSTANT BADGE↔REGEX TOOL SWITCH (owner: "still when choosing from badge to
       regex its not working … its too slow and freezing, buffering"). Task 520's
       Speculation-Rules header cannot help INSIDE the embed: prerendering is a top-level
       navigation feature, so the iframe tool switch stayed a COLD document load each way
       (full HTML + fonts + engine boot, a frozen band while the parent re-fit the box, and the
       parent's scroll landing mid-document — "can't go back to badge section"). In the EMBED
       the header's Badges/Regex links no longer navigate at all: the tap is forwarded to the
       parent ({type:"phoenix-badge-tool"}), which keeps BOTH tool pages mounted as persistent
       iframes and only flips their visibility — zero reload, zero boot, instant. Standalone
       visits keep the real navigation byte-for-byte (this whole block is EMBED-only). */
    document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest && e.target.closest('.tools a');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      const tool = /regex\.html(?:$|[?#])/.test(href) ? 'regex' : 'badges';
      const here = /\/regex(?:\.html)?(?:$|[?#])/.test(location.pathname) ? 'regex' : 'badges';
      if (tool === here) { e.preventDefault(); return; } // Task 537: the CURRENT tool's link is a true no-op — the old early-return skipped the intercept, so tapping "Badges" while on Badges still navigated the iframe (the full reboot Task 521 killed)
      e.preventDefault();
      try { window.parent.postMessage({ type: 'phoenix-badge-tool', tool }, '*'); }
      catch (err) { /* parent gone — let the plain navigation happen */ location.href = href; }
    }, true);
  }

  /* 2 — content height to the parent, on real changes only (the change-guard kills any
     feedback loop; the rAF throttle coalesces multi-frame layout settles). */
  let posted = -1, raf = 0;
  const post = () => {
    if (!EMBED) return;
    const b = document.body;
    if (!b) return;
    /* Task 516: the measured height is converted out of this document's (zoomed) px into
       parent px — at zoom 1 the factor is exactly 1 (old bytes). */
    const z = (typeof window.chipZoom === 'function') ? window.chipZoom() : 1;
    const h = Math.max(0, Math.ceil((b.getBoundingClientRect().bottom + window.scrollY) * z));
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
    /* Task 567: the aurora layer — the same 3-orb element the dashboard renders
       (configure.js h("div",{className:"look-aur"},h("i"),h("i"),h("i"))), appended once at
       boot. The style.css law display-gates it on html[data-look][data-look-aur="on"] and
       sizes its opacity from the forwarded --chipAur, so an aurora-off theme carries zero
       painted orbs (the Task-472 law) and a standalone visit never shows it at all. */
    try {
      if (!document.querySelector('.look-aur') && document.body) {
        const aur = document.createElement('div');
        aur.className = 'look-aur'; aur.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 3; i++) aur.appendChild(document.createElement('i'));
        document.body.appendChild(aur);
      }
    } catch (e) { /* layer optional — the theme canvas still applies */ }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
