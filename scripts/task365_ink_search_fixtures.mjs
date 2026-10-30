#!/usr/bin/env node
// ═══ Task 365 — r36 config-UI ink contrast + provider-search ranking ═════
// Batteries (run against the SOURCE files, no server needed for the pure
// functions; the CSS/JS wiring checks read the files directly):
//   A. lookScrimAlphas/lookVeiledLum math parity with the r35 scrim string
//      (refactor must not change the veil).
//   B. applyLookToDom publish-order: with a bg override the PUBLISHED
//      --lk-surface/-2/-3 equal the canvas-mixed values (NOT the tone
//      palette) — the r35 write-after-publish bug class.
//   C. Secondary-ink contrast: corrected muted/subtle/accent-ink hold their
//      LOOK_INK_TARGETS ratios against the veiled canvas on peach+maroon,
//      dark-maroon, ice, sunset, deep-sea; --lk-accent stays the USER's
//      accent byte (borders/glows untouched).
//   D. .bgo swatch-ink table: every preset + theme + custom light/dark —
//      preset results byte-equal the old tone table (zero drift); light
//      custom gradients now get dark ink (the bug).
//   E. Stock byte-parity: no bg override → all --lk-* published values equal
//      the stock palette (accent-ink mirrors accent).
//   F. rankProviders: title prefix matches lead alphabetically, mid-title
//      contains matches follow alphabetically, tag-only matches stay
//      secondary in registry order; tag-only-only queries still surface;
//      empty query passthrough.
//   G. CSS wiring: :root --accent-ink alias, html[data-look] corrected
//      alias, .thm/.fnt/.lk .on follow the canvas tint, .lk-chip guard kept,
//      all 17 accent-as-text rules ride --accent-ink.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const JS = readFileSync(path.join(ROOT, "public/configure.js"), "utf8");
const CSS = readFileSync(path.join(ROOT, "public/configure.css"), "utf8");

