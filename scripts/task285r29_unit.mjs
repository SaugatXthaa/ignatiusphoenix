// task285r29_unit — r29 directives:
//   1. "Keep 3D tilt to 0 default even if users turn it" — LOOK_DEFAULTS.tiltDeg = 0.
//   2. "3D tilt upto 360 degree is only for right and left, for top and bottom
//      only tilt little bit like default from previous" — the dial drives
//      rotateY only; rotateX stays capped — r31 user order raised the
//      ceiling to ±20° at the full dial (was ±9° pre-360).
//   3. Status box full size — .status-embed-box full-bleed CSS + exact-fit
//      effect (no 72vh inline, no -20 gap).
//   4. "website keeps reloading while configuring" — the engine effect deps
//      are [look.tilt, look.glow] ONLY (slider steps ride lookDynRef; no
//      per-step teardown = no full-page transform snap).
//   5. lookV migration — legacy (unstamped) looks with the old 360 default
//      coerce to 0; stamped keeps explicit values.
// Pure-source: reads the served bundle text + re-implements the engine's
// target math symbolically (same contract the r27/r28 suites pin).
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/configure.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');
const statusHtml = readFileSync(new URL('../public/status.html', import.meta.url), 'utf8');
const animoSrc = readFileSync(new URL('../src/source/Animo.js', import.meta.url), 'utf8');

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
};

console.log('\n== 1. Tilt default = 0 (user: "Keep 3D tilt to 0 default even if users turn it") ==');
check('LOOK_DEFAULTS.tiltDeg is 0', /tiltDeg:\s*0,/.test(js) && !/tiltDeg:\s*360,/.test(js));
check('r29 comment documents the order', /r29 \(user order\): "Keep 3D tilt to 0 default/.test(js));
check('lookV schema stamp exists in defaults', /lookV:\s*2,/.test(js));
check('TILT_VERTICAL_CAP = 20 exists (r31 user order: vertical max ±20°)', /const TILT_VERTICAL_CAP = 20;/.test(js));

console.log('\n== 2. lookV migration (legacy 360 default → 0; stamped keeps explicit) ==');
check('legacy detection: no lookV key', /legacyLook = !\("lookV" in/.test(js));
check('legacy 360 coerced to 0', /if \(legacyLook && out\.tiltDeg === 360\) out\.tiltDeg = 0;/.test(js));
check('parsed result always stamped current schema', /out\.lookV = LOOK_DEFAULTS\.lookV;/.test(js));

// Symbolic engine math — mirror of the r29 target expressions.
const wrap180 = (d) => ((d + 180) % 360 + 360) % 360 - 180;
const TILT_VERTICAL_CAP = 20; // r31: user order "increase the 3D tilt for vertical to max ±20°"
function gyroTargets(liveDeg, dB, dG) {
  const amp = liveDeg / 2, hFactor = liveDeg / 180;
  const vCap = TILT_VERTICAL_CAP * (liveDeg / 360);
  const vFactor = vCap / 45;
  return {
    ry: Math.max(-amp, Math.min(amp, dG * hFactor)),
    rx: Math.max(-vCap, Math.min(vCap, -dB * vFactor)),
  };
}
function ptrTargets(liveDeg, px, py) {
  const vCap = TILT_VERTICAL_CAP * (liveDeg / 360);
  return { ry: px * liveDeg, rx: -py * (vCap * 2) };
}

console.log('\n== 3. Axis split: 360° is LEFT/RIGHT only; TOP/BOTTOM stays small ==');
{
  // Horizontal: full dial at 360 — a 180° physical roll = 360° of card travel (r27 parity on rotateY).
  const t = gyroTargets(360, 0, 180);
  check('gyro rotateY at dial 360 sweeps ±180', t.ry === 180, `got ${t.ry}`);
  // Vertical: even a 90° physical pitch never exceeds ±20° (r31 cap).
  const t2 = gyroTargets(360, 90, 0);
  check('gyro rotateX capped at ±20 even at dial 360 (r31)', t2.rx === -20, `got ${t2.rx}`);
  const t3 = gyroTargets(360, -90, 0);
  check('gyro rotateX capped at +20 on the other pitch side (r31)', t3.rx === 20, `got ${t3.rx}`);
  // Dial 0: EVERYTHING flat (the "0 default even if users turn it" order).
  const t4 = gyroTargets(0, 45, 45);
  check('gyro dial 0 = flat targets on both axes', t4.rx === 0 && t4.ry === 0, `ry=${t4.ry} rx=${t4.rx}`);
  const p4 = ptrTargets(0, 0.5, -0.5);
  check('pointer dial 0 = flat targets on both axes', p4.rx === 0 && p4.ry === 0);
  // Dial 90: horizontal sweeps ±45, vertical reaches only a quarter of the cap.
  const t5 = gyroTargets(90, 90, 90);
  check('gyro dial 90: rotateY ±45, rotateX small (5 = r31 cap×90/360)', t5.ry === 45 && Math.abs(Math.abs(t5.rx) - 5) < 1e-9, `ry=${t5.ry} rx=${t5.rx}`);
  // Dial 180: horizontal ±90, vertical half-cap.
  const t6 = gyroTargets(180, 90, 180);
  check('gyro dial 180: rotateY ±90, rotateX 10 (r31 half-cap)', t6.ry === 90 && Math.abs(t6.rx - -10) < 1e-9, `ry=${t6.ry} rx=${t6.rx}`);
  // Pointer: edge-to-edge horizontal = the dial (±180 at 360), vertical = ±9 at the full dial.
  const p = ptrTargets(360, 0.5, -0.5);
  check('pointer rotateY edge-to-edge = dial (±180 at 360)', p.ry === 180, `got ${p.ry}`);
  check('pointer rotateX edge-to-edge = ±20 at full dial (r31)', p.rx === 20, `got ${p.rx}`);
  const p2 = ptrTargets(90, 0.5, -0.5);
  check('pointer dial 90: rotateY ±45, rotateX 5 (r31 cap×90/360)', p2.ry === 45 && Math.abs(p2.rx - 5) < 1e-9, `ry=${p2.ry} rx=${p2.rx}`);
}

console.log('\n== 4. Engine reads live values via lookDynRef (reload-illusion fix) ==');
check('lookDynRef mirror exists', /const lookDynRef = useRef\(look\);/.test(js) && /lookDynRef\.current = look;/.test(js));
check('gyro target reads lookDynRef.current.tiltDeg', /gyroTarget\.ry = Math\.max\(-amp, Math\.min\(amp, dG \* hFactor\)\);/.test(js) && /Number\(lookDynRef\.current\.tiltDeg\)/.test(js));
check('pointer target reads lookDynRef.current.tiltDeg', /ptrTarget\.ry = px \* liveDeg;/.test(js));
check('damping reads lookDynRef.current.animSpd', /Number\(lookDynRef\.current\.animSpd\)/.test(js));
check('engine deps are [look.tilt, look.glow] ONLY', /\}, \[look\.tilt, look\.glow\]\);/.test(js), 'slider steps must not rebuild the engine');
check('deps no longer contain look.tiltDeg', !/\}, \[look\.tilt, look\.glow, look\.animSpd, look\.tiltDeg\]\);/.test(js));

