#!/usr/bin/env node
// Task 407 — config-UI polish recon probe (Playwright).
// Boots the real server (file SQLite, monitors off), creates an account,
// passes the consent gate, signs in, then:
//   ① screenshots EVERY sidebar tab at desktop 1440x900 + mobile 390x844
//   ② captures console errors / pageerrors / failed requests
//   ③ measures the transfer size of every /public asset on the boot path
// Prints a WIRE/CONSOLE summary; screenshots land in /tmp/render/task407/.
// Run: node scripts/task407_ui_polish_probe.mjs
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";

const PORT = 7700 + (process.pid % 400); // unique per run — a stale server must never answer (r14 law)
const BASE = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = "/tmp/render/task407";
rmSync(SHOT_DIR, { recursive: true, force: true });
mkdirSync(SHOT_DIR, { recursive: true });
rmSync("/tmp/task407_ui.db", { force: true });

const srv = spawn(process.execPath, ["src/index.js"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(PORT),
    SECRET_KEY: "task407-ui-polish-probe",
    DATABASE_URL: "file:///tmp/task407_ui.db",
    PHOENIX_SOURCE_MONITOR: "0",
    CACHE_KEEPER: "off",
    EGRESS_WATCH: "off",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let srvLog = "";
srv.stdout.on("data", (d) => (srvLog += d));
srv.stderr.on("data", (d) => (srvLog += d));

async function waitForHealth() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? " — " + extra : ""}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};

