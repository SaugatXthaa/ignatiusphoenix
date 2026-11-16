// ── Task 587 r2: boot loading screen — measured CodeXr choreography, original art ──
// Owner directive: "same to same" loading animation, reference
// codexrui.com/components/loading-screen, the ONLY text change is
// WELCOME → WELCOME TO PHOENIX.
//
// ORIGINALITY LAW (unchanged from Task 587): the reference component is a PAID
// licensed product (its preview bundle states "Preview build, licensed for
// viewing only. The source code is sold at CodeXr UI") and its eye artwork is
// franchise fan-art. NOTHING is copied from it — not its code, not its artwork
// (no tomoe-style emblem marks). What IS copied is the *measured behavior*:
// the timeline constants, openness keyframes, easing, geometry laws, glow
// colors and the reveal typography were read off the public live preview (a
// viewer can observe exactly the same facts by watching it) and are
// re-implemented here with from-scratch drawing code and an original eye
// texture (plain glowing red-orange iris, no emblem marks).
//
// MEASURED CHOREOGRAPHY (wall-clock seconds from loader start):
//   0.30  eyes appear as a squint slit (global alpha ramps in over 0.42s)
//   0.30–3.03  eyes open slowly along the measured openness keyframes → 1.0
//   3.03–3.68  pupil dilates into a pale disc — the eye TRANSFORMS: red iris
//              fades to pale lavender, concentric ripple rings appear, the
//              glow turns from white to purple; openness overshoots to 1.15
//              and settles back to 1.0 at 4.30
//   4.25–5.00  the ripple rings swirl into a spiral
//   5.83–7.10  eyes close along the measured keyframes; alpha fades out 6.98–7.10
//   7.55  loader done (black) → the WELCOME TO PHOENIX text reveal plays
//         (CSS in configure.html: system-ui 600, letter-spacing .08em, #f6eefa,
//         purple 28px glow, 1.4s cubic-bezier(.22,1,.36,1) from
//         {opacity 0, scale .96, ls .3em, blur 8px} — the reference's exact
//         reveal, with a responsive clamp because our text is 18 chars)
// GEOMETRY LAWS (measured): scale = min(W/660, H/415); eye origins at
//   W/2 ∓ 260·scale, H/2 − 38·scale; the right eye is the mirrored left;
//   the almond spans ~[8..182]×[16..44] local with the iris at (95,32) r≈44.
//
// CONTRACT with the boot flow (all pre-existing laws preserved):
//   • The splash (#boot-splash) lives inside #root; React's first render wipes
//     #root. configure.js calls __bootEyes.handoff() BEFORE mounting. handoff
//     WAITS for the choreography to finish (same-to-same: the reference always
//     plays the full loader before the text), then plays the welcome reveal,
//     fades the splash and REMOVES ITSELF from the DOM, then resolves — mount
//     starts on a clean #root. configure.js caps the wait at 10.6s and this
//     file force-resolves (belt) at start+10.4s (or handoff+2.4s when the
//     handoff arrives late), so the app can NEVER hang on this animation.
//   • The 20s/45s watchdog (inline in configure.html) keeps its exact two-stage
//     behavior; this file independently watches #boot-err and stops the
//     animation loop the moment the failure box becomes visible.
//   • prefers-reduced-motion: static transformed-open eyes, no choreography
//     wait, near-instant reveal, quick fades.
//   • rAF pauses while the tab is hidden (elapsed accumulates via dt-capped
//     frames, exactly like the reference — a hidden tab freezes the timeline).
//   • DPR capped at 2. Zero idle cost after handoff (loop stopped, splash
//     removed from the DOM).
(function () {
  "use strict";
  var canvas = document.getElementById("boot-eyes");
  if (!canvas || canvas.tagName !== "CANVAS") return;

  var reduceMotion = false;
  try { reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { /* old engines */ }

  var ctx = canvas.getContext("2d");
  var W = 0, H = 0, DPR = 1;
  var splash = document.getElementById("boot-splash");
  var reveal = document.getElementById("boot-welcome");
  var inited = false;

  function resize() {
    var cw = canvas.clientWidth, ch = canvas.clientHeight;
    // a 0-sized canvas means no layout yet (script can execute pre-paint on a
    // cold/CDP-raced viewport) — keep the previous values, never shrink to 0
    if (!cw || !ch) return;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    var bw = Math.max(1, Math.round(cw * DPR));
    var bh = Math.max(1, Math.round(ch * DPR));
    if (canvas.width !== bw || canvas.height !== bh || W !== cw || H !== ch) {
      W = cw; H = ch;
      canvas.width = bw; canvas.height = bh;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      if (inited && reduceMotion && !stopped) drawFrame(REDUCE_T);
    }
  }

  // ── measured timeline constants (seconds) ──
  var T0 = 0.3;              // eyes start appearing
  var ALPHA_IN = 0.42;       // global alpha ramp-in duration
  var ALPHA_OUT_T = 6.98;    // global alpha fade-out start
  var ALPHA_OUT_D = 0.12;    // global alpha fade-out duration
  var DIL_A = 3.03;          // dilation / transformation start
  var DIL_B = 3.68;          // dilation / transformation end
  var SWIRL_T = 4.25;        // rings → spiral start
  var SWIRL_D = 0.75;        // rings → spiral duration
  var DONE_T = 7.55;         // loader finished → welcome reveal
  var REDUCE_T = 5.5;        // static frame used for prefers-reduced-motion
  var BELT_MS = 10400;       // force-resolve belt from loader start

  // measured openness keyframes (raw; wall-clock = raw + T0) — eyes hold 1.0
  // between 4.3 and 5.83, close 5.83→7.1, stay closed until DONE_T.
  var RAW_KEYS = [
    [0, 0.12], [0.08, 0.16], [0.13, 0.21], [0.18, 0.27], [0.23, 0.33],
    [0.28, 0.36], [0.38, 0.41], [0.48, 0.45], [0.58, 0.49], [0.68, 0.53],
    [0.78, 0.56], [0.88, 0.6], [0.98, 0.65], [1.08, 0.71], [1.18, 0.76],
    [1.28, 0.8], [1.38, 0.83], [1.48, 0.85], [1.68, 0.875], [1.88, 0.905],
    [2.18, 0.93], [2.38, 0.945], [2.58, 0.985], [2.73, 1], [2.88, 1.05],
    [2.98, 1.09], [3.08, 1.13], [3.23, 1.15], [3.38, 1.125], [3.48, 1.09],
    [3.58, 1.06], [3.68, 1.04], [3.78, 1.02], [3.88, 1.01], [4, 1],
    [5.53, 1], [5.78, 0.97], [5.98, 0.92], [6.08, 0.89], [6.18, 0.84],
    [6.28, 0.79], [6.38, 0.72], [6.48, 0.625], [6.58, 0.53], [6.68, 0.4],
    [6.76, 0.12], [6.8, 0]
  ];
  var KEYS = RAW_KEYS.map(function (k) { return [k[0] + T0, k[1]]; });

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function ramp(t, t0, d) { return clamp01((t - t0) / d); }
  function easeInOut(x) { return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x); }

  // Hermite (Catmull-Rom tangents) interpolation over the keyframe table —
  // the reference interpolates its openness table with cubic Hermite.
  function openAt(t) {
    var n = KEYS.length;
    if (t <= KEYS[0][0]) return KEYS[0][1];
    if (t >= KEYS[n - 1][0]) return KEYS[n - 1][1];
    var i = 0;
    while (i < n - 1 && t > KEYS[i + 1][0]) i++;
    var x0 = KEYS[i][0], x1 = KEYS[i + 1][0];
    var y0 = KEYS[i][1], y1 = KEYS[i + 1][1];
    var u = (t - x0) / (x1 - x0);
    var pm = KEYS[i - 1] || KEYS[i];
    var pp = KEYS[i + 2] || KEYS[i + 1];
    var m0 = i > 0 ? (y1 - pm[1]) / (x1 - pm[0]) * (x1 - x0) : (y1 - y0);
    var m1 = i < n - 2 ? (pp[1] - y0) / (pp[0] - x0) * (x1 - x0) : (y1 - y0);
    var u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * m0 +
           (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * m1;
  }

  // ── state ──
  var startAt = performance.now();
  var elapsed = 0;            // dt-capped accumulated timeline seconds
  var lastFrame = 0;
  var running = true;
  var stopped = false;
  var doneFired = false;
  var doneResolve = null;
  var loaderDone = new Promise(function (res) { doneResolve = res; });

  function mixRGB(c0, c1, t) {
    return [
      Math.round(c0[0] + (c1[0] - c0[0]) * t),
      Math.round(c0[1] + (c1[1] - c0[1]) * t),
      Math.round(c0[2] + (c1[2] - c0[2]) * t)
    ];
  }
  function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")"; }

  // ── almond geometry (local design space, eye center (95,32)) ──
  // Tips: outer (8,16) high, inner (182,44) low; openness expands the lids
  // vertically around the slant baseline between the tips (a small openness
  // = a thin slanted slit sitting low, exactly like the reference squint).
  var TIP_L_X = 8, TIP_L_Y = 16, TIP_R_X = 182, TIP_R_Y = 44;
  function baseline(x) {
    return TIP_L_Y + (TIP_R_Y - TIP_L_Y) * (x - TIP_L_X) / (TIP_R_X - TIP_L_X);
  }
  function lidY(x, y, open) {
    var b = baseline(x);
    return b + (y - b) * open;
  }

  function almondPath(open) {
    var k = Math.max(open, 0.045);
    ctx.beginPath();
    ctx.moveTo(TIP_L_X, lidY(TIP_L_X, TIP_L_Y, k));
    ctx.bezierCurveTo(
      58, lidY(58, 4, k),
      138, lidY(138, 14, k),
      TIP_R_X, lidY(TIP_R_X, TIP_R_Y, k)
    );
    ctx.bezierCurveTo(
      150, lidY(150, 62, k),
      55, lidY(55, 60, k),
      TIP_L_X, lidY(TIP_L_X, TIP_L_Y, k)
    );
    ctx.closePath();
  }

  function strokeTopLid(open) {
    ctx.beginPath();
    ctx.moveTo(TIP_L_X, lidY(TIP_L_X, TIP_L_Y, open));
    ctx.bezierCurveTo(58, lidY(58, 4, open), 138, lidY(138, 14, open), TIP_R_X, lidY(TIP_R_X, TIP_R_Y, open));
    ctx.stroke();
  }

  // ── one eye, local coordinates (mirroring handled by the caller) ──
  // open: openness keyframe value; o: transform progress 0..1 (red→ripple,
  // also drives the pupil dilation); s: swirl progress 0..1 (rings→spiral).
  function drawEye(open, o, s) {
    // 1) outer glow halo (white → purple with the transformation) —
    // shadow-dominant: a thin low-alpha stroke plus a wide shadow gives a soft
    // bleed around the eye WITHOUT a solid band on the almond edge
    var glow = mixRGB([255, 246, 255], [186, 80, 232], o);
    var glowA = 0.45 + 0.45 * o;
    ctx.save();
    almondPath(open);
    ctx.shadowColor = rgba(glow, glowA);
    ctx.shadowBlur = 30;
    ctx.strokeStyle = rgba(glow, 0.18);
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.restore();

    // 2) sclera (white/grey upper shadow → pale lavender after transform)
    var sclTop = mixRGB([150, 150, 157], [217, 201, 226], o);
    var sclMid = mixRGB([233, 232, 236], [242, 231, 246], o);
    var sclBot = mixRGB([246, 245, 248], [247, 240, 250], o);
    var grad = ctx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, rgba(sclTop, 1));
    grad.addColorStop(0.42, rgba(sclMid, 1));
    grad.addColorStop(1, rgba(sclBot, 1));
    ctx.save();
    almondPath(open);
    ctx.shadowColor = rgba(glow, glowA * 0.4);
    ctx.shadowBlur = 10;
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // 3) iris stack, clipped inside the almond
    ctx.save();
    almondPath(open);
    ctx.clip();

    var ringA = o * o * (1 - s);   // ripple rings (post-transform, pre-swirl)
    var spirA = o * o * s;         // spiral (post-swirl)

    // iris body: red-orange gradient → pale lavender (original texture)
    var ir0 = mixRGB([255, 97, 40], [251, 244, 251], o);
    var ir1 = mixRGB([241, 58, 16], [247, 237, 248], o);
    var ir2 = mixRGB([212, 38, 8], [242, 228, 245], o);
    var ir3 = mixRGB([156, 26, 7], [232, 216, 238], o);
    var ir = ctx.createRadialGradient(95, 32, 2, 95, 32, 44);
    ir.addColorStop(0, rgba(ir0, 1));
    ir.addColorStop(0.5, rgba(ir1, 1));
    ir.addColorStop(0.82, rgba(ir2, 1));
    ir.addColorStop(1, rgba(ir3, 1));
    ctx.beginPath();
    ctx.arc(95, 32, 44, 0, Math.PI * 2);
    ctx.fillStyle = ir;
    ctx.fill();

    // dark iris rim (fades as the transformation completes)
    if (o < 1) {
      ctx.beginPath();
      ctx.arc(95, 32, 43, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(90,16,4," + (0.55 * (1 - o)).toFixed(3) + ")";
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // red-phase pupil (shrinks away as the dilation takes over)
    if (o < 1) {
      ctx.beginPath();
      ctx.arc(95, 32, 11, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(20,2,4," + (1 - o).toFixed(3) + ")";
      ctx.fill();
    }

    // dilating pale disc — ONLY during the dilation; it BECOMES the pale iris
    // (a persistent disc would bury the rings/spiral — first-walk defect)
    if (o > 0 && o < 1) {
      var discR = 11 + 33 * easeInOut(o);
      ctx.beginPath();
      ctx.arc(95, 32, discR, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(248,239,248," + o.toFixed(3) + ")";
      ctx.fill();
      ctx.strokeStyle = "rgba(80,60,92," + (0.4 * o).toFixed(3) + ")";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // concentric ripple rings across the WHOLE eye (reference law: the rings
    // span the full almond, not just the iris circle)
    if (ringA > 0.004) {
      ctx.strokeStyle = "rgba(45,32,54," + ringA.toFixed(3) + ")";
      ctx.lineWidth = 1.15;
      for (var i = 1; i <= 10; i++) {
        ctx.beginPath();
        ctx.arc(95, 32, 8.5 + i * 8.7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // spiral (the rings swirl into it) — full-eye radius
    if (spirA > 0.004) {
      ctx.strokeStyle = "rgba(45,32,54," + spirA.toFixed(3) + ")";
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      var turns = 5.2, rMax = 92;
      for (var phi = 0; phi <= Math.PI * 2 * turns; phi += 0.12) {
        var rr = 3 + (rMax - 3) * phi / (Math.PI * 2 * turns);
        var px = 95 + rr * Math.cos(phi), py = 32 + rr * Math.sin(phi);
        if (phi === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // tiny center dot (post-dilation; always on top)
    if (o > 0) {
      ctx.beginPath();
      ctx.arc(95, 32, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(24,10,16," + clamp01(2 * o).toFixed(3) + ")";
      ctx.fill();
    }
    ctx.restore(); // un-clip

    // 4) upper-lid line
    ctx.strokeStyle = "rgba(24,18,26,0.5)";
    ctx.lineWidth = 2.2;
    strokeTopLid(open);
  }

  function drawEyeAt(mirror, ox, oy, a, open, o, s) {
    ctx.save();
    ctx.translate(ox, oy);
    if (mirror) ctx.scale(-a, a); else ctx.scale(a, a);
    drawEye(open, o, s);
    ctx.restore();
  }

  function drawFrame(t) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    var open = openAt(t);
    if (t < T0 || open <= 0.005) return;
    var alpha = ramp(t, T0, ALPHA_IN) * (1 - ramp(t, ALPHA_OUT_T, ALPHA_OUT_D));
    if (alpha <= 0) return;
    var a = Math.min(W / 660, H / 415);
    var o = clamp01((t - DIL_A) / (DIL_B - DIL_A));
    var s = ramp(t, SWIRL_T, SWIRL_D);
    ctx.save();
    ctx.globalAlpha = alpha;
    drawEyeAt(false, W / 2 - 260 * a, H / 2 - 38 * a, a, open, o, s);
    drawEyeAt(true, W / 2 + 260 * a, H / 2 - 38 * a, a, open, o, s);
    ctx.restore();
  }

  // ── main loop (dt-capped accumulation, reference-style) ──
  // Every frame re-syncs the canvas layout (the one-time clientWidth read at
  // script-exec raced the viewport emulation and locked a 300×150 bitmap on
  // the first local walk — the reference reads window.innerWidth every frame;
  // a per-frame re-sync is immune to any such race).
  function frame(now) {
    if (stopped) return;
    if (splash && !splash.parentNode) { stopLoop(); return; } // React wiped #root
    resize();
    if (lastFrame) elapsed += Math.min((now - lastFrame) / 1000, 1 / 20);
    lastFrame = now;
    if (!reduceMotion) drawFrame(elapsed);
    if (!doneFired && elapsed >= DONE_T) {
      doneFired = true;
      stopLoop();
      doneResolve();
      return;
    }
    if (!doneFired) requestAnimationFrame(frame);
  }
  if (reduceMotion) {
    doneFired = true;
    doneResolve();
  } else {
    requestAnimationFrame(frame);
  }
  inited = true;
  if (reduceMotion) drawFrame(REDUCE_T);

  // pause the loop while the tab is hidden (zero cost when invisible; the
  // timeline freezes exactly like the reference's dt-accumulation)
  document.addEventListener("visibilitychange", function () {
    if (stopped) return;
    if (document.visibilityState === "hidden") { running = false; lastFrame = 0; }
    else if (!running && !doneFired) { running = true; lastFrame = 0; requestAnimationFrame(frame); }
  });

  // stop the moment the watchdog failure box shows (error path keeps its laws)
  var failPoll = setInterval(function () {
    if (stopped) { clearInterval(failPoll); return; }
    var err = document.getElementById("boot-err");
    if (err) {
      var visible = false;
      try { visible = getComputedStyle(err).display !== "none"; } catch (e) { /* ignore */ }
      if (visible) { stopLoop(); clearInterval(failPoll); }
    }
  }, 500);

  function stopLoop() {
    stopped = true;
    running = false;
  }

  // ── handoff: wait for the choreography → welcome reveal → splash gone ──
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
    clearInterval(failPoll);
    if (!splash) return Promise.resolve();
    var p = loaderDone.then(function () {
      if (splash && splash.parentNode) {
        if (reveal) reveal.classList.add("boot-welcome-in");
        return reduceMotion ? afterFade(120, 200) : afterFade(1750, 300);
      }
    });
    // force-resolve belt: the splash must ALWAYS leave the DOM — by
    // start+10.4s for an early handoff, but never sooner than handoff+2.4s
    // (which covers the natural reveal 1.4s + fade 0.3s + margin on a late
    // handoff, so the belt can never cut the reveal short).
    var belt = new Promise(function (res) {
      var wait = Math.max(2400, startAt + BELT_MS - performance.now());
      setTimeout(function () {
        stopLoop();
        if (splash && splash.parentNode) splash.parentNode.removeChild(splash);
        res();
      }, wait);
    });
    return Promise.race([p.catch(function () {}), belt]);
  }

  window.__bootEyes = {
    handoff: handoff,
    stop: stopLoop,
    // read-only diagnostics for verification walks (no app behavior)
    debug: function () {
      return { W: W, H: H, bitmap: canvas.width + "x" + canvas.height,
        elapsed: Math.round(elapsed * 1000) / 1000, done: doneFired, stopped: stopped };
    }
  };
})();
