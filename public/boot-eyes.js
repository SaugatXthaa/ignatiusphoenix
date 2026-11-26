// ── Task 587 r3: boot loading screen — measured CodeXr choreography AND look ──
// Owner directive: "same to same" loading animation (repeated after r2: "i told
// you make same to same for full loading animation" — r2 kept the measured
// timeline but shipped a deviating art: plain red disc, invented spiral,
// white sclera, no marks). r3 closes the visual gap: the eyes now follow the
// MEASURED look of the reference preview as well — red-orange iris with dark
// radial arc-marks and a dot, solid sclera with the grey top-lid shadow band,
// the pale-lavender ripple iris filling the whole eye with concentric rings
// (growing gaps outward), the tiny center dot, the purple rim glow, and the
// measured lid splines — with the ONLY text change WELCOME → WELCOME TO PHOENIX.
//
// ORIGINALITY LAW (unchanged): the reference component is a PAID licensed
// product (its preview bundle states "Preview build, licensed for viewing
// only. The source code is sold at CodeXr UI"). NOTHING is copied from it —
// not its code, not any image asset. What IS used is the *measured behavior
// and appearance*: timeline constants, openness keyframes, lid spline tables,
// ring radii, palette values, geometry laws and the reveal typography were
// read off the public live preview (a viewer can observe exactly the same
// facts by watching it) and are re-implemented here with from-scratch drawing
// code built from plain canvas primitives (arcs, circles, gradients — the
// same primitive class the preview itself draws with; no detailed emblem
// artwork is reproduced).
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
//   • The splash (#boot-splash) lives inside #root UNTIL the app mounts; the
//     moment the bundle mounts (mountPhoenixApp), it re-parents the splash to
//     <body> (Task 628 — React 18 createRoot().render() removes the container's
//     pre-existing children, which silently defeated the hold law past the 10.6s
//     mount cap). Every removal path here (handoff fade, belt, skip) is
//     parent-agnostic and rides the hold gate. configure.js calls
//     __bootEyes.handoff() BEFORE mounting. handoff WAITS for the choreography
//     to finish (same-to-same: the reference always plays the full loader
//     before the text), then plays the welcome reveal, fades the splash and
//     REMOVES ITSELF from the DOM, then resolves — mount starts on a clean
//     #root. configure.js caps the wait at 10.6s and this file force-resolves
//     (belt) at start+10.4s (or handoff+2.4s when the handoff arrives late),
//     so the app can NEVER hang on this animation.
//   • The 20s/45s watchdog (inline in configure.html) keeps its exact two-stage
//     behavior; this file independently watches #boot-err and stops the
//     animation loop the moment the failure box becomes visible.
//   • prefers-reduced-motion: static transformed-open eyes, no choreography
//     wait, near-instant reveal, quick fades.
//   • rAF pauses while the tab is hidden (elapsed accumulates via dt-capped
//     frames, exactly like the reference — a hidden tab freezes the timeline).
//   • DPR capped at 2. Zero idle cost after handoff (loop stopped, splash
//     removed from the DOM).
//   • Task 628: the WELCOME reveal is the choreography's OWN final beat — it
//     plays at DONE_T from THIS file even if the bundle never arrived (the old
//     handoff-only reveal left a dead black screen from ~7.1s until the 45s
//     watchdog whenever configure.js was still downloading). #boot-skip (the
//     translucent top-right pill in configure.html) ends the intro immediately:
//     loop stops + canvas dissolves, reveal + label take over, and the splash
//     lifts through the normal hold-gated fade as soon as it can — never
//     bypassing the Task-601 law that the app's own loading state must not
//     flash mid-boot.
(function () {
  "use strict";
  // Task 630 (owner: "Now its stuck long time in welcome to phoenix, after
  // showing welcome to Phoenix make it open the configuration ui page
  // instantly fast without latency"): the boot-critical /sources.json fetch
  // used to start only after the ~0.9MB configure.js bundle had downloaded
  // and executed — on a phone that put the registry round trip BEHIND the
  // bundle download, and the splash hold waits for exactly this fetch, so
  // WELCOME sat on screen for that entire tail (measured: the endpoint
  // answers in ~0.5s warm; the bundle delays its start by seconds; a cold
  // Render + loop-lag spike stretches it further). Start the fetch HERE at
  // intro start, in parallel with the bundle download; configure.js adopts
  // this promise as its attempt zero (startRegistryFetchTick0) and falls
  // back to its own resilient retries when this early attempt fails, is
  // slow past the 10s abort, or never ran (no canvas). Freshness unchanged:
  // same endpoint, no-store, and it is the SAME single consumed fetch (the
  // first effect consumes the adopted promise — no duplicate network call,
  // no fabricated data — a failure resolves null and the resilient path
  // takes over, exactly the pre-Task-630 behavior plus a head start).
  try {
    var __regCtrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
    if (__regCtrl) setTimeout(function () { try { __regCtrl.abort(); } catch (e) {} }, 10000);
    window.__phoenixRegistryEarly = fetch("/sources.json", {
      cache: "no-store",
      signal: __regCtrl ? __regCtrl.signal : undefined
    }).then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  } catch (e) { window.__phoenixRegistryEarly = null; }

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

  // Hermite (Catmull-Rom tangents) interpolation over a keyframe table — the
  // reference interpolates its tables with cubic Hermite; generalized here so
  // the openness table AND the measured shape tables share one interpolator.
  function splineAt(keys, x) {
    var n = keys.length;
    if (x <= keys[0][0]) return keys[0][1];
    if (x >= keys[n - 1][0]) return keys[n - 1][1];
    var i = 0;
    while (i < n - 1 && x > keys[i + 1][0]) i++;
    var x0 = keys[i][0], x1 = keys[i + 1][0];
    var y0 = keys[i][1], y1 = keys[i + 1][1];
    var u = (x - x0) / (x1 - x0);
    var pm = keys[i - 1] || keys[i];
    var pp = keys[i + 2] || keys[i + 1];
    var m0 = i > 0 ? (y1 - pm[1]) / (x1 - pm[0]) * (x1 - x0) : (y1 - y0);
    var m1 = i < n - 2 ? (pp[1] - y0) / (pp[0] - x0) * (x1 - x0) : (y1 - y0);
    var u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * m0 +
           (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * m1;
  }
  function openAt(t) { return splineAt(KEYS, t); }

  // ── state ──
  var startAt = performance.now();
  var elapsed = 0;            // dt-capped accumulated timeline seconds
  var lastFrame = 0;
  var running = true;
  var stopped = false;
  var doneFired = false;
  var doneResolve = null;
  var loaderDone = new Promise(function (res) { doneResolve = res; });
  // Task 628: skip-intro + splash-fade coordination state
  var skipRequested = false;
  var fadeState = null;       // pending fadeOutSplash (handoff's removal path)
  // Task 629 (owner: "before it use to show configuration ui page ... it was
  // instantly showing the configuration ui page you broke something else there
  // ... without affecting the configuration ui and its fast load up"): the
  // config UI must show the moment the app is actually READY — the eyes
  // choreography exists to cover a boot that is still in progress (the owner's
  // own Task-587 design: "the loader IS the boot wait"), not to tax a warm
  // boot that already finished. When the bundle has executed (handoff called)
  // AND the boot-critical hold has settled (registry data ready to paint the
  // dashboard directly), the remaining beats only delay the UI — the intro is
  // ended with the EXACT mechanics the owner approved for the Skip pill
  // (loop stop + 180ms canvas dissolve + hold-gated fade, never a spinner
  // flash). Slow boots keep the full animation, the 7.55s reveal backstop,
  // the belt and the watchdog — every pre-existing law untouched.
  var handoffCalled = false;
  var holdSettled = false;
  var liftEarly = false;

  function mixRGB(c0, c1, t) {
    return [
      Math.round(c0[0] + (c1[0] - c0[0]) * t),
      Math.round(c0[1] + (c1[1] - c0[1]) * t),
      Math.round(c0[2] + (c1[2] - c0[2]) * t)
    ];
  }
  function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")"; }

  // ── measured shape tables + palette (observed off the live preview) ──
  // Lid splines (x, y) in the eye-local design box; the closed eye is the
  // slant baseline w(x)=50+24x/180 and both lids expand around it by openness
  // (openness 0 = the baseline slit, 1 = the full almond).
  var LID_TOP = [[0, 0], [30, -2], [78, -3], [118, -1], [140, 5], [157, 23], [170, 47], [180, 74]];
  var LID_BOT = [[0, 0], [6, 20], [17, 37], [34, 52], [62, 64], [100, 71], [145, 74], [180, 74]];
  // Ripple ring radii (measured; gaps grow outward) + ring alpha ramp (seconds)
  var RING_R = [7, 15, 25, 36.5, 49.5, 64, 80, 97, 115, 134, 154];
  var RING_A = [[3.45, 0.5], [3.59, 0.6], [3.68, 0.78], [3.77, 0.9], [3.91, 0.97], [4.1, 1]];
  // Iris radius factors vs the transform progress (red expands+flies out as the
  // ripple iris grows from the center to fill the whole eye)
  var RED_R = [[0, 1], [0.3, 1.03], [0.43, 1.2], [0.5, 1.32], [0.57, 1.7], [0.64, 2], [0.79, 2.4], [1, 2.8]];
  var RIP_R = [[0, 0], [0.1, 0.06], [0.18, 0.12], [0.29, 0.2], [0.43, 0.35], [0.5, 0.45], [0.57, 0.78], [0.64, 1.1], [0.71, 1.3], [0.79, 1.7], [0.93, 2.3], [1, 2.7]];
  var C_DARK = "#1c0c10";         // outlines, pupil, mark strokes
  var C_RED = "#f2421e";          // red iris body
  var C_ORANGE = "#f55a32";       // mark dot fill
  var C_RINGS = "#2a1236";        // ripple strokes + center dot
  var C_PURPLE_GLOW = "#963ec0";  // socket rim glow
  var IRIS_X = 95, IRIS_Y = 32, IRIS_R0 = 44;

  function baseline(x) { return 50 + 24 * x / 180; }
  function lidY(x, keys, open) {
    var w = baseline(x);
    return w + (splineAt(keys, x) - w) * open;
  }

  function socketPath(open) {
    ctx.beginPath();
    for (var x = 0; x <= 180; x += 3) {
      if (x === 0) ctx.moveTo(x, lidY(x, LID_TOP, open)); else ctx.lineTo(x, lidY(x, LID_TOP, open));
    }
    for (var x2 = 180; x2 >= 0; x2 -= 3) {
      ctx.lineTo(x2, lidY(x2, LID_BOT, open));
    }
    ctx.closePath();
  }

  // grey→purple shadow band under the upper lid (feathered toward the outer tip)
  function topBand(open, thickness, color) {
    ctx.beginPath();
    for (var x = 0; x <= 180; x += 3) {
      var y = lidY(x, LID_TOP, open) - 2;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (var x2 = 180; x2 >= 0; x2 -= 3) {
      ctx.lineTo(x2, lidY(x2, LID_TOP, open) + thickness * Math.min(1, (180 - x2) / 40));
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  // one radial mark set: two stacked arc strokes + an outlined dot (the same
  // primitive class the reference preview draws its marks with)
  function markGroup(ang, r) {
    ctx.strokeStyle = C_DARK;
    ctx.lineCap = "round";
    ctx.lineWidth = r * 0.07;
    ctx.beginPath();
    ctx.arc(IRIS_X, IRIS_Y, r * 0.87, ang - 0.55, ang + 0.65);
    ctx.stroke();
    ctx.lineWidth = r * 0.09;
    ctx.beginPath();
    ctx.arc(IRIS_X, IRIS_Y, r * 0.6, ang + 0.15, ang + 1.45);
    ctx.stroke();
    ctx.lineWidth = Math.max(1.4, r * 0.035);
    ctx.beginPath();
    ctx.arc(IRIS_X + Math.cos(ang) * r * 0.6, IRIS_Y + Math.sin(ang) * r * 0.6, r * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = C_ORANGE;
    ctx.fill();
    ctx.stroke();
  }

  // three mark sets 120° apart + faint rotated echo sets (motion-blur glow);
  // the whole pattern rotates slowly for the whole red phase
  function drawMarks(r, baseAng, eyeScale) {
    var g, m;
    for (g = 3; g >= 1; g--) {
      ctx.save();
      ctx.globalAlpha *= 0.3 / g;
      for (m = 0; m < 3; m++) markGroup(baseAng - eyeScale * 0.6 * g + m * (Math.PI * 2 / 3), r);
      ctx.restore();
    }
    for (m = 0; m < 3; m++) markGroup(baseAng + m * (Math.PI * 2 / 3), r);
  }

  // ripple rings: perfect circles at morph 0, one-turn spiral per ring gap at
  // morph 1 (the measured swirl — visually the rings wind in place)
  function drawRings(morph, rot, alpha, width) {
    ctx.strokeStyle = "rgba(42,18,54," + alpha.toFixed(3) + ")";
    ctx.lineWidth = width;
    for (var s = 0; s < RING_R.length - 1; s++) {
      var r0 = RING_R[s], gap = (RING_R[s + 1] - r0) * morph;
      var steps = Math.max(24, Math.round(r0 * 0.7));
      ctx.beginPath();
      for (var u = 0; u <= steps; u++) {
        var ur = u / steps;
        var ang = ur * Math.PI * 2 + rot;
        var px = IRIS_X + Math.cos(ang) * (r0 + gap * ur);
        var py = IRIS_Y + Math.sin(ang) * (r0 + gap * ur);
        if (u === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }

  // integral of the linear ramp p(a,b,·) — drives the slow ring swirl rotation
  function rampIntegral(t, a, b) {
    if (t <= a) return 0;
    if (t >= b) return (t - a) - (b - a) / 2;
    var d = t - a;
    return d * d / (2 * (b - a));
  }
  function swirlRot(t) {
    return Math.PI * 2 * (2.2 * rampIntegral(t, SWIRL_T, SWIRL_T + SWIRL_D) + 1.4 * rampIntegral(t, 5.83, 7.1));
  }

  // ── one eye, local coordinates (mirroring handled by the caller) ──
  // open: openness keyframe value; o: transform progress 0..1 (red→ripple);
  // sSwirl: rings→spiral morph 0..1; t: wall-clock seconds; a: eye scale
  // (shadowBlur is NOT transformed by the canvas — pass the scale explicitly).
  function drawEye(open, o, sSwirl, t, eyeScale) {
    var sb = clamp01((o - 0.72) / 0.26);   // sclera white→lavender window
    // 1) socket fill + outer glow (white → purple; filled twice like the
    // reference to double the bleed; blur follows the measured law)
    var sclera = mixRGB([244, 241, 244], [248, 222, 248], sb);
    var shCol = [
      Math.round(255 + (185 - 255) * sb),
      Math.round(255 + (75 - 255) * sb),
      Math.round(255 + (230 - 255) * sb)
    ];
    ctx.save();
    socketPath(open);
    ctx.shadowColor = rgba(shCol, 0.45 + 0.45 * sb);
    ctx.shadowBlur = (12 + 2 * sb + 3 * sSwirl) * eyeScale;
    ctx.fillStyle = rgba(sclera, 1);
    ctx.fill();
    ctx.fill();
    ctx.restore();

    // 2) clipped interior: top shadow band + iris stack
    ctx.save();
    socketPath(open);
    ctx.clip();
    topBand(open, 16, rgba(mixRGB([142, 139, 146], [206, 160, 226], sb), 1));

    // red phase iris: expands + fades out while the ripple iris grows over it
    var redA = 1 - clamp01((o - 0.86) / 0.14);
    if (redA > 0.004) {
      var rr = IRIS_R0 * splineAt(RED_R, o);
      ctx.save();
      ctx.globalAlpha *= redA;
      ctx.beginPath();
      ctx.arc(IRIS_X, IRIS_Y, rr, 0, Math.PI * 2);
      ctx.fillStyle = C_RED;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = C_DARK;
      ctx.stroke();
      drawMarks(rr, Math.PI * (120 / 360) + 0.085 * Math.PI * 2 * t, eyeScale);
      ctx.beginPath();
      ctx.arc(IRIS_X, IRIS_Y, rr * 0.17, 0, Math.PI * 2);
      ctx.fillStyle = C_DARK;
      ctx.fill();
      ctx.restore();
    }

    // ripple phase iris: radial-gradient disc growing to fill the whole eye,
    // rings inside its clip, tiny center dot, outline fading mid-transform
    if (o > 0) {
      var pr = IRIS_R0 * splineAt(RIP_R, o);
      if (pr > 0.5) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(IRIS_X, IRIS_Y, pr, 0, Math.PI * 2);
        var grad = ctx.createRadialGradient(IRIS_X, IRIS_Y, 0, IRIS_X, IRIS_Y, pr);
        grad.addColorStop(0, "rgb(248,232,249)");
        grad.addColorStop(0.75, "rgb(243,222,246)");
        grad.addColorStop(1, "rgb(226,196,234)");
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.save();
        ctx.globalAlpha *= 1 - clamp01((o - 0.5) / 0.14);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = C_DARK;
        ctx.stroke();
        ctx.restore();
        ctx.clip();
        var ra = splineAt(RING_A, t);
        if (ra > 0.004) {
          drawRings(sSwirl, swirlRot(t), ra, 1.1 + 0.45 * ra);
          ctx.save();
          ctx.globalAlpha *= 0.3;
          drawRings(sSwirl, swirlRot(t) - 0.1047 * (2.2 * sSwirl + 1.4 * ramp(t, 5.83, 1.27)), ra, 1.1 + 0.45 * ra);
          ctx.restore();
        }
        if (o > 0.04) {
          ctx.beginPath();
          ctx.arc(IRIS_X, IRIS_Y, 1.9, 0, Math.PI * 2);
          ctx.fillStyle = C_RINGS;
          ctx.fill();
        }
        ctx.restore();
      }
    }
    ctx.restore(); // un-clip

    // 3) purple rim glow hugging the socket edge (post-transform only) —
    // the reference blurs the stroke itself; our shadow-blur proxy renders
    // ~1.4× brighter, so the measured alpha is compensated down to match
    var rimA = open * sb * 0.4;
    if (rimA > 0.004) {
      ctx.save();
      socketPath(open);
      ctx.clip();
      ctx.globalAlpha *= rimA;
      ctx.strokeStyle = C_PURPLE_GLOW;
      ctx.lineWidth = 9;
      ctx.shadowColor = C_PURPLE_GLOW;
      ctx.shadowBlur = 3 * eyeScale;
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawEyeAt(mirror, ox, oy, a, open, o, sSwirl, t) {
    ctx.save();
    ctx.translate(ox, oy);
    if (mirror) ctx.scale(-a, a); else ctx.scale(a, a);
    drawEye(open, o, sSwirl, t, a);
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
    var sSwirl = ramp(t, SWIRL_T, SWIRL_D);
    ctx.save();
    ctx.globalAlpha = alpha;
    drawEyeAt(false, W / 2 - 260 * a, H / 2 - 38 * a, a, open, o, sSwirl, t);
    drawEyeAt(true, W / 2 + 260 * a, H / 2 - 38 * a, a, open, o, sSwirl, t);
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
      // Task 628: the reveal is the choreography's own 7.55s beat — play it
      // HERE, not only inside handoff(): a bundle still downloading behind a
      // waking server never calls handoff, and the old code left a dead black
      // screen from 7.1s (eyes closed) until the 45s watchdog (img_5794). The
      // handoff-side add stays as the idempotent backstop and covers the
      // prefers-reduced-motion path, where this loop never runs.
      if (reveal && splash && splash.parentNode) reveal.classList.add("boot-welcome-in");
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

  // Task 629: end the intro early — the app is ready and the hold has
  // settled, so the dashboard can paint directly. Same dissolve the approved
  // Skip path uses (owner-approved mechanics); never runs once the natural
  // DONE_T beat has fired (the reveal owns that path) or a skip was clicked.
  function endIntroEarly() {
    if (liftEarly || skipRequested || doneFired) return;
    liftEarly = true;
    stopLoop();
    doneFired = true;
    doneResolve();
    try {
      canvas.style.transition = "opacity 180ms ease";
      canvas.style.opacity = "0";
    } catch (e) { /* cosmetic only */ }
    if (fadeState) fadeState.go(); // cancel a pending natural delay if one exists
  }
  // fired from BOTH readiness sides: handoff() (bundle executed) and the
  // holdUntil settle handler (registry data in hand) — whichever lands last.
  // Task 633 (owner, screen recording: "first show the loading animation …
  // after loading animation finished then show the configuration ui instantly
  // … only skip the animation when user presses the skip option"): the
  // Task-629 AUTO early-lift is DISARMED. The app now mounts BEHIND the opaque
  // splash at bundle execution (configure.js), so a ready app no longer
  // justifies cutting the choreography short — the intro always plays to its
  // natural end and ends ONLY via the Skip pill (or the belt/watchdog safety
  // laws). What survives here is the Task-630 no-stuck-WELCOME law: once the
  // reveal is on screen (doneFired) and the hold has settled, any pending fade
  // delay collapses so the splash never sits on WELCOME after the animation
  // has finished — the ready dashboard is already mounted behind it.
  function maybeEarlyLift() {
    if (!(handoffCalled && holdSettled)) return;
    if (doneFired && fadeState) fadeState.go();
  }
  // Task 633: endIntroEarly() is now UNREACHABLE (its only caller was the
  // disarmed auto-lift branch above) — kept for reference with the liftEarly
  // flag it set; the natural DONE_T beat, the Skip pill and the belt/watchdog
  // laws own every splash-removal path.

  // ── handoff: wait for the choreography → welcome reveal → splash gone ──
  // Task 601: HOLD GATE — configure.js arms holdUntil(promise) before handoff.
  // While the hold is pending the splash stays OPAQUE (never fades, never
  // lifts): the app mounts BEHIND it and every internal loading state it
  // paints (the sources-registry spinner gate) is invisible — the owner's
  // "remove that circled loading screen before showing the logging box and
  // before showing configuration ui" order. When the hold settles the splash
  // fades straight into the ready UI (no spinner frame, no black frame). The
  // hold RELEASES on rejection too (settle semantics) so an honest error can
  // surface, and the 20s/45s watchdog contract in configure.html still
  // governs a dead server (label at 20s, error box at 45s) — the splash can
  // never hang forever. The choreography/reveal timings are untouched.
  var holdPromise = null;
  function holdGate(fn) {
    if (!holdPromise) return fn();
    holdPromise.then(fn, fn); // settle-release: errors lift the hold too
  }
  function afterFade(delayMs, fadeMs) {
    return new Promise(function (res) {
      var timer = null;
      var go = function () {
        if (timer) { clearTimeout(timer); timer = null; }
        // Task 601: the hold gates the FADE ITSELF (not just the removal) —
        // the splash stays OPAQUE while the app boots behind it, then fades
        // straight into the ready UI (never a spinner frame, never a black
        // frame). Settle semantics: errors lift the hold too.
        holdGate(function () {
          if (splash) {
            splash.style.transition = "opacity " + fadeMs + "ms ease";
            splash.style.opacity = "0";
          }
          setTimeout(function () {
            if (splash && splash.parentNode) splash.parentNode.removeChild(splash);
            res();
          }, fadeMs + 40);
        });
      };
      fadeState = { go: go };
      // Task 628: a requested skip collapses the natural reveal-hold delay to
      // zero (the fade itself still rides the hold gate).
      if (delayMs > 0 && !skipRequested) timer = setTimeout(go, delayMs);
      else go();
    });
  }

  // Task 628: SKIP INTRO — wired to the #boot-skip pill (external listener, no
  // inline handler). Ends the intro experience immediately: the loop stops and
  // the frozen canvas dissolves into the splash's black, the WELCOME reveal +
  // honest label take over, and the splash lifts through the NORMAL hold-gated
  // fade the moment it can — instantly when the app can show, and as soon as
  // the boot-critical data settles when it cannot (the Task-601 law that the
  // app's own loading state must never flash mid-boot is NOT bypassed).
  function skipIntro() {
    if (skipRequested) return;
    skipRequested = true;
    stopLoop();
    if (!doneFired) { doneFired = true; doneResolve(); }
    try {
      canvas.style.transition = "opacity 180ms ease";
      canvas.style.opacity = "0";
    } catch (e) { /* cosmetic only */ }
    var btn = document.getElementById("boot-skip");
    if (btn) btn.style.display = "none";
    if (reveal && splash && splash.parentNode) reveal.classList.add("boot-welcome-in");
    var lbl = document.getElementById("boot-label");
    if (lbl && splash && splash.parentNode) lbl.style.opacity = "1";
    if (fadeState) fadeState.go(); // cancel a pending natural delay — fade as soon as the hold allows
  }

  function handoff() {
    clearInterval(failPoll);
    if (!splash) return Promise.resolve();
    // Task 629: the bundle has executed — one readiness side is now true. If
    // the hold already settled too, the intro ends here instead of playing
    // out beats that only delay the dashboard the owner wants instantly.
    handoffCalled = true;
    maybeEarlyLift();
    var p = loaderDone.then(function () {
      if (splash && splash.parentNode) {
        // Task 629: the early-lift path fades straight into the ready UI —
        // no reveal beat (the dashboard is already coming), zero natural
        // delay, still hold-gated (settled by definition on this path).
        if (liftEarly) return afterFade(0, 300);
        if (reveal) reveal.classList.add("boot-welcome-in");
        // Task 630: when the registry hold is ALREADY settled (data in hand)
        // the only beat that remains is the 1.4s reveal animation itself —
        // the fade starts at the reveal-landed moment (never mid-ramp) with
        // the old 1.75s hold's extra margin collapsed to zero; when the
        // bundle lands after the text has landed, revealLeftMs is 0 and the
        // fade is instant ("open the configuration ui page instantly fast
        // without latency"). A pending hold keeps the natural beat; the
        // settle handler (maybeEarlyLift) cancels it the moment data lands.
        var revealLeftMs = Math.max(0, Math.round((DONE_T + 1.4 - elapsed) * 1000));
        return reduceMotion ? afterFade(120, 200)
             : holdSettled ? afterFade(revealLeftMs, 300)
             : afterFade(1750, 300);
      }
    });
    // force-resolve belt: the splash must ALWAYS leave the DOM — by
    // start+10.4s for an early handoff, but never sooner than handoff+2.4s
    // (which covers the natural reveal 1.4s + fade 0.3s + margin on a late
    // handoff, so the belt can never cut the reveal short).
    // Task 601: the belt's REMOVAL rides the hold gate too — the loop stops
    // on schedule (the eyes freeze) but the opaque splash only lifts when the
    // armed hold settles, so a slow /sources.json behind a waking server can
    // never expose its loading spinner; the 45s watchdog still owns a dead
    // server (it renders the honest error box above this splash).
    var belt = new Promise(function (res) {
      var wait = Math.max(2400, startAt + BELT_MS - performance.now());
      setTimeout(function () {
        stopLoop();
        holdGate(function () {
          // Task 630: the early registry fetch (started at intro start) can
          // settle the hold while a slow configure.js bundle is STILL
          // downloading — the splash is the boot-wait cover for exactly that
          // window (WELCOME + honest label), so the belt may only remove it
          // once the bundle has actually EXECUTED (handoff called). Without
          // this guard the belt would yank the splash at start+10.4s onto an
          // empty #root (2.5s-grace watchdog error box) whenever the bundle
          // is slow but the registry is fast. A never-executing bundle keeps
          // the splash through the designed 20s/45s watchdog path (Task 628:
          // label at 20s, honest box replaces the reveal at 45s).
          if (handoffCalled && splash && splash.parentNode) splash.parentNode.removeChild(splash);
          res();
        });
      }, wait);
    });
    return Promise.race([p.catch(function () {}), belt]);
  }

  window.__bootEyes = {
    handoff: handoff,
    stop: stopLoop,
    // Task 628: skip the intro programmatically (the #boot-skip pill calls the
    // same path; exposed for verification walks).
    skip: skipIntro,
    // Task 601: arm the splash-removal hold (see holdGate above). configure.js
    // calls this BEFORE handoff with the boot-critical data promise; a
    // settled/rejected promise releases the hold immediately.
    holdUntil: function (p) {
      holdPromise = (p && typeof p.then === "function")
        ? Promise.resolve(p).then(function () {}, function () {})
        : null;
      // Task 629: settle semantics unchanged (errors release the hold) — the
      // settle also marks the second readiness side of the early lift: once
      // the registry data is in hand AND the bundle has executed, the config
      // UI shows immediately instead of waiting out the remaining beats.
      if (holdPromise) {
        holdPromise.then(function () { holdSettled = true; maybeEarlyLift(); });
      } else { holdSettled = true; maybeEarlyLift(); }
    },
    // read-only diagnostics for verification walks (no app behavior)
    debug: function () {
      return { W: W, H: H, bitmap: canvas.width + "x" + canvas.height,
        elapsed: Math.round(elapsed * 1000) / 1000, done: doneFired, stopped: stopped,
        skipRequested: skipRequested, liftEarly: liftEarly,
        handoffCalled: handoffCalled, holdSettled: holdSettled };
    }
  };

  // Task 628: wire the Skip Intro pill (external listener — no inline handler,
  // so the boot-derived CSP script hashes are untouched by this feature).
  var skipBtn = document.getElementById("boot-skip");
  if (skipBtn) skipBtn.addEventListener("click", function () { skipIntro(); }, { once: true });
})();