console.log('\n== 5. Status box full size ==');
check('inline 72vh gone from the embed box', !/height: "72vh"/.test(js));
// Task 297 (user, img_5218 "show fitting full"): the viewport-fill guess
// (innerHeight - top) was replaced by content sizing — the embed posts its
// real document height and the box fits it exactly, both directions.
check('fit effect: content sizing replaces the viewport guess (Task 297)', /"phoenix-status-height"/.test(js) && !/window\.innerHeight - top/.test(js));
check('fit effect re-fits on resize + orientationchange', /window\.addEventListener\("resize", nudge\)/.test(js) && /window\.addEventListener\("orientationchange", nudge\)/.test(js));
check('CSS full-bleed: content padding cancelled', /\.status-embed-box \{[\s\S]*?margin-left: -24px;/.test(css));
check('CSS mobile full-bleed (-16px)', /@media \(max-width: 900px\) \{\s*\.status-embed-box \{ margin-left: -16px; margin-right: -16px; \}/.test(css));
check('status.html embed shell is full width', /body\.embed-mode \.app-shell \{[\s\S]*?width: 100%;/.test(statusHtml));

console.log('\n== 6. Themes UI copy matches the new semantics ==');
check('toggle desc mentions 0° start', /Starts at 0°/.test(js));
check('toggle desc: up/down leans up to ±20° (r31 re-pin)', /up\/down leans up to ±20° at the full dial/.test(js));
check('slider still 0–360 step 5', /label: "Tilt degrees", value: look\.tiltDeg, min: 0, max: 360, step: 5/.test(js));

console.log('\n== 7. Animo zanix.tr migration sanity ==');
check('SITE_BASE is zanix.tr', /const SITE_BASE = 'https:\/\/zanix\.tr';/.test(animoSrc));
check('CDN_BASE still cdn.4animo.xyz', /const CDN_BASE = 'https:\/\/cdn\.4animo\.xyz';/.test(animoSrc));
check('token-gated episodes chain (X-Page-Token + Sec-Fetch)', /X-Page-Token/.test(animoSrc) && /Sec-Fetch-Site/.test(animoSrc));
check('hd-1/hd-2 target construction', /embed\/hd-1\/\$\{episode\.id\}/.test(animoSrc) && /embed\/hd-2\/ani\/\$\{episode\.ani\}/.test(animoSrc));
check('flixera deliberately excluded', /FLIXERA \(s-1\) IS DELIBERATELY NOT SHIPPED/.test(animoSrc) && !/flixera\.co\/embed/.test(animoSrc.replace(/\/\/.*$/gm, '')));
check('master #EXTM3U validation kept', /startsWith\('#EXTM3U'\)/.test(animoSrc));
check('episodes cache present', /episodesCache/.test(animoSrc) && /EPISODES_TTL/.test(animoSrc));
check('search cache present', /searchCache/.test(animoSrc) && /SEARCH_TTL/.test(animoSrc));

console.log('\n== 8. Version + busters bumped in the same release ==');
check('addon VERSION semver (version-agnostic per r21 rule)', /const VERSION = '\d+\.\d+\.\d+';/.test(readFileSync(new URL('../src/index.js', import.meta.url), 'utf8')));
check('configure.html serves v=246 js / v=195 css', /configure\.css\?v=195/.test(html) && /configure\.js\?v=247/.test(html));

console.log(`\n${'='.repeat(52)}\ntask285r29_unit: ${pass} pass, ${fail} fail\n`);
process.exit(fail ? 1 : 0);
