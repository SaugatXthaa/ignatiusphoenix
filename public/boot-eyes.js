// ── Task 587: boot loading screen — original "ember eyes" loader + welcome reveal ──
// Replaces the old logo+ring splash with the same experience architecture the
// owner requested (black canvas loader → eyes open from a squint → cursor
// tracking → glowing welcome-text reveal → app mounts behind it).
//
// ORIGINAL WORK NOTICE: this file is written from scratch for PhoeniX. The eye
// artwork below is an original "ember eye" design (glowing red iris, concentric
// iris rings, dark pupil, catchlight) — deliberately NOT any existing
// franchise artwork, and NOT the licensed CodeXr component's code (its preview
// is view-only, source sold). Visual/behavioral facts (typography sizes,
// letter-spacing, easing curve, sequence shape) were measured from the public
// live preview as design parameters and re-implemented here with original code.
//
// CONTRACT with the boot flow (all pre-existing laws preserved):
//   • The splash (#boot-splash) lives inside #root; React's first render wipes
//     #root. configure.js calls __bootEyes.handoff() BEFORE mounting: the
//     splash plays the welcome reveal, fades itself out and REMOVES ITSELF
//     from the DOM, then resolves — mount starts on a clean #root exactly as
//     before. configure.js caps the wait at 2.6s (this file force-resolves by
//     2.8s no matter what), so the app can NEVER hang on this animation.
//   • The 20s/45s watchdog (inline in configure.html) keeps its exact two-stage
//     behavior; this file independently watches #boot-err and stops the
//     animation loop the moment the failure box becomes visible.
//   • prefers-reduced-motion: static open eyes, no tracking/blink, simple
//     fades. rAF pauses while the tab is hidden. Zero idle cost after handoff
//     (the loop is stopped and the splash is removed from the DOM).
(function () {
  "use strict";
  var canvas = document.getElementById("boot-eyes");
  if (!canvas || canvas.tagName !== "CANVAS") return;

  var reduceMotion = false;
  try { reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { /* old engines */ }

  var ctx = canvas.getContext("2d");
  var W = 0, H = 0, DPR = 1;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(W * DPR));
    canvas.height = Math.max(1, Math.round(H * DPR));
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize, { passive: true });

  // ── state ──
  var BOOT_MS = 1400;            // open-from-squint duration (measured reference shape)
  var startAt = performance.now();
  var openFactor = reduceMotion ? 1 : 0.16;
  var pointer = null;            // {x,y} in CSS px, or null
  var lastPointerAt = -1e9;
  var gaze = { x: 0, y: 0 };     // smoothed gaze offset, eye-local units
  var nextBlinkAt = performance.now() + 2600 + Math.random() * 2200;
  var blink = null;              // null | {t0}
  var running = true;
  var stopped = false;
  var lastFrame = performance.now();

  function onPointerMove(e) {
    pointer = { x: e.clientX, y: e.clientY };
    lastPointerAt = performance.now();
  }
  if (!reduceMotion && window.PointerEvent) {
    window.addEventListener("pointermove", onPointerMove, { passive: true });
  } else if (!reduceMotion) {
    window.addEventListener("mousemove", onPointerMove, { passive: true });
  }

  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

  // ── one eye, drawn in local coordinates around its center ──
  // dir: -1 left eye, +1 right eye (outer corner rises toward |dir| side).
  // cx, cy: center. ew/eh: eye box. open: lid factor 0..1. g: gaze offset.
  function drawEye(dir, cx, cy, ew, eh, open, g) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(dir * -0.14); // outer corner rises (angry-slit stance)
    var hw = ew / 2, hh = (eh / 2) * Math.max(open, 0.06);

    // sclera path: outer corner pointed, inner corner soft — two lids.
    var outerX = -dir * hw, innerX = dir * hw;
    ctx.beginPath();
    ctx.moveTo(outerX, -hh * 0.28);
    ctx.quadraticCurveTo(dir * -hw * 0.1, -hh * 1.25, innerX, -hh * 0.42);
    ctx.quadraticCurveTo(innerX * 1.02, hh * 0.4, dir * hw * 0.42, hh * 0.85);
    ctx.quadraticCurveTo(outerX * 0.55, hh * 0.95, outerX, -hh * 0.28);
    ctx.closePath();

    // soft white bloom around the eye (one shadow pass, cheap)
    ctx.shadowColor = "rgba(255,255,255,0.5)";
    ctx.shadowBlur = Math.max(10, eh * 0.22);
    ctx.fillStyle = "#f1ede9";
    ctx.fill();
    ctx.shadowBlur = 0;

    // iris + pupil, clipped inside the sclera
    ctx.save();
    ctx.clip();
    var ir = eh * 0.62;
    var ix = g.x * ew * 0.16, iy = g.y * eh * 0.30;
    var grad = ctx.createRadialGradient(ix * 0.4, iy * 0.4, ir * 0.1, ix, iy, ir);
    grad.addColorStop(0, "#ff5a3c");
    grad.addColorStop(0.45, "#f03318");
    grad.addColorStop(0.8, "#d02410");
    grad.addColorStop(1, "#8f1206");
    ctx.beginPath();
    ctx.arc(ix, iy, ir, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.shadowColor = "rgba(255,46,16,0.55)";
    ctx.shadowBlur = Math.max(14, eh * 0.30);
    ctx.fill();
    ctx.shadowBlur = 0;
    // generic concentric iris rings (original detail — no emblem marks)
    ctx.strokeStyle = "rgba(120,12,4,0.55)";
    ctx.lineWidth = Math.max(1, ir * 0.05);
    ctx.beginPath(); ctx.arc(ix, iy, ir * 0.68, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(ix, iy, ir * 0.45, 0, Math.PI * 2); ctx.stroke();
    // pupil
    ctx.beginPath();
    ctx.arc(ix, iy, ir * 0.30, 0, Math.PI * 2);
    ctx.fillStyle = "#160302";
    ctx.fill();
    // catchlight
    ctx.beginPath();
    ctx.arc(ix - ir * 0.30, iy - ir * 0.34, Math.max(1.5, ir * 0.08), 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fill();
    ctx.restore(); // un-clip

    // upper lid shade to give the slit depth
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = Math.max(2, eh * 0.10);
    ctx.beginPath();
    ctx.moveTo(outerX, -hh * 0.28);
    ctx.quadraticCurveTo(dir * -hw * 0.1, -hh * 1.25, innerX, -hh * 0.42);
    ctx.stroke();
    ctx.restore();
  }

  function frame(now) {
    if (stopped) return;
    var dt = Math.min(64, now - lastFrame);
    lastFrame = now;

    if (!reduceMotion) {
      // open-from-squint
      var t = Math.min(1, (now - startAt) / BOOT_MS);
      openFactor = 0.16 + 0.84 * easeOutCubic(t);
      // blink scheduling (only after fully open)
      if (t >= 1) {
        if (!blink && now >= nextBlinkAt) blink = { t0: now };
        if (blink) {
          var bt = (now - blink.t0) / 280;
          if (bt >= 1) { blink = null; nextBlinkAt = now + 3800 + Math.random() * 3400; }
        }
      }
    }

    // gaze: track the pointer; wander slowly when idle
    var target = { x: 0, y: 0 };
    if (pointer && now - lastPointerAt < 3000) {
      target.x = Math.max(-1, Math.min(1, (pointer.x - W / 2) / (W * 0.45)));
      target.y = Math.max(-1, Math.min(1, (pointer.y - H * 0.42) / (H * 0.45)));
    } else {
      target.x = Math.sin(now / 2600) * 0.22;
      target.y = Math.cos(now / 3400) * 0.14;
    }
    var k = 1 - Math.exp(-dt / 90);
    gaze.x += (target.x - gaze.x) * k;
    gaze.y += (target.y - gaze.y) * k;

    var lid = 1;
    if (blink) {
      var p = (now - blink.t0) / 280;
      lid = p < 0.5 ? 1 - p * 2 * 0.94 : 0.06 + (p - 0.5) * 2 * 0.94;
    }

    ctx.clearRect(0, 0, W, H);
    var eyeW = Math.min(W * 0.235, 320);
    var eyeH = eyeW * 0.52;
    var cy = H * 0.42;
    var gap = Math.max(W * 0.10, eyeW * 0.42);
    var cxL = W / 2 - eyeW / 2 - gap / 2;
    var cxR = W / 2 + eyeW / 2 + gap / 2;
    drawEye(-1, cxL, cy, eyeW, eyeH, openFactor * lid, gaze);
    drawEye(1, cxR, cy, eyeW, eyeH, openFactor * lid, gaze);

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // pause the loop while the tab is hidden (zero cost when invisible)
  document.addEventListener("visibilitychange", function () {
    if (stopped) return;
    if (document.visibilityState === "hidden") { running = false; }
    else if (!running) { running = true; lastFrame = performance.now(); requestAnimationFrame(frame); }
  });

  // stop the moment the watchdog failure box shows (error path keeps its laws)
  var failPoll = setInterval(function () {
    var err = document.getElementById("boot-err");
    if (err) {
      var visible = false;
      try { visible = getComputedStyle(err).display !== "none"; } catch (e) { /* ignore */ }
      if (visible) { stopLoop(); clearInterval(failPoll); }
    }
    if (stopped) clearInterval(failPoll);
  }, 500);

  function stopLoop() {
    stopped = true;
    running = false;
  }

  // ── handoff: eyes out → welcome reveal → splash gone → resolve ──
  var reveal = document.getElementById("boot-welcome");
  var splash = document.getElementById("boot-splash");

  function revealDone() {
    if (reduceMotion) return Promise.resolve();
    return new Promise(function (res) {
      var done = false;
      var onEnd = function () { if (!done) { done = true; reveal && reveal.removeEventListener("animationend", onEnd); res(); } };
      if (reveal && reveal.addEventListener) {
        reveal.addEventListener("animationend", onEnd);
        setTimeout(onEnd, 1800); // animation is 1.4s — safety net first
      } else setTimeout(onEnd, 50);
    });
  }

  function afterFade(delayMs, fadeMs) {
    return new Promise(function (res) {
      setTimeout(function () {
        if (splash) {
          splash.style.transition = "opacity " + fadeMs + "ms ease";
          splash.style.opacity = "0";
        }
        setTimeout(function () {
          if (splash && splash.parentNode) splash.parentNode.removeChild(splash);
          res();
        }, fadeMs + 40);
      }, delayMs);
    });
  }

  function handoff() {
    stopLoop();
    clearInterval(failPoll);
    if (!splash) return Promise.resolve();
    if (canvas) { canvas.style.transition = "opacity 240ms ease"; canvas.style.opacity = "0"; }
    if (reveal) reveal.classList.add("boot-welcome-in");
    var p = reduceMotion ? afterFade(120, 200) : afterFade(1750, 300);
    // force-resolve belt: the splash must ALWAYS leave the DOM by 2.8s
    return Promise.race([
      p,
      new Promise(function (res) {
        setTimeout(function () {
          if (splash && splash.parentNode) splash.parentNode.removeChild(splash);
          res();
        }, 2800);
      }),
    ]);
  }

  window.__bootEyes = { handoff: handoff, stop: stopLoop };
})();
