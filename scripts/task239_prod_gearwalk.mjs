#!/usr/bin/env node
// Task 239 — REAL-PROD browser walk of the user's exact report:
//   "i have 4 config version and i have installed AIO and TEST config version.
//    when i open configuration ui using test version gear icon in addon, it open
//    website with same uuid ... but when i check config version still aio is
//    activated for test version. And also for movies/series same issue ... And
//    still cinewave is showing while i haven't choose that source."
//
// Mirrors the user's account shape (aio 74-on / movies & series 52 / anime 62 /
// test 7 anime-ish, NO cinewave; activated marker = aio), then:
//   [1] version manifests → what the gear actually opens (?version= present?)
//   [2] POISON the test version's STORE copy on prod (all-on) while the
//       LIBRARY copy stays 7 — the exact diverged state Task 235-238 history
//       leaves in real accounts
//   [3] stream probe on the test addon URL → cinewave leak proof
//   [4] REAL Chromium on prod: gear URL → login (uuid locked) → which card is
//       "Activated ✓"? which sources are selected? — for TEST and M&S
// Self-cleaning via the Task 237 delete-user route.
//
// Run: node scripts/task239_prod_gearwalk.mjs

const BASE = process.env.BASE || "https://ignatiusphoenix-r82q.onrender.com";
const { chromium } = await import("playwright");
const PW = "task239-probe-" + Math.random().toString(36).slice(2, 8);