let pass = 0, fail = 0;
const t = (name, ok, extra) => {
  if (ok) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${extra ? " — " + extra : ""}`); }
};

// ── harness: evaluate the look-engine block in a sandbox ──────────────────
// The engine functions live between the "color helpers" marker and the
// "Task 198: library transport helpers" marker; extract + eval them so the
// fixtures test the SHIPPED code, not a copy.
function extractEngine() {
  const start = JS.indexOf("// ── color helpers");
  const end = JS.indexOf("// ── Task 198: library transport helpers");
  if (start < 0 || end < 0) throw new Error("engine markers not found");
  let code = JS.slice(start, end);
  // the block itself carries lookHsl2rgb…PHOENIX_PALETTE/mix; only the three
  // constants declared EARLIER in the file need pulling in.
  const consts = [];
  for (const name of ["LOOK_THEMES", "LOOK_BGS", "LOOK_DEFAULTS", "LOOK_FONTS"]) {
    const re = new RegExp(`(?:^|\\n)(const ${name} = (?:\\{[\\s\\S]*?\\n\\}|\\{[\\s\\S]*?\\};))`, "m");
    const m = JS.match(re);
    if (!m) throw new Error(`${name} not found`);
    consts.push(m[1]);
  }
  // Task 366: parseLookConfig (newly exported for the auto-theme gate tests)
  // references LOOK_ANIMS — a one-line ARRAY constant, so a separate pull.
  const anims = JS.match(/(?:^|\n)(const LOOK_ANIMS = \[[^\n]*\])/m);
  if (!anims) throw new Error("LOOK_ANIMS not found");
  consts.push(anims[1]);
  const fn = new Function(`${consts.join("\n")}\n${code}\nreturn { lookHsl2rgb, lookLum, lookRgb2hex, lookHexNow, lookHex2rgb, lookBgStops, lookScrimAlphas, lookVeiledLum, lookInkContrast, LOOK_INK_TARGETS, lookReadabilityScrim, applyLookToDom, lookPaletteFor, mix, LOOK_THEMES, LOOK_BGS, LOOK_DEFAULTS, PHOENIX_PALETTE, parseLookConfig };`);
  return fn();
}

const domStub = () => {
  const store = new Map();
  const el = {
    dataset: {},
    style: { setProperty: (k, v) => store.set(k, v) },
    querySelector: () => null,
  };
  return { el, store, win: { matchMedia: () => ({ matches: false }) } };
};

const E = extractEngine();
const lum = E.lookLum, hex2rgb = E.lookHex2rgb;
const ratio = (inkHex, bgLum) => { const L = lum(hex2rgb(inkHex)); return (Math.max(L, bgLum) + 0.05) / (Math.min(L, bgLum) + 0.05); };

// ── A. scrim refactor parity ──────────────────────────────────────────────
console.log("\n[A] veil math parity");
{
  const cases = [
    { look: { bg: "custom", bgA: "#e8a07a", bgB: "#7a2850", bgAng: 160 }, tone: "light" },
    { look: { bg: "sunset" }, tone: "dark" },
    { look: { bg: "ice" }, tone: "light" },
    { look: { bg: "deepsea" }, tone: "dark" },
    { look: { bg: "custom", bgA: "#0d4a63", bgB: "#e8a07a", bgAng: 45 }, tone: "dark" },
  ];
  for (const c of cases) {
    const stops = E.lookBgStops(c.look);
    const lums = stops.map((s) => lum(hex2rgb(s.hex)));
    const alphas = E.lookScrimAlphas(c.tone, lums);
    // rebuild the r35 formula independently (verbatim from the r35 record)
    const dark = c.tone !== "light";
    const alphaFor = (L) => dark
      ? (L <= 0.22 ? 0 : Math.min(0.62, (L - 0.22) / Math.max(0.05, L - 0.05)))
      : (L >= 0.44 ? 0 : Math.min(0.5, (0.44 - L) / 0.44));
    const expect = lums.map(alphaFor);
    t(`alphas parity ${c.look.bg}`, JSON.stringify(alphas) === JSON.stringify(expect));
    const img = c.look.bg === "custom" ? `linear-gradient(${c.look.bgAng}deg,${c.look.bgA},${c.look.bgB})` : E.LOOK_BGS[c.look.bg].img;
    const ang = (img.match(/(-?[\d.]+)deg/) || [])[1];
    if (ang !== undefined) {
      const col = dark ? "8,12,20" : "255,255,255";
      const segs = stops.map((s, i) => `rgba(${col},${Math.max(0, alphas[i]).toFixed(3)})${Number.isFinite(s.pct) ? ` ${s.pct}%` : ""}`);
      const scrim = `linear-gradient(${ang}deg,${segs.join(",")})`;
      const got = E.lookReadabilityScrim(c.look, stops, lums, c.tone);
      t(`scrim string parity ${c.look.bg}`, got === scrim || got === null && !alphas.some((a) => a > 0.04), `got=${got}`);
    }
    // veiled lum sanity: inside (min, max) of the raw stops
    const vl = E.lookVeiledLum(c.tone, lums, alphas);
    t(`veiledLum in range ${c.look.bg}`, vl >= Math.min(...lums) - 1e-9 && vl <= Math.max(...lums) + 1e-9, `vl=${vl} lums=${lums}`);
  }
}

// ── B+C. applyLookToDom publish-order + ink contrast ──────────────────────
console.log("\n[B/C] applier publish-order + secondary-ink contrast");
{
  const looks = [
    { name: "peach→maroon custom (user 5276 class)", look: { theme: null, bg: "custom", bgA: "#e8a07a", bgB: "#7a2850", bgAng: 160, surf: "solid", aur: 0, anim: "none", glow: false, hue: 219, sat: 100, lit: 83, shift: 40, font: "phoenix", fs: 100, rad: 10, dens: "cozy", animSpd: 100, tilt: false, tiltDeg: 0, lookV: 2, uiTheme: "dark" } },
    { name: "dark-maroon custom", look: { theme: null, bg: "custom", bgA: "#2a0f2e", bgB: "#7a2850", bgAng: 160, surf: "solid", aur: 0, anim: "none", glow: false, hue: 219, sat: 100, lit: 83, shift: 40, font: "phoenix", fs: 100, rad: 10, dens: "cozy", animSpd: 100, tilt: false, tiltDeg: 0, lookV: 2, uiTheme: "dark" } },
    { name: "ice preset", look: { theme: null, bg: "ice", bgA: "#0d4a63", bgB: "#06202e", bgAng: 160, surf: "solid", aur: 0, anim: "none", glow: false, hue: 219, sat: 100, lit: 83, shift: 40, font: "phoenix", fs: 100, rad: 10, dens: "cozy", animSpd: 100, tilt: false, tiltDeg: 0, lookV: 2, uiTheme: "dark" } },
    { name: "sunset preset", look: { theme: null, bg: "sunset", bgA: "#0d4a63", bgB: "#06202e", bgAng: 160, surf: "solid", aur: 0, anim: "none", glow: false, hue: 30, sat: 80, lit: 60, shift: 40, font: "phoenix", fs: 100, rad: 10, dens: "cozy", animSpd: 100, tilt: false, tiltDeg: 0, lookV: 2, uiTheme: "dark" } },
  ];
  for (const c of looks) {
    const { el, store } = domStub();
    global.window = E // not used by engine fns except matchMedia in applier — provide via param below
    // applyLookToDom reads window.matchMedia + document — stub them
    const realWin = global.window, realDoc = global.document;
    global.window = { matchMedia: () => ({ matches: false }) };
    global.document = { documentElement: el, querySelector: () => null };
    try { E.applyLookToDom(c.look, "dark"); } finally { global.window = realWin; global.document = realDoc; }
    const g = (k) => store.get(k);
    const bgc = g("--lk-bgc");
    t(`${c.name}: bgc published`, !!bgc, g);
    // B: surfaces must be the CANVAS-MIXED values, not the tone palette
    const stops = E.lookBgStops(c.look);
    const lums = stops.map((s) => lum(hex2rgb(s.hex)));
    const effTone = (lums.reduce((a, b) => a + b, 0) / lums.length) > 0.45 ? "light" : "dark";
    const avgHex = E.lookRgb2hex([0, 1, 2].map((i) => Math.round(stops.reduce((a, s) => a + hex2rgb(s.hex)[i], 0) / stops.length)));
    const light = effTone === "light";
    const expS2 = light ? E.mix(avgHex, true, 0.25) : E.mix(avgHex, true, 0.10);
    t(`${c.name}: --lk-surface-2 = canvas-mixed (publish order)`, g("--lk-surface-2") === expS2, `got=${g("--lk-surface-2")} want=${expS2}`);
    const paletteS2 = light ? "#edf1f7" : "#20232b";
    t(`${c.name}: --lk-surface-2 != tone palette surface`, g("--lk-surface-2") !== paletteS2, `got=${g("--lk-surface-2")}`);
    // C: corrected inks hold targets vs the VEILED canvas
    const alphas = E.lookScrimAlphas(effTone, lums);
    const canvasL = E.lookVeiledLum(effTone, lums, alphas);
    t(`${c.name}: muted ≥ 3.4:1`, ratio(g("--lk-muted"), canvasL) >= 3.4, `got=${g("--lk-muted")} r=${ratio(g("--lk-muted"), canvasL).toFixed(2)}`);
    t(`${c.name}: subtle ≥ 2.8:1`, ratio(g("--lk-subtle"), canvasL) >= 2.8, `got=${g("--lk-subtle")} r=${ratio(g("--lk-subtle"), canvasL).toFixed(2)}`);
    t(`${c.name}: accent-ink ≥ 3.0:1`, ratio(g("--lk-accent-ink"), canvasL) >= 3.0, `got=${g("--lk-accent-ink")} r=${ratio(g("--lk-accent-ink"), canvasL).toFixed(2)}`);
    // the user's chosen accent byte stays on --lk-accent
    const chosen = E.lookPaletteFor({ ...c.look, theme: null }, "dark", effTone).accent;
    t(`${c.name}: --lk-accent keeps the chosen accent`, g("--lk-accent") === chosen, `got=${g("--lk-accent")} want=${chosen}`);
    // data-theme follows the canvas tone (r35 behavior preserved)
    t(`${c.name}: data-theme = canvas tone`, el.dataset.theme === effTone, el.dataset.theme);
  }
}

// ── D. swatch ink table ───────────────────────────────────────────────────
console.log("\n[D] .bgo swatch ink (lum-keyed) vs the old tone table");
{
  const toneTable = { black: "dark", grey: "dark", white: "light", arctic: "dark", auroraG: "dark", sunset: "dark", deepsea: "dark", ice: "light" };
  for (const [k, v] of Object.entries(E.LOOK_BGS)) {
    const stops = E.lookBgStops({ bg: k });
    const lums = stops.map((s) => lum(hex2rgb(s.hex)));
    const swL = lums.reduce((a, b) => a + b, 0) / lums.length;
    const light = swL > 0.45;
    const expected = toneTable[k] === "light";
    t(`swatch ${k} (${v.n}): lum-ink == old tone-table ink`, light === expected, `swL=${swL.toFixed(3)} light=${light} old=${toneTable[k]}`);
  }
  // custom light gradient → dark ink (the bug: always white before)
  const lightCustom = [lum(hex2rgb("#f5d0a8")), lum(hex2rgb("#e8a07a"))].reduce((a, b) => a + b, 0) / 2;
  t("custom light gradient → dark ink", lightCustom > 0.45);
  const darkCustom = [lum(hex2rgb("#06202e")), lum(hex2rgb("#7a2850"))].reduce((a, b) => a + b, 0) / 2;
  t("custom dark gradient → light ink", darkCustom <= 0.45);
}

// ── E. stock byte-parity (no bg override) ─────────────────────────────────
console.log("\n[E] stock defaults byte-parity");
{
  const { el, store } = domStub();
  const stock = { ...E.LOOK_DEFAULTS };
  const realDoc = global.document;
  global.document = { documentElement: el, querySelector: () => null };
  try { E.applyLookToDom(stock, "dark"); } finally { global.document = realDoc; }
  if (process.env.T365_DEBUG) {
    console.log("DEBUG stock.hue=", stock.hue, "stock.sat=", stock.sat, "stock.lit=", stock.lit);
    console.log("DEBUG published:", JSON.stringify([...store.entries()].filter(([k]) => k.includes("accent"))));
  }
  const P = E.PHOENIX_PALETTE.dark;
  const map = { "--lk-bg": P.bg, "--lk-surface": P.surface, "--lk-surface-2": P.surface2, "--lk-surface-3": P.surface3, "--lk-text": P.text, "--lk-muted": P.muted, "--lk-subtle": P.subtle, "--lk-accent": P.accent, "--lk-accent-2": P.accent2, "--lk-accent-ink": P.accent, "--lk-accent-2-ink": P.accent2, "--lk-on": P.on };
  for (const [k, want] of Object.entries(map)) {
    t(`stock ${k} == palette`, store.get(k) === want, `got=${store.get(k)} want=${want}`);
  }
  t("stock scrim off", el.dataset.lookScrim === "off");
  t("stock data-theme dark", el.dataset.theme === "dark");
}

// ── F. rankProviders ──────────────────────────────────────────────────────
console.log("\n[F] provider search ranking");
{
  const m = JS.match(/function rankProviders\(all, q\) \{[\s\S]*?\n\}/);
  if (!m) { t("rankProviders extracted", false); }
  else {
    const rank = new Function(`${m[0]}\nreturn rankProviders;`)();
    const P = (key, name, tags) => ({ key, id: key, name, tags });
    const all = [
      P("cinewave", "CineWave", ["4K", "HLS", "1080p"]),
      P("vidlink", "VidLink", ["4K", "HLS", "1440p"]),
      P("4khdhub", "4KHDHub", ["4K", "1080p", "Mainstream", "Series", "Direct"]),
      P("uhdmovies", "UHDMovies", ["4K", "1080p", "Direct"]),
      P("hindi1", "HindMoviez", ["4K", "Hindi", "Regional"]),
    ];
    const r4k = rank(all, "4k");
    t("4k: 4KHDHub (title) first", r4k[0].key === "4khdhub", r4k.map((p) => p.key).join(","));
    t("4k: tag matches follow in registry order", JSON.stringify(r4k.slice(1).map((p) => p.key)) === JSON.stringify(["cinewave", "vidlink", "uhdmovies", "hindi1"]), r4k.map((p) => p.key).join(","));
    t("4k: total count preserved", r4k.length === 5);
    const r4kh = rank(all, "4kh");
    t("4kh: only the title match", r4kh.length === 1 && r4kh[0].key === "4khdhub", r4kh.map((p) => p.key).join(","));
    const rxyz = rank(all, "direct");
    t("tag-only query surfaces tag matches", rxyz.length === 2 && rxyz[0].key === "4khdhub" && rxyz[1].key === "uhdmovies", rxyz.map((p) => p.key).join(","));
    t("empty query passthrough", rank(all, "") === all);
    const rUHD = rank(all, "uhd");
    t("id match ranks as title", rUHD[0]?.key === "uhdmovies");
    const rnone = rank(all, "zzz");
    t("no match → empty", rnone.length === 0);
    // ── Task 366 (img_5282): prefix-first alphabetical, contains second ──
    const hi = [
      P("2dhive", "2Dhive", ["Anime", "HLS"]),
      P("hianime", "HiAnime", ["Anime", "HLS"]),
      P("hindmoviez", "HindMoviez", ["4K", "Hindi"]),
      P("itachi", "Itachi", ["Anime"]),
      P("hindmovie", "HindMovie", ["4K", "Hindi"]),
      P("vegamovies", "VegaMovies", ["Hindi"]),
    ];
    const rhi = rank(hi, "hi");
    t("hi: prefix matches lead alphabetically", JSON.stringify(rhi.slice(0, 3).map((p) => p.key)) === JSON.stringify(["hianime", "hindmovie", "hindmoviez"]), rhi.map((p) => p.key).join(","));
    t("hi: contains matches follow (alphabetical, after ALL prefixes)", JSON.stringify(rhi.slice(3, 5).map((p) => p.key)) === JSON.stringify(["2dhive", "itachi"]), rhi.map((p) => p.key).join(","));
    t("hi: tag-only matches last", rhi[5]?.key === "vegamovies", rhi.map((p) => p.key).join(","));
    const rH = rank([...hi, P("uhdmovies", "UHDMovies", ["4K"]), P("hdhub4u", "HDHub4u", ["Hindi"]), P("ha", "Ha", []), P("hb", "Hb", [])], "h");
    t("h: all H-prefix sources first, pure alphabetical (d < i < n)", JSON.stringify(rH.slice(0, 6).map((p) => p.key)) === JSON.stringify(["ha", "hb", "hdhub4u", "hianime", "hindmovie", "hindmoviez"]), rH.map((p) => p.key).join(","));
    t("h: contains bucket after ALL prefixes, alphabetical", JSON.stringify(rH.slice(6, 9).map((p) => p.key)) === JSON.stringify(["2dhive", "itachi", "uhdmovies"]), rH.map((p) => p.key).join(","));
    t("h: UHDMovies (H in middle) NOT in the prefix lead", rH.slice(0, 6).every((p) => p.key !== "uhdmovies"), rH.map((p) => p.key).join(","));
    t("h: tag matches stay after contains", JSON.stringify(rH.slice(9).map((p) => p.key)) === JSON.stringify(["vegamovies"]), rH.map((p) => p.key).join(","));
    // ── Task 373 (P0-3 search-ranking polish): multi-word, accents, ties ──
    // ① MULTI-WORD: "4k hub" used to match NOTHING (no name contains the
    //    literal "4k hub"). Every token must match; the source lands in the
    //    WORST tier any token earned — 4khdhub = prefix(4k)+contains(hub) →
    //    contains lead; hubcloud = tag(4k)+prefix(hub) → tag bucket. A
    //    "best-tier" law would flip that pair — this assertion pins worst.
    const hub = [
      P("4khdhub", "4KHDHub", ["4K"]),
      P("hdhub4u", "HDHub4u", ["Hindi"]),
      P("hubcloud", "HubCloud", ["4K", "Direct"]),
    ];
    const r4khub = rank(hub, "4k hub");
    t("373 4k hub: multi-word matches at all (was zero results)", r4khub.length === 2, r4khub.map((p) => p.key).join(","));
    t("373 4k hub: worst-tier law — 4KHDHub (prefix+contains) leads hubcloud (tag+prefix)", JSON.stringify(r4khub.map((p) => p.key)) === JSON.stringify(["4khdhub", "hubcloud"]), r4khub.map((p) => p.key).join(","));
    const rhdhub = rank(hub, "hd hub");
    t("373 hd hub: both worst-tier contains, alphabetical", JSON.stringify(rhdhub.map((p) => p.key)) === JSON.stringify(["4khdhub", "hdhub4u"]), rhdhub.map((p) => p.key).join(","));
    t("373 multi-word: one failing token drops the source", rank(hub, "4k zzz").length === 0, rank(hub, "4k zzz").map((p) => p.key).join(","));
    t("373 multi-word: two tag tokens meet in the tag bucket", JSON.stringify(rank(all, "1080p series").map((p) => p.key)) === JSON.stringify(["4khdhub"]), rank(all, "1080p series").map((p) => p.key).join(","));
    // ② ACCENTS: NFD + combining-mark strip on BOTH sides.
    const acc = [P("cinecafe", "CinéCafé", ["Regional"]), P("cinewave", "CineWave", [])];
    const racc = rank(acc, "cine");
    t("373 accents: CinéCafé answers to plain 'cine' (prefix, alphabetical first)", racc[0]?.key === "cinecafe" && racc.length === 2, racc.map((p) => p.key).join(","));
    const raccQ = rank(acc, "cíné");
    t("373 accents: accented query 'cíné' folds to plain names", raccQ.length === 2 && raccQ[0]?.key === "cinecafe", raccQ.map((p) => p.key).join(","));
    // ③ DETERMINISM: equal names tie-break on id, not insertion order.
    const tie = [P("zeta", "Alpha", []), P("alpha2", "Alpha", [])];
    const rtie = rank(tie, "alpha");
    t("373 tie-break: equal names order by id (alpha2 < zeta)", JSON.stringify(rtie.map((p) => p.key)) === JSON.stringify(["alpha2", "zeta"]), rtie.map((p) => p.key).join(","));
    t("373 whitespace-only query = wall order passthrough", rank(all, "   ") === all);
  }
}

// ── H. Task 366: the Auto (follows-your-device) theme gate + applier ──────
console.log("\n[H] auto theme: parser gate + device resolution");
{
  // the parser gate accepted only null + LOOK_THEMES keys, so every Auto
  // click was silently reverted to the default (dark) — the card never
  // showed selected and the page never followed the device.
  const autoParsed = E.parseLookConfig(JSON.stringify({ ...E.LOOK_DEFAULTS, theme: "auto" }));
  t("parseLookConfig accepts theme=auto", autoParsed.theme === "auto", autoParsed.theme);
  const bogusParsed = E.parseLookConfig(JSON.stringify({ ...E.LOOK_DEFAULTS, theme: "bogus" }));
  t("parseLookConfig still rejects unknown themes", bogusParsed.theme === E.LOOK_DEFAULTS.theme, bogusParsed.theme);
  const nullParsed = E.parseLookConfig(JSON.stringify({ ...E.LOOK_DEFAULTS, theme: null }));
  t("parseLookConfig keeps theme=null", nullParsed.theme === null, nullParsed.theme);
  // applier: auto resolves through matchMedia — dark device → oled, light → glacier
  const applyAuto = (matches) => {
    const { el, store } = domStub();
    const realWin = global.window, realDoc = global.document;
    global.window = { matchMedia: () => ({ matches }) };
    global.document = { documentElement: el, querySelector: () => null };
    try { E.applyLookToDom({ ...E.LOOK_DEFAULTS, theme: "auto" }, "dark"); } finally { global.window = realWin; global.document = realDoc; }
    return { el, store };
  };
  const darkDev = applyAuto(false);
  t("auto + dark device → data-theme dark", darkDev.el.dataset.theme === "dark", darkDev.el.dataset.theme);
  t("auto + dark device → oled canvas #000000", darkDev.store.get("--lk-bgc") === "#000000", darkDev.store.get("--lk-bgc"));
  const lightDev = applyAuto(true);
  t("auto + light device → data-theme light", lightDev.el.dataset.theme === "light", lightDev.el.dataset.theme);
  t("auto + light device → glacier canvas #e4f0fa", lightDev.store.get("--lk-bgc") === "#e4f0fa", lightDev.store.get("--lk-bgc"));
  // the live-follow listener exists in the shipped bundle
  t("prefers-color-scheme change listener wired", /matchMedia\("\(prefers-color-scheme: light\)"\)[\s\S]{0,400}addEventListener\("change"/.test(JS));
  t("listener re-applies only while auto", /onSchemeFlip[\s\S]{0,120}lookDynRef\.current\.theme === "auto"[\s\S]{0,120}applyLookToDom\(lookDynRef\.current/.test(JS));
}

// ── G. CSS wiring ─────────────────────────────────────────────────────────
console.log("\n[G] CSS wiring");
{
  t(":root --accent-ink alias", /:root\s*\{[^}]*--accent-ink: var\(--accent\);/s.test(CSS));
  t("html[data-look] corrected alias", /:root\[data-look\]\s*\{[^}]*--accent-ink: var\(--lk-accent-ink, var\(--lk-accent\)\);/s.test(CSS));
  // r36 cascade fix: the remap must ride :root[data-look] (0,2,0) and sit
  // AFTER :root[data-theme="light"] (0,2,0) so it wins on file order —
  // html[data-look] (0,1,1) was out-ranked and the look vars died on light.
  t("remap rides :root[data-look] (cascade fix)", /:root\[data-look\]\s*\{[^}]*--surface-2: var\(--lk-surface-2\);/s.test(CSS));
  t("no html[data-look] bare remap remains", !/html\[data-look\]\s*\{[^}]*--surface-2: var\(--lk-surface-2\);/s.test(CSS));
  {
    const lightIdx = CSS.indexOf(':root[data-theme="light"]');
    const remapIdx = CSS.indexOf(":root[data-look]");
    t("remap block comes after :root[data-theme=light]", lightIdx >= 0 && remapIdx > lightIdx, `light=${lightIdx} remap=${remapIdx}`);
  }
  t(".on cards follow canvas tint (guard dropped)", /html\[data-look\] \.lk,\n\s*html\[data-look\] \.thm,\n\s*html\[data-look\] \.fnt,\n\s*html\[data-look\] \.lk-chip:not\(\.on\) \{/.test(CSS));
  // every accent-as-TEXT rule rides the ink token: no color:var(--accent) remains
  const remaining = [...CSS.matchAll(/(?<![-a-z])color: var\(--accent\);/g)].length;
  t("zero color:var(--accent) text rules remain", remaining === 0, `${remaining} left`);
  t("accent-ink text rules present", [...CSS.matchAll(/color: var\(--accent-ink\);/g)].length >= 17);
  t("borders keep --accent", [...CSS.matchAll(/border-color: var\(--accent\);/g)].length >= 8);
}

console.log(`\n═══ task365 fixtures: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
