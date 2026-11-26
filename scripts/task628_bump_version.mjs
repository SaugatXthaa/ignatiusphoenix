// Task 628 — version bump 1.9.433 → 1.9.434 (package.json + package-lock.json
// both fields + src/index.js const VERSION with the task comment).
import fs from "fs";

const ROOT = "/home/z/my-project/phoenix-analysis";

// 1. src/index.js
let idx = fs.readFileSync(`${ROOT}/src/index.js`, "utf8");
const anchor = `const VERSION = '1.9.433';  // Task 627`;
if (!idx.includes(anchor)) { console.error("ANCHOR NOT FOUND in src/index.js"); process.exit(1); }
const taskComment = `const VERSION = '1.9.434';  // Task 628 (owner, img_5793/5794: "After animation its stuck on black screen for long time and showing this error, fix it properly now" + the Skip Intro order): the boot-flow fix batch — (1) the WELCOME reveal plays at the choreography's OWN 7.55s beat from boot-eyes.js (it used to wait for the bundle's handoff — a bundle still downloading behind a waking Render instance left a DEAD BLACK SCREEN from ~7.1s until the 45s watchdog box, exactly img_5794); (2) MEASURED with the vendored react-dom@18.3.1 (scripts/oneoff_react_wipe_test.mjs): createRoot().render() REMOVES the container's pre-existing children — the Task-601 splash hold was silently defeated past the 10.6s mount cap (the mount wiped the splash and flashed the registry spinner gate); mountPhoenixApp now re-parents the splash to <body> before render so the hold actually holds, and the configure.html watchdog reads splash presence parent-agnostic (splash anywhere = booting/held with a state-aware 20s label; empty root + badges = the same r19 mounted-then-crashed verdict); (3) the 45s escalation now cleanly replaces the resting reveal (welcome + skip hidden, the honest "Still not ready" box + Reload alone); (4) SKIP INTRO: the translucent top-right pill (owner's img_5792 reference, same-to-same style/transparency — rgba(10,10,14,.42) + blur(6px) + hairline border, white 600 label) is wired from boot-eyes.js (external listener, no inline handler, so the boot-derived CSP hashes are untouched): click stops the loop + dissolves the canvas instantly, the reveal+label take over, and the splash lifts through the NORMAL hold-gated fade — never bypassing the no-spinner-flash law; the choreography itself is untouched. Verified in a real browser at iPhone size (local walk): skip at 2s to dashboard, natural 7.55s reveal, 12s registry-dead hold (splash in BODY, app behind, no spinner), 21s pre-mount label, 45s clean box, zero console errors. Battery 29/29.`;
idx = idx.replace(anchor, taskComment);
fs.writeFileSync(`${ROOT}/src/index.js`, idx);

// 2. package.json
const pkgPath = `${ROOT}/package.json`;
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
pkg.version = "1.9.434";
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

// 3. package-lock.json (both fields — also fixes the stale 1.9.408 alignment)
const lockPath = `${ROOT}/package-lock.json`;
const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
lock.version = "1.9.434";
if (lock.packages && lock.packages[""]) lock.packages[""].version = "1.9.434";
fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");

console.log("bumped to 1.9.434");