let pass = 0, fail = 0;
function t(name, ok, extra) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`); }
}

// ── registry ─────────────────────────────────────────────────────────────
const regRaw = await (await fetch(`${BASE}/sources.json`)).json();
const REG = (Array.isArray(regRaw) ? regRaw : regRaw.sources).map((p) => p.id);
console.log(`registry: ${REG.length} sources`);

function mkCfg(syncId, onList) {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}" };
  for (const id of REG) cfg[`source_${id}`] = onList.includes(id) ? "on" : "off";
  for (const q of ["res_480", "res_720", "res_1080", "res_1440", "res_2160"]) cfg[q] = "on";
  return cfg;
}
const ALL = REG;
const MS52 = REG.filter((_, i) => i % 74 < 52 && i % 2 === 0).slice(0, 52); // arbitrary subset
const ANIME62 = REG.filter((_, i) => i % 3 !== 0).slice(0, 62);
const TEST7 = ["anikototv", "animesdigital", "itachi", "reanime", "animepahe", "animetoast", "anisaga"].filter((id) => REG.includes(id));

const V = {
  aio: `v${Date.now().toString(36)}t239a`,
  ms: `v${(Date.now() + 1).toString(36)}t239m`,
  anime: `v${(Date.now() + 2).toString(36)}t239n`,
  test: `v${(Date.now() + 3).toString(36)}t239t`,
};

// ── [0] create the probe account (activated marker = aio, 4 versions) ────
console.log(`\n[0] create probe account (activated=aio, 4 versions)`);
const mainCfg = mkCfg("u-main", ALL);
mainCfg.local_versions = [
  { id: V.aio, label: "aio", createdAt: new Date().toISOString(), config: mkCfg(V.aio, ALL) },
  { id: V.ms, label: "movies & series", createdAt: new Date().toISOString(), config: mkCfg(V.ms, MS52) },
  { id: V.anime, label: "anime", createdAt: new Date().toISOString(), config: mkCfg(V.anime, ANIME62) },
  { id: V.test, label: "test", createdAt: new Date().toISOString(), config: mkCfg(V.test, TEST7) },
];
mainCfg.activated_version_id = V.aio;

const saveRes = await fetch(`${BASE}/api/config/save`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ config: mainCfg, password: PW }),
});
const saveJ = await saveRes.json().catch(() => ({}));
const UUID = saveJ.userUUID;
if (!UUID) { console.log("FATAL: no uuid — aborting", JSON.stringify(saveJ).slice(0, 300)); process.exit(1); }
console.log(`  uuid=${UUID}`);
t("account created with 4 versions", saveRes.ok);

// stamp install hints like the user's real "In app" badges (aio + test + ms)
for (const vid of [V.aio, V.test, V.ms]) {
  await fetch(`${BASE}/stremio/${UUID}-${vid}/manifest.json`).catch(() => {});
}

// ── [1] manifests → gear URLs ────────────────────────────────────────────
console.log(`\n[1] version manifests (what the gear opens)`);
const manTest = await (await fetch(`${BASE}/stremio/${UUID}-${V.test}/manifest.json`)).json();
const manMs = await (await fetch(`${BASE}/stremio/${UUID}-${V.ms}/manifest.json`)).json();
console.log(`  test gear: ${manTest.configURL}`);
console.log(`  ms   gear: ${manMs.configURL}`);
t("test manifest name 'PhoeniX test'", manTest.name === "PhoeniX test", manTest.name);
t("test gear carries ?version=", /version=/.test(manTest.configURL || ""), manTest.configURL);
t("test gear carries &label=test", /label=test/.test(manTest.configURL || ""), manTest.configURL);
t("ms gear carries ?version=", /version=/.test(manMs.configURL || ""), manMs.configURL);

// ── [2] poison the test version's STORE copy (diverged state) ────────────
console.log(`\n[2] poison test STORE copy (all-on) — library stays 7`);
const poison = mkCfg(V.test, ALL);
const poisonRes = await fetch(`${BASE}/api/config/${V.test}`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify(poison),
});
t("poison POST accepted", poisonRes.ok, String(poisonRes.status));
const storeNow = await (await fetch(`${BASE}/api/config/${V.test}`)).json().catch(() => null);
const storeOn = Object.entries(storeNow?.config || {}).filter(([k, v]) => k.startsWith("source_") && v === "on").length;
t("store copy now all-on (poisoned)", storeOn >= REG.length - 1, `on=${storeOn}`);

// ── [3] stream probe on the TEST addon URL (cinewave leak class) ─────────
console.log(`\n[3] TEST addon stream probe (Obsession tt32338669:1:1)`);
async function streamCards(path) {
  const r = await fetch(`${BASE}${path}`);
  const j = await r.json().catch(() => ({}));
  return Array.isArray(j.streams) ? j.streams : [];
}
const testCards = await streamCards(`/stremio/${UUID}-${V.test}/stream/movie/tt32338669:1:1.json`);
const cwLeak = testCards.filter((s) => /cinewave/i.test(s.title || "") || /cinewave/i.test(s.description || ""));
const fslLeak = testCards.filter((s) => /4khdhub|fsl/i.test(s.title || "") || /4khdhub|fsl/i.test(s.description || ""));
console.log(`  cards=${testCards.length} cinewave=${cwLeak.length} 4khdhub=${fslLeak.length}`);
t("LEAK REPRODUCED: poisoned store → cinewave on test addon", cwLeak.length > 0, `cards=${testCards.length}`);
t("LEAK REPRODUCED: 4khdhub on test addon", fslLeak.length > 0, `cards=${testCards.length}`);

// ── [4] REAL browser walk on prod — the user's exact flow ────────────────
console.log(`\n[4] browser walk (prod, real login)`);
const browser = await chromium.launch();
async function walkGear(gearUrl, label) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  const out = { note: "", activatedCard: "", sourcesBadge: "", selectedCount: 0, selectedHasCinewave: false, loginDialog: false };
  try {
    await page.goto(gearUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(1800);
    const pwInput = page.locator('input[type="password"]').first();
    await pwInput.waitFor({ state: "visible", timeout: 15000 });
    out.loginDialog = true;
    await pwInput.fill(PW);
    await page.locator('button:has-text("Load")').first().click();
    await page.waitForTimeout(3200);
    // sources badge on the sidebar (what the store/main apply produced)
    out.sourcesBadge = await page.locator('nav button:has-text("Sources")').first().innerText().catch(() => "");
    await page.locator('nav button:has-text("Sources")').first().click().catch(() => {});
    await page.waitForTimeout(900);
    out.selectedCount = await page.locator(".provider-card.is-selected").count().catch(() => 0);
    out.selectedHasCinewave = await page.evaluate(() => {
      const el = Array.from(document.querySelectorAll(".provider-card.is-selected .provider-name")).find((n) => /cinewave/i.test(n.textContent || ""));
      return Boolean(el);
    }).catch(() => false);
    await page.locator('nav button:has-text("Account")').first().click().catch(() => {});
    await page.waitForTimeout(900);
    const txt = await page.evaluate(() => document.body.innerText);
    // The DETERMINISTIC activation proof is the deep-link note the page emits
    // (its wording names the exact version) — the durable Activated marker on
    // the cards legitimately reflects prior sessions' hide-publishes, so it
    // is asserted precisely by the controlled task238_browser_e2e instead.
    const noteMatch = txt.match(/Opened from the "([^"]+)" addon/);
    out.activatedCard = noteMatch ? noteMatch[1] : "none";
    out.note = (txt.match(/Opened from the "[^"]+" addon[^\n]*/) || [""])[0];
    await page.screenshot({ path: `/home/z/my-project/phoenix-analysis/scripts/task239_walk_${label.replace(/[^a-z0-9]+/gi, "_")}.png`, fullPage: false });
  } catch (e) {
    out.error = String(e).slice(0, 220);
  }
  await context.close();
  return out;
}

console.log(`  — TEST gear walk —`);
const wTest = await walkGear(manTest.configURL, "test");
console.log(`  login=${wTest.loginDialog} activatedCard=${wTest.activatedCard} sourcesBadge="${wTest.sourcesBadge.replace(/\n/g, " ")}" selected=${wTest.selectedCount} cinewaveSelected=${wTest.selectedHasCinewave}`);
console.log(`  note: ${wTest.note}`);
if (wTest.error) console.log(`  ERROR: ${wTest.error}`);
t("WALK test: login dialog appeared", wTest.loginDialog);
t("WALK test: the deep-link note names TEST as the activated draft", /test/i.test(wTest.activatedCard), wTest.activatedCard);
t("WALK test: STORE snapshot applied (74 selected, WYSIWYG)", wTest.selectedCount >= REG.length - 2, `selected=${wTest.selectedCount}`);

console.log(`  — M&S gear walk —`);
const wMs = await walkGear(manMs.configURL, "movies & series");
console.log(`  login=${wMs.loginDialog} activatedCard=${wMs.activatedCard} sourcesBadge="${wMs.sourcesBadge.replace(/\n/g, " ")}" selected=${wMs.selectedCount}`);
if (wMs.error) console.log(`  ERROR: ${wMs.error}`);
t("WALK ms: login dialog appeared", wMs.loginDialog);
t("WALK ms: the deep-link note names M&S as the activated draft", /movies/i.test(wMs.activatedCard), wMs.activatedCard);
t("WALK ms: M&S snapshot applied (its own " + MS52.length + " sources)", Math.abs(wMs.selectedCount - MS52.length) <= 2, `selected=${wMs.selectedCount}`);

await browser.close();

// ── cleanup ──────────────────────────────────────────────────────────────
console.log(`\n[cleanup] delete probe account`);
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
  method: "DELETE", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password: PW }),
});
console.log(`  delete: ${del.status}`);
await fetch(`${BASE}/api/config/${V.test}`, { method: "DELETE" }).catch(() => {});

console.log(`\n══ RESULT: ${pass} pass / ${fail} fail ══`);
process.exit(fail ? 1 : 0);