try {
  const up = await waitForHealth();
  if (!up) { console.error("SERVER BOOT FAILED:\n" + srvLog.slice(-3000)); srv.kill("SIGKILL"); process.exit(1); }
  console.log("server up on", PORT);

  // ① create an account via the API the UI itself uses
  const create = await fetch(`${BASE}/api/user`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "task407-probe-pass", config: {} }),
  });
  const created = await create.json().catch(() => ({}));
  const uuid = created.uuid || created?.user?.uuid;
  ok("account created", create.ok && !!uuid, `status ${create.status}`);
  if (!uuid) { console.error("no uuid, aborting. body:", JSON.stringify(created).slice(0, 400), "\nchild log tail:\n" + srvLog.split("\n").slice(-6).join("\n")); srv.kill("SIGKILL"); process.exit(1); }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const wire = new Map(); // url-prefix → {bytes, n}
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  async function newPage(ctx, label) {
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${label}] ${m.text().slice(0, 200)}`); });
    page.on("pageerror", (e) => pageErrors.push(`[${label}] ${String(e.message).slice(0, 200)}`));
    page.on("requestfailed", (r) => failedRequests.push(`[${label}] ${r.url().slice(0, 120)} — ${r.failure()?.errorText}`));
    page.on("response", async (r) => {
      try {
        const u = new URL(r.url());
        if (u.pathname.startsWith("/public/") || u.pathname === "/configure") {
          const headers = r.headers();
          const clen = parseInt(headers["content-length"] || "0", 10);
          const key = u.pathname.replace(/\?.*/, "");
          const prev = wire.get(key) || { bytes: 0, n: 0 };
          prev.bytes += clen; prev.n += 1;
          wire.set(key, prev);
        }
      } catch {}
    });
    return page;
  }

  // ═══ DESKTOP PASS ═══
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await newPage(ctx, "desktop");
  const t0 = Date.now();
  await page.goto(`${BASE}/configure`, { waitUntil: "domcontentloaded", timeout: 30000 });
  // consent gate (exact text — "I DO NOT CONSENT" contains "CONSENT")
  await page.waitForSelector('button:text-is("I CONSENT")', { timeout: 20000 });
  await page.screenshot({ path: `${SHOT_DIR}/d00-consent.png` });
  await page.click('button:text-is("I CONSENT")');
  const tConsent = Date.now() - t0;
  await page.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });
  const tDash = Date.now() - t0;
  await page.screenshot({ path: `${SHOT_DIR}/d01-overview.png` });
  console.log(`timing: consent-gate visible+clicked ${tConsent}ms, dashboard mounted ${tDash}ms`);

  // sign in through the real login modal (topbar icon button, aria-label'd)
  await page.click('[aria-label*="Log in with a saved"]');
  await page.waitForSelector("#login-uuid-input", { timeout: 15000 });
  await page.fill("#login-uuid-input", uuid);
  await page.fill("#login-pw-input", "task407-probe-pass");
  await page.press("#login-pw-input", "Enter");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOT_DIR}/d02-after-login.png` });

  // walk every sidebar tab and screenshot it
  const navLabels = await page.$$eval(".nav-item", (els) => els.map((e) => e.textContent.trim())).catch(() => []);
  console.log("nav tabs:", JSON.stringify(navLabels));
  const safe = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20) || "tab";
  for (let i = 0; i < navLabels.length; i++) {
    const label = navLabels[i];
    try {
      await page.click(`.nav-item:has-text("${label.replace(/"/g, "")}")`);
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${SHOT_DIR}/d${String(i + 3).padStart(2, "0")}-${safe(label)}.png`, fullPage: false });
    } catch (e) {
      console.log(`  (tab click failed: ${label} — ${String(e.message).slice(0, 80)})`);
    }
  }

  // horizontal overflow check on the active tab (desktop should never scroll sideways)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok("desktop: no horizontal overflow on last visited tab", overflow <= 0, `overflow ${overflow}px`);

  // ═══ MOBILE PASS ═══
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mpage = await newPage(mctx, "mobile");
  await mpage.goto(`${BASE}/configure`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await mpage.waitForSelector('button:text-is("I CONSENT")', { timeout: 20000 });
  await mpage.screenshot({ path: `${SHOT_DIR}/m00-consent.png` });
  await mpage.click('button:text-is("I CONSENT")');
  await mpage.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });
  await mpage.screenshot({ path: `${SHOT_DIR}/m01-overview.png` });
  const mnavLabels = await mpage.$$eval(".nav-item", (els) => els.map((e) => e.textContent.trim())).catch(() => []);
  for (const label of ["Sources", "Status", "Account"].filter((l) => mnavLabels.some((n) => n.includes(l)))) {
    try {
      await mpage.click(`.nav-item:has-text("${label}")`);
      await mpage.waitForTimeout(900);
      await mpage.screenshot({ path: `${SHOT_DIR}/m-${safe(label)}.png` });
    } catch {}
  }
  const mOverflow = await mpage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok("mobile: no horizontal overflow on last visited tab", mOverflow <= 0, `overflow ${mOverflow}px`);

  await browser.close();

  // ═══ SUMMARIES ═══
  console.log("\n=== WIRE (content-length, per asset) ===");
  let total = 0;
  for (const [k, v] of [...wire.entries()].sort((a, b) => b[1].bytes - a[1].bytes)) {
    console.log(`  ${(v.bytes / 1024).toFixed(1).padStart(8)} KB  x${v.n}  ${k}`);
    total += v.bytes;
  }
  console.log(`  ${"—".repeat(40)}\n  ${(total / 1024).toFixed(1)} KB total /public transfer observed`);
  console.log("\n=== CONSOLE ERRORS ===", consoleErrors.length ? "" : "none");
  for (const e of consoleErrors.slice(0, 10)) console.log("  " + e);
  console.log("=== PAGE ERRORS ===", pageErrors.length ? "" : "none");
  for (const e of pageErrors.slice(0, 10)) console.log("  " + e);
  console.log("=== FAILED REQUESTS ===", failedRequests.length ? "" : "none");
  for (const e of failedRequests.slice(0, 10)) console.log("  " + e);
  console.log(`\nTASK407 PROBE: ${pass} pass / ${fail} fail — screenshots in ${SHOT_DIR}`);
} finally {
  try { srv.kill("SIGKILL"); } catch {}
}
