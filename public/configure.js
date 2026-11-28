// public/configure.js — PhoeniX configuration UI (Task 98).
//
// Same-to-same dashboard adaptation of the reference configure UI: sidebar
// navigation, Overview / Sources / Filtering / Playback / Status / Account
// tabs, live per-source status dots, per-source quality caps, filesize
// bounds, grouping/sorting/timeout, custom formatter with live preview, and
// a local config-versions store. React (vendored same-origin, see the import
// below) — no build step, exactly like the reference page.
//
// PhoeniX-specific deltas (all deliberate, all functional):
//   - No donations anywhere (button, banner, donor tokens — removed).
//   - No external community links, no third-party service references.
//   - Task 192+: UUID credential accounts (server-backed). Task 198: the
//     browser keeps NO configuration data at all — settings AND libraries
//     (formatter templates, config versions) live server-side under the
//     account UUID and ride the saved config; localStorage is purged on
//     every load and the only restore path is a UUID+password login.
//   - No Jellyfin tab: this addon is a Stremio stream addon, not a Jellyfin
//     server — a dead tab would be fake functionality.
//   - Real-time status for every source from /api/status (background
//     monitor + passive telemetry), polled every 30s.

// r21 (img_5187 "login page takes long to open"): React used to load from
// esm.sh — a cross-origin redirect chain (wrapper → stable build → scheduler)
// that on a phone added 3-10s of DNS+TLS+fetch round trips BEFORE the
// dashboard could mount anything (the login dialog is React). React 18.3.1 +
// react-dom/client + scheduler are now VENDORED same-origin under
// /public/vendor/ (unmodified esm.sh es2022 builds, MIT; provenance headers
// inside), served compressed+cached like every other asset — the whole graph
// is one HTTP/2 origin the page is already connected to. Same library, same
// version, same API; the import URLs are the only change.
// R14-23 (run-14 wave 4): the vendor imports are QUERY-LESS — any ?v= earns
// express.static's immutable 7-day cache with nothing to move the pin when
// vendor bytes change (the Task-354 stale-pinned-build class, one layer
// down). Query-less imports ride ETag revalidation, and one URL per module
// makes the dual-React dispatcher failure structurally impossible.
import React, { useEffect, useState, useCallback, useRef, useMemo } from "./vendor/react.mjs";
import { createRoot } from "./vendor/react-dom-client.mjs";
import { subWipeKind } from "./subWipeGuard.js";

const h = React.createElement;

// ── Task 515: the Stream Badge pack follows the CONFIGURATION UI'S SAVE LAW ──
// (owner: "If user removes the badges tags and doesn't save the configuration ui then reset
// back again — as same like when user configure but doesn't saves and reload the page then do
// to default rest again"). The chip embed (same-origin iframe) posts its live pack state here
// (phoenix-badge-state) and it is held IN MEMORY ONLY; the chip boots from staged (this
// session) over committed (the last Save). A page reload without a save discards the staged
// pack — the pack reverts to the last committed one (the factory defaults for a never-saved
// browser), exactly like every other unsaved section.
// ── Task 555: the pack now SYNCES WITH THE DB like every other setting (owner: "Don't keep
// any local browser cache or any kinds of cache, make it sync with db like our other
// configuration settings and options … If user saves the settings and options, after login
// show the configured settings and options in stream badge as well"). The Save flows build
// badge_pack into the saved config (buildConfig below); the server stores it in its OWN
// durable column (never the 512KB config blob); the login/restore funnel (applyServerConfig)
// seeds `committed` from the server bytes. localStorage chip:v1 is a ONE-TIME migration
// bridge only: read at boot (pre-login) and adopted by applyServerConfig when the server has
// no pack yet, and DELETED the moment the DB pack is adopted or a Save commits — from then
// on this browser keeps ZERO badge bytes. The standalone /chip/ page keeps its own local
// persistence (no account, no save flow to join — unchanged).
if (typeof window !== "undefined" && !window.__phoenixBadges) {
  let committed = null;
  try { committed = window.localStorage.getItem("chip:v1"); } catch (e) { /* storage unavailable */ }
  window.__phoenixBadges = { committed, staged: null };
}
// The Save flows are the only internal callers; the host exposes the same
// commit for diagnostics (the chip E2E drives it to prove the staging law).
window.__phoenixBadges.commit = commitBadgePack;
// Task 555: called by BOTH save paths (createConfiguration / saveToAccount) after the server
// accepted the save — the ONE moment unsaved edits become saved, for the pack like for the
// config JSON itself. The pack is IN that save (buildConfig emitted badge_pack), so the
// commit is memory-only: staged → committed, and the localStorage bridge key dies — the
// browser keeps no badge cache from this moment on. A phoenix-badge-pack-commit event lets
// the React layer re-read the pack state (the Unsaved-changes banner law).
function commitBadgePack() {
  try {
    const pb = window.__phoenixBadges;
    if (pb && typeof pb.staged === "string" && pb.staged) {
      pb.committed = pb.staged;
      pb.staged = null;
    }
    try { window.localStorage.removeItem("chip:v1"); } catch (e) { /* storage unavailable */ }
    try { window.dispatchEvent(new CustomEvent("phoenix-badge-pack-commit")); } catch (e) { /* diagnostics only */ }
    // Task 561 (owner: "after user set their github token in export tabs, and after user saved
    // the configuration ui then keep that github token safe and when user relogin their uuid
    // and password then make it show"): a Save is the ONE moment edits become saved, so it is
    // also the moment the typed GitHub token is remembered on the account — the chip receives
    // this nudge and posts its current token through the credential-gated RPC (an empty input
    // saves nothing; Forget token remains the only clearer). Publish remembers too.
    try {
      for (const fr of document.querySelectorAll(".badges-embed-host iframe")) {
        try { fr?.contentWindow?.postMessage({ type: "phoenix-badge-token-commit" }, window.location.origin); } catch (e) { /* frame not ready */ }
      }
    } catch (e) { /* no embeds mounted */ }
  } catch (e) { /* storage unavailable */ }
}

// ── inline SVG icon components (no external dependency) ──
const _ic = (paths, { size = 24, fill = "none", strokeWidth = 2, ...rest } = {}) =>
  h("svg", { viewBox: "0 0 24 24", width: size, height: size, fill, stroke: "currentColor", strokeWidth, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", ...rest }, ...paths.map(d => typeof d === "string" ? h("path", { d }) : h("path", { d: d.d || "" })));
// Task 411: the topbar light/dark toggle now uses the user-supplied Edison-bulb
// glyph — a single filled path (glass + base + filament) with fill="currentColor",
// so it inherits .icon-button's color and auto-adapts to dark/light. viewBox
// "5 2 14 16" at the same 18px box the old Sun/Moon pair used (both were used
// ONLY by that toggle — removed with it; stroke:none because the glyph is fill).
const Bulb = (p) => _ic(["M12 2C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26C17.81 13.47 19 11.38 19 9c0-3.86-3.14-7-7-7zm2 13h-4v-1h4v1zm0-3h-4v-1.1l-.9-.64A4.99 4.99 0 0 1 7 9c0-2.76 2.24-5 5-5s5 2.24 5 5c0 1.68-.84 3.21-2.1 4.26L13 13.9V12zm-4 5h4v1h-4v-1z"], { viewBox: "5 2 14 16", fill: "currentColor", stroke: "none", ...p });
const Check = (p) => _ic(["M20 6 9 17l-5-5"], p);
const ChevronDown = (p) => _ic(["M6 9l6 6 6-6"], p);
const Clipboard = (p) => _ic(["M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2", "M9 2h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"], p);
const Gauge = (p) => _ic(["M12 12m-9 0a9 9 0 1 0 18 0 9 9 0 1 0-18 0", "M12 8v4", "M12 12l3.5 3.5"], p);
// Task 351 (user: "remove this server storage option completely from the
// account section"): the Task-326 Server-storage card (db readout + Run
// VACUUM), its DatabaseIcon and fmtDbBytes helpers, and the server's
// /api/storage/maintenance endpoint + rate tier were removed together — the
// boot/30-min sweep maintenance passes stay (they are internal, not a UI
// option) and /api/status keeps its db block (read-only metadata).
const MonitorPlay = (p) => _ic(["M2 3h20a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M8 21h8", "M12 17v4", "M10 9l5 3-5 3V9z"], p);
const Play = (p) => _ic(["M5 3l14 9-14 9V3z"], p);
const SlidersHorizontal = (p) => _ic(["M21 4H14", "M10 4H3", "M21 12H12", "M8 12H3", "M21 20H16", "M12 20H3", "M12 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M10 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M14 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"], p);
const Menu = (p) => _ic(["M4 6h16", "M4 12h16", "M4 18h16"], p);
const LayoutDashboard = (p) => _ic(["M3 3h7v9H3z", "M14 3h7v5h-7z", "M14 12h7v9h-7z", "M3 16h7v5H3z"], p);
const Film = (p) => _ic(["M7 2v20", "M17 2v20", "M2 12h20", "M2 7h5", "M2 17h5", "M17 7h5", "M17 17h5", "M2 2h20v20H2z"], p);
const WandIcon = (p) => _ic(["m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72Z", "m14 7 3 3", "M5 6v4", "M19 14v4", "M10 2v2", "M7 8H3", "M21 16h-4", "M11 3H9"], p);
const FilterIcon = (p) => _ic(["M22 3H2l8 9.46V19l4 2v-8.54L22 3z"], p);
// Task 609: the Filtering tab's quality-ladder section icons (lucide "cpu"
// and "sun" — rects converted to path data since _ic takes path strings only).
const CpuIcon = (p) => _ic(["M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M9 9h6v6H9z", "M15 2v2", "M15 20v2", "M9 2v2", "M9 20v2", "M2 9h2", "M2 15h2", "M20 9h2", "M20 15h2"], p);
const SunIcon = (p) => _ic(["M12 12m-4 0a4 4 0 1 0 8 0 4 4 0 1 0-8 0", "M12 2v2", "M12 20v2", "m4.93 4.93 1.41 1.41", "m17.66 17.66 1.41 1.41", "M2 12h2", "M20 12h2", "m6.34 17.66-1.41 1.41", "m19.07 4.93-1.41 1.41"], p);
const Settings2 = (p) => _ic(["M20 7H4", "M20 12H4", "M20 17H4"], p);
const CaptionsIcon = (p) => _ic(["M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M7 15h4m4 0h2M7 11h2m4 0h4"], p);
// Task 529 (owner: "Also use same badge logo for our stream badge section"): the Stream
// Badges tab now wears the SAME badge glyph xperience-app.com uses for its Badges section —
// lucide "tags" (the two overlapping tags + dot), replacing the old scalloped lucide
// "badge" shape. Paths are the site's own (Xperience sidebar + bottom-nav Badges item).
const BadgeIcon = (p) => _ic(["M13.172 2a2 2 0 0 1 1.414.586l6.71 6.71a2.4 2.4 0 0 1 0 3.408l-4.592 4.592a2.4 2.4 0 0 1-3.408 0l-6.71-6.71A2 2 0 0 1 6 9.172V3a1 1 0 0 1 1-1z", "M2 7v6.172a2 2 0 0 0 .586 1.414l6.71 6.71a2.4 2.4 0 0 0 3.191.193", "M10 6.5a.5.5 0 1 0 1 0 .5.5 0 1 0 -1 0"], p);
// Task 318: Source credentials section icon (lucide "key-round").
const KeyRound = (p) => _ic(["M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z", "M16.5 7.5a.5.5 0 0 1 0 1"], p);
// Task 267: subsource-reference control icons (Hearing Impairment / Platform).
const EarOff = (p) => _ic(["M6 18.5a6 6 0 0 1-1.553-3.965", "M8.514 12.5a3.5 3.5 0 0 0-1.006 2.476", "M10.5 8.5a3.5 3.5 0 1 1 4.99 3.146", "M13 12.5a3.5 3.5 0 0 0-1 2.5v2.5a3.5 3.5 0 0 1-7 0V17", "M17.5 17.5a3.5 3.5 0 0 0 3-3.5", "m2 2 20 20"], p);
const Monitor = (p) => _ic(["M2 3h20a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M8 21h8", "M12 17v4"], p);
const AppWindow = (p) => _ic(["M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M2 8h20", "M6 4v4", "M10 4v4"], p);
const Zap = (p) => _ic(["M13 2 3 14h9l-1 8 10-12h-9l1-8z"], p);
const Bookmark = (p) => _ic(["m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"], p);
const Download = (p) => _ic(["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"], p);
const Upload = (p) => _ic(["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M17 8l-5-5-5 5", "M12 3v12"], p);
const RotateCcw = (p) => _ic(["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"], p);
// Task 192: account sync section icon
const AccountIcon = (p) => _ic(["M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2", "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"], p);
// Task 194: AIO-metadata-parity save/login flow icons
const KeyIcon = (p) => _ic(["M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"], p);
const SaveIcon = (p) => _ic(["M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z", "M17 21v-8H7v8", "M7 3v5h8"], p);
const LogInIcon = (p) => _ic(["M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4", "M10 17l5-5-5-5", "M15 12H3"], p);
const LogOutIcon = (p) => _ic(["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "M16 17l5-5-5-5", "M21 12H9"], p);
const XIcon = (p) => _ic(["M18 6 6 18", "M6 6l12 12"], p);
const EyeIcon = (p) => _ic(["M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z", "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"], p);
const EyeOffIcon = (p) => _ic(["M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24", "M1 1l22 22"], p);
// Task 237: Import/Export + Danger Zone icons (aiometadata-parity).
const ShieldIcon = (p) => _ic(["M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"], p);
const AlertTriangleIcon = (p) => _ic(["m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01"], p);
const LinkIcon = (p) => _ic(["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"], p);
const FileTextIcon = (p) => _ic(["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z", "M14 2v4a2 2 0 0 0 2 2h4", "M10 9H8", "M16 13H8", "M16 17H8"], p);
const TrashIcon = (p) => _ic(["M3 6h18", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", "M10 11v6", "M14 11v6"], p);
// r24 Themes icons: the reference's status pulse (nav Status tab) + palette
// (Themes tab) + dice (Random) — stroke shells with filled dots where the
// reference fills them.
const ActivityPulse = (p) => _ic(["M3 12h4l3-8 4 16 3-8h4"], p);
const LookIcon = (p) => h("svg", { viewBox: "0 0 24 24", width: p?.size || 24, height: p?.size || 24, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
  h("path", { d: "M12 3a9 9 0 1 0 0 18c1.4 0 2-1 1.6-2-.5-1.3.3-2.5 1.7-2.5H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z" }),
  h("circle", { cx: 7.5, cy: 11, r: 1.2, fill: "currentColor", stroke: "none" }),
  h("circle", { cx: 10, cy: 7.5, r: 1.2, fill: "currentColor", stroke: "none" }),
  h("circle", { cx: 15, cy: 7.5, r: 1.2, fill: "currentColor", stroke: "none" }));
const Dices = (p) => h("svg", { viewBox: "0 0 24 24", width: p?.size || 24, height: p?.size || 24, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
  h("rect", { x: 3, y: 3, width: 18, height: 18, rx: 4 }),
  h("circle", { cx: 8.5, cy: 8.5, r: 1.3, fill: "currentColor", stroke: "none" }),
  h("circle", { cx: 15.5, cy: 15.5, r: 1.3, fill: "currentColor", stroke: "none" }),
  h("circle", { cx: 12, cy: 12, r: 1.3, fill: "currentColor", stroke: "none" }));
// r25: Recent changes card icon (lucide "history" — clock + rewind arrow).
const HistoryIcon = (p) => _ic(["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5", "M12 7v5l4 2"], p);

// Task 196: ABSOLUTE path. The gear (Configure) deep link serves this shell
// from /stremio/<uuid>/configure — a relative src there resolved to
// /stremio/<uuid>/public/logo.png → 404 → "?" placeholder (user img 5050:
// logo visible on a fresh /configure but missing after the gear login flow,
// which is exactly the deep-link path). Same byte-class as the Task 195
// absolute-asset fix for the <script>/<link> tags.
const ICON = "/public/logo.png";
// ═══ Task 374: INSTANT formatter previews ═══
// The SAME engine the resolver runs (utils/formatter.cjs) + the extracted
// native card builders + the editor sample set ship to the browser as
// public/formatter-engine.js (built by scripts/build_formatter_bundle.sh —
// bump ?v= whenever formatter.cjs / the builders / the samples change; the
// task374 fixture battery differentially proves bundle === server).
// Editor templates and the Preview scenario card render through it in ~1ms —
// no 400ms debounce + mobile round-trip (the "Rendering preview…" lag and
// the stale scenario card). The /api/formatter-preview endpoint stays as
// the fallback for a blocked or failed bundle load.
const FORMATTER_ENGINE_URL = "/public/formatter-engine.js?v=11";
let formatterEnginePromise = null;
function loadFormatterEngine() {
  if (window.PhoenixFormatterEngine) return Promise.resolve(window.PhoenixFormatterEngine);
  if (!formatterEnginePromise) {
    formatterEnginePromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = FORMATTER_ENGINE_URL;
      s.async = true;
      s.onload = () => resolve(window.PhoenixFormatterEngine || null);
      s.onerror = () => { formatterEnginePromise = null; reject(new Error("engine bundle failed to load")); };
      document.head.appendChild(s);
    });
  }
  return formatterEnginePromise;
}
// Task 378 (img_5296, round 3): iOS keeps a just-picked <select> as FIRST
// RESPONDER after the native picker dismisses. That lingering focus state
// paints the system focus ring (the user's "blue box") and makes WebKit eat
// the next tap that should re-present the picker — the user has to "wait a
// few seconds so it removes automatically or press two times to open the
// option". Tasks 376/377 removed every React DOM write and the trailing
// commit, but NOTHING ever resigned first responder, so the ring and the
// eaten-tap window survived on the device. Blurring the select once the
// dismissal settles resets both. Coarse pointers only (touch): a desktop
// keyboard user fires change on EVERY arrow key while browsing options and
// must keep focus. Deferred + guarded so a user who already moved focus
// elsewhere is never stolen back, and a detached node is never touched.
function blurAfterCoarsePick(el) {
  if (!el || !window.matchMedia || !window.matchMedia("(pointer: coarse)").matches) return;
  setTimeout(() => {
    if (el.isConnected && document.activeElement === el) { try { el.blur(); } catch {} }
  }, 0);
}
// ──────────── Task 379: coarse-pointer scenario picker OVERLAY ────────────
// Rounds 376/377/378 made the pick commit clean (zero React writes, zero
// trailing commits, stable refs) and released the first responder after the
// pick, but on the real device the FIRST tap after a picker dismissal is
// STILL eaten by WebKit's picker machinery: the focus box paints — so DOM
// events DO reach the select — yet the picker never re-presents, and the
// user must tap a second time after EVERY pick. There is no API to cure this
// from JS: HTMLSelectElement.showPicker() is unsupported in every Safari
// (caniuse wf-show-picker-select), and no synthetic event re-presents the
// native picker. So on coarse pointers the native picker is no longer trusted
// at all: a tap on a picker-class select is intercepted in the CAPTURE phase
// (pointerdown + tap-gated touchend, both preventDefault'ed, which is also
// what blocks WebKit's presentation + focus) and OUR OWN overlay panel
// presents instead. Taps on a plain DOM panel cannot be eaten by
// picker-dismissal state, so ONE press always opens and ONE press always
// picks — by construction, on every iOS version. The select never takes
// focus on the touch path, so the blue focus box (and iOS focus auto-zoom on
// sub-16px fields) is structurally impossible. Laws preserved: the pick is
// still `select.value = v` + a real bubbling 'change' — the EXACT write a
// native pick performs — driving the unchanged onChange → applyScenario /
// applyFieldSelect sync-render path; zero React-owned-DOM writes beyond
// that; uncontrolled selects; desktop (fine pointer) never hits any of this
// (matchMedia gate is checked at EVENT time) and programmatic flows
// (Playwright select_option, prototype value-setter traps, dispatched
// change events) bypass the overlay entirely. Panel styling is inline +
// theme vars so no CSS byte changes (js-only buster churn). Touchstart is
// passive and tap-vs-scroll is decided at touchend (moved > 12px or held
// > 700ms = gesture, never intercepted), so scrolling that STARTS on a
// select keeps working. blurAfterCoarsePick stays wired for any environment
// where the native picker still presents (overlay picks never focus the
// select, so it is a harmless no-op on the overlay path).
const PICKER_STATE = { panel: null, anchor: null, touch: null, installed: false };
function pickerCoarse() {
  try { return Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches); } catch { return false; }
}
function closeScenarioPicker() {
  if (PICKER_STATE.panel) PICKER_STATE.panel.style.display = "none";
  PICKER_STATE.anchor = null;
}
function pickerCommitRow(sel, value) {
  // Native parity: re-picking the current option commits nothing.
  closeScenarioPicker();
  if (!sel.isConnected || sel.disabled) return;
  if (String(sel.value) === String(value)) return;
  sel.value = value;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
}
function ensurePickerPanel() {
  if (PICKER_STATE.panel) return PICKER_STATE.panel;
  const p = document.createElement("div");
  p.className = "phoenix-picker-panel";
  p.setAttribute("role", "listbox");
  p.style.cssText = [
    "position:fixed", "z-index:9999", "min-width:200px", "max-width:min(92vw,380px)",
    "max-height:46vh", "overflow-y:auto", "-webkit-overflow-scrolling:touch", "overscroll-behavior:contain",
    "background:var(--surface-2,#15171c)", "border:1px solid var(--line,#2a2e37)",
    "border-radius:12px", "box-shadow:0 16px 40px rgba(0,0,0,.5)", "padding:5px", "display:none",
  ].join(";");
  document.body.appendChild(p);
  PICKER_STATE.panel = p;
  return p;
}
function openScenarioPicker(sel) {
  if (!sel || !sel.isConnected || sel.disabled) { closeScenarioPicker(); return; }
  const panel = ensurePickerPanel();
  // Idempotent per anchor: the same tap can arrive as pointerdown AND
  // touchend — both open, neither toggles (a toggle would race the two
  // events and self-close the panel inside one gesture).
  if (PICKER_STATE.anchor === sel && panel.style.display === "block") return;
  PICKER_STATE.anchor = sel;
  panel.setAttribute("aria-label", sel.getAttribute("aria-label") || "Options");
  panel.textContent = "";
  const current = String(sel.value);
  Array.from(sel.options || []).forEach((opt) => {
    const row = document.createElement("div");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", opt.value === current ? "true" : "false");
    if (opt.disabled) row.setAttribute("aria-disabled", "true");
    const picked = opt.value === current;
    row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;"
      + "padding:11px 12px;border-radius:8px;font-size:0.92rem;color:var(--text,#e8eaf0);"
      + "-webkit-tap-highlight-color:transparent;cursor:pointer;"
      + (picked ? "background:var(--surface-3,#23262e);color:var(--accent,#4f8cff);font-weight:700;" : "");
    if (opt.disabled) row.style.opacity = "0.4";
    const label = document.createElement("span");
    label.textContent = opt.text;
    const check = document.createElement("span");
    check.textContent = picked ? "✓" : "";
    check.style.flex = "0 0 auto";
    row.appendChild(label);
    row.appendChild(check);
    if (!opt.disabled) {
      // pointerdown commits instantly (feels native); click is the fallback
      // for environments that synthesize click without pointer events — the
      // __pickedAt guard makes the pair commit at most once per 400ms.
      row.addEventListener("pointerdown", (ev) => { ev.preventDefault(); pickerCommitRow(sel, opt.value); }, { passive: false });
      row.addEventListener("click", () => { if (Date.now() - (row.__pickedAt || 0) > 400) pickerCommitRow(sel, opt.value); });
    }
    panel.appendChild(row);
  });
  panel.style.display = "block";
  const rect = sel.getBoundingClientRect();
  const pw = Math.max(rect.width, panel.offsetWidth, 200);
  const ph = panel.offsetHeight;
  panel.style.width = pw + "px";
  let top = rect.bottom + 6;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, rect.top - ph - 6);
  panel.style.top = Math.round(top) + "px";
  panel.style.left = Math.round(Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - pw - 8))) + "px";
}
function installScenarioPickerOverlay() {
  if (PICKER_STATE.installed || typeof document === "undefined") return;
  PICKER_STATE.installed = true;
  const enhanced = (t) => (t && t.closest && t.closest("select[data-phoenix-picker]")) || null;
  // pointerdown: blocks native focus + the mouse-compat chain, opens the
  // panel. Also the outside-close decision — ONE listener, so the opening
  // tap can never self-close the panel via a second listener.
  document.addEventListener("pointerdown", (e) => {
    if (!pickerCoarse()) return;
    if (PICKER_STATE.panel && PICKER_STATE.panel.contains(e.target)) return; // row taps own themselves
    const sel = enhanced(e.target);
    if (sel && !sel.disabled) { e.preventDefault(); openScenarioPicker(sel); return; }
    if (PICKER_STATE.anchor && PICKER_STATE.panel) closeScenarioPicker();
  }, { capture: true, passive: false });
  // touchstart is PASSIVE and only records the gesture — scrolling that
  // starts on a select must never be blocked.
  document.addEventListener("touchstart", (e) => {
    PICKER_STATE.touch = null;
    if (!pickerCoarse()) return;
    const t = e.touches && e.touches[0];
    const sel = t && enhanced(t.target);
    if (sel && !sel.disabled) PICKER_STATE.touch = { sel, x: t.clientX, y: t.clientY, time: Date.now() };
  }, { capture: true, passive: true });
  // touchend is THE kill switch: WebKit presents the native picker from the
  // tap gesture — preventDefault on a tap (moved ≤ 12px, held ≤ 700ms) over
  // an enhanced select replaces that presentation with our panel.
  document.addEventListener("touchend", (e) => {
    const rec = PICKER_STATE.touch;
    PICKER_STATE.touch = null;
    if (!rec || !pickerCoarse()) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    if (Math.hypot(t.clientX - rec.x, t.clientY - rec.y) > 12 || Date.now() - rec.time > 700) return;
    if (rec.sel.isConnected && !rec.sel.disabled && enhanced(t.target) === rec.sel) {
      e.preventDefault();
      openScenarioPicker(rec.sel);
    }
  }, { capture: true, passive: false });
  // Anchor validity: any real scroll (page or container) moves the select —
  // but the panel's own internal scrolling must not close it.
  document.addEventListener("scroll", (e) => {
    if (!PICKER_STATE.anchor) return;
    const p = PICKER_STATE.panel;
    if (p && (e.target === p || (e.target && p.contains(e.target)))) return;
    closeScenarioPicker();
  }, { capture: true, passive: true });
  window.addEventListener("resize", closeScenarioPicker);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && PICKER_STATE.anchor) closeScenarioPicker(); }, { capture: true });
}
installScenarioPickerOverlay();
// Task 378: warm the bundle at PARSE time (this module is deferred, so the
// DOM is ready and the fetch starts immediately) instead of at first React
// effect — the engine-absent fallback is the LAST place where a pick's
// follow-up work can still land seconds late, and every millisecond the
// bundle is early shrinks that window toward never.
loadFormatterEngine().catch(() => { /* the server endpoint stays as the fallback */ });
const LS = {
  theme: "phoenix-theme",
  savedTemplates: "phoenix-formatter-templates",
  preview: "phoenix-formatter-preview",
  config: "phoenix-config",
  // Task 170: the UNSAVED editor pair (draft). LS.config always carries the
  // last COMMITTED formatter pair (the one actually applied/pushed); the
  // draft key carries what the user typed but has NOT saved anywhere yet.
  // Keeping them separate is what makes "edits go live only on an explicit
  // save press" survive reloads: the editor re-opens with the draft and the
  // Modified pill (if a saved format owns it), while the committed pair —
  // the one installed addons render — is untouched until a real press.
  formatterDraft: "phoenix-formatter-draft",
  sidebar: "phoenix-sidebar",
  versions: "phoenix-versions",
  activeVersion: "phoenix-active-version",
  syncId: "phoenix-sync-id",
  // Task 169: which saved format the editor's template pair belongs to.
  editingTemplate: "phoenix-editing-template",
  // Task 194: local registry of every configuration this browser saved or
  // loaded (durable copies live in the server database under their own UUIDs).
  savedAccounts: "phoenix-saved-accounts",
  // Task 285 r14: the session-resume pointer — the LAST uuid this browser
  // created or signed into. A page reload with no active session re-asks for
  // its password (the user's "after i created uuid and password and reloaded
  // the page then it doesn't ask for password for that uuid" report).
  lastAccount: "phoenix-last-account",
  // Task 285 r5: pending-save recovery slot — a Save whose UPDATE died to a
  // cold-start 5xx / dead network AFTER the user did everything right lands
  // here and auto-flushes on the next signed-in page open, so "typed settings
  // never reached the account row" (img_5164/5165) can never recur silently.
  pendingSave: "phoenix-pending-account-save",
  // r25 RECENT CHANGES (user order: "add recent changes from that website in
  // our overview section … below of save configuration for new users … below
  // of install phoenix and copy addon url box for already existing users …
  // above of quick stats. Make sure it shows the exact changes of settings
  // and options."): the activity feed behind the Overview "Recent changes"
  // card. r30 (user: "don't keep any caches for new users and new
  // configuration, don't cache or don't keep anything after user reload or
  // closes the browser and re open again until users saves anything in the
  // uuid account"): the feed is MEMORY-ONLY — it dies on every reload, is
  // replaced by the SERVER ledger only for a signed-in account, and entries
  // reach the server ONLY after a successful Save (unsaved changes are never
  // shown again, on any device, until they are saved). The localStorage key
  // below is legacy-only: it is purged at boot and never written.
  changes: "phoenix-changes",
  // Task 472: the r30 motionPerm key (phoenix-motion-perm) is GONE with the
  // tilt engine — the device's motion-permission decision has no reader
  // anymore; the stale record is scrubbed in the boot purge below.
  // Task 393: the Task-392 device consent key (phoenix-legal-agreed) is GONE —
  // consent is now PER-PAGE-LOAD (user order: "Make sure every time ask this
  // for all users, if they reload, refresh the page, opens the sites and if
  // opens the already uuid users when they first open the ui page"), so the
  // browser deliberately keeps NO legal state at all. The stale flag is
  // scrubbed in the boot purge below.
};

// ── Task 196 (Task 198: strictened) — the browser is NO LONGER a
// configuration store ──
// The live configuration boots to DEFAULTS on every fresh page load; the
// only restore path is an explicit UUID+password login, which applies the
// server copy. Purge the legacy local mirrors on every load so an
// old browser can never leak a previous configuration — even a logged-out
// one, even another UUID's — into a new session (the reported bug: a Prism
// formatter saved under one UUID kept appearing on brand-new configs opened
// in the same browser, without ever logging in).
// Task 198 (user: "no more local browser sync — only server side sync"):
// the formatter-template LIBRARY and the config-version LIBRARY are no
// longer localStorage survivors either — they previously leaked a previous
// UUID's saved formats into a brand-new page's Saved tab (img 5051). Both
// libraries now ride the SAVED CONFIG (config.formatter_templates /
// config.local_versions / config.activated_version_id) and are restored
// ONLY by that UUID's login.
// r30: NOTHING ELSE survives a reload either — the user's order ("don't
// cache or don't keep anything after user reload or closes the browser and
// re open again until users saves anything in the uuid account") makes the
// browser memory-only for the whole configuration surface: recent-changes
// feed, base theme, Themes look, formatter preview draft, sidebar state and
// the legacy saved-accounts registry are purged above and never written
// again. (The r30 motionPerm exception died with the tilt engine — Task 472.)
try {
  localStorage.removeItem(LS.config);
  localStorage.removeItem(LS.formatterDraft);
  localStorage.removeItem(LS.editingTemplate);
  localStorage.removeItem(LS.activeVersion);
  localStorage.removeItem(LS.savedTemplates);
  localStorage.removeItem(LS.versions);
  // r30 (user: "don't keep any caches for new users and new configuration,
  // don't cache or don't keep anything after user reload … until users saves
  // anything in the uuid account"): every remaining browser-survivor that
  // could show a previous session's UNSAVED state is purged at boot.
  // phoenix-theme is NOT purged — status.html owns that key for its own
  // page-local light/dark toggle (the configure page no longer reads or
  // writes it); everything below belongs to the configure page alone.
  // Task 393: consent is per-page-load (in-memory only — see LS note above),
  // so the obsolete Task-392 device flag is scrubbed below; zero legal state
  // survives in the browser.
  localStorage.removeItem(LS.changes);        // recent-changes feed (memory-only now)
  localStorage.removeItem("phoenix-look");    // look/theme mirror (defaults every load)
  localStorage.removeItem(LS.preview);        // formatter preview draft
  localStorage.removeItem(LS.sidebar);        // sidebar collapse pref
  localStorage.removeItem(LS.savedAccounts);  // dead login registry (no reader since r18)
  localStorage.removeItem(LS.lastAccount);    // dead session-resume pointer (no reader)
  localStorage.removeItem("phoenix-legal-agreed"); // Task 393: obsolete consent flag (consent is per-page-load now)
  localStorage.removeItem("phoenix-motion-perm"); // Task 472: stale motion-permission record (the tilt engine that read it is removed)
} catch {}

// ════ r24 THEMES (user order: "add looks section from this website but
// rename it to themes … make it look and add same to same without modifying
// and changing anything. Only add extra feature that i mentioned. Also don't
// add snows and snows option") ═══════════════════════════════════════════
// Ported same-to-same from the reference page's Look section (theme grid,
// accent hue wheel + fine tune + presets, backgrounds + custom gradient +
// aurora glow, typography, style surfaces/roundness/spacing/nav, motion
// animations/glow), with the user's two DELIBERATE deltas: no Snow
// card and no Cursor card (and no goal-bar style — this app has no goal
// bar). "Random" replaces "Surprise me" (user rename); "Reset themes"
// restores OUR OWN PhoeniX defaults (this dashboard's stock design). Every
// setting rides the saved config (config.look JSON) so it syncs to the main
// addon account AND every config-version snapshot on Save, exactly like the
// subtitle settings do; a localStorage MIRROR (a UI scratch pref, same class
// as the theme/sidebar keys above) applies it at first paint pre-login.
// r30: the "phoenix-look" localStorage mirror is GONE (boot-purged above,
// never written) — see the App() look state for the memory-only model.

// Reference theme catalog (verbatim names/descriptions/bg/tone + the glow
// strength multiplier the reference's aurora opacity math uses). 'phoenix'
// (our stock design, theme:null in state) is prepended in the UI grid.
const LOOK_THEMES = {
  oled: { n: "OLED black", d: "Pure black, saves battery", bg: "#000000", tone: "dark", k: 1 },
  graphite: { n: "Graphite", d: "Soft dark grey, not OLED", bg: "#17191f", tone: "dark", k: 0.8 },
  midnight: { n: "Midnight", d: "Deep navy", bg: "#070d1f", tone: "dark", k: 1.1 },
  aurora: { n: "Aurora", d: "Animated colour curtains", bg: "#04100f", tone: "dark", k: 1.7 },
  blizzard: { n: "Blizzard", d: "Frozen night blue", bg: "#0a1a2f", tone: "dark", k: 1 },
  glacier: { n: "Glacier", d: "Icy light blue", bg: "#e4f0fa", tone: "light", k: 1.1 },
  snow: { n: "Snow white", d: "Clean white", bg: "#ffffff", tone: "light", k: 0.6 },
};
// Reference background overrides (verbatim).
const LOOK_BGS = {
  black: { n: "Solid black", img: "#000", c: "#000", tone: "dark" },
  grey: { n: "Dark grey", img: "#1c1e24", c: "#1c1e24", tone: "dark" },
  white: { n: "Solid white", img: "#fff", c: "#fff", tone: "light" },
  arctic: { n: "Arctic", img: "linear-gradient(160deg,#06202e,#0d4a63 55%,#1b86a3)", c: "#06202e", tone: "dark" },
  auroraG: { n: "Aurora", img: "linear-gradient(160deg,#04140f,#0d3b3a 40%,#3a1f6b)", c: "#04140f", tone: "dark" },
  sunset: { n: "Sunset", img: "linear-gradient(160deg,#2a0f2e,#7a2850 55%,#e0705a)", c: "#2a0f2e", tone: "dark" },
  deepsea: { n: "Deep sea", img: "linear-gradient(180deg,#020617,#0a1f4a)", c: "#020617", tone: "dark" },
  ice: { n: "Ice", img: "linear-gradient(160deg,#ffffff,#d8ecfa 60%,#a9d3f0)", c: "#ffffff", tone: "light" },
};
// r26: the reference accent PRESETS row (LOOK_ACCS) is removed with the
// Accent colour section (user order) — no other consumer existed.
// Reference font catalog + our stock Inter as "phoenix".
const LOOK_FONTS = {
  phoenix: { n: "PhoeniX", h: "'Inter'", b: "'Inter'", d: "Inter · our stock" },
  arctic: { n: "Arctic", h: "'Sora'", b: "'Manrope'", d: "Sora + Manrope" },
  rounded: { n: "Rounded", h: "'Fredoka'", b: "'Nunito'", d: "Fredoka + Nunito" },
  clean: { n: "Clean", h: "'Figtree'", b: "'Figtree'", d: "Figtree" },
  soft: { n: "Soft", h: "'Outfit'", b: "'DM Sans'", d: "Outfit + DM Sans" },
  tech: { n: "Tech", h: "'Space Grotesk'", b: "'DM Sans'", d: "Space Grotesk + DM Sans" },
  system: { n: "System", h: "system-ui", b: "system-ui", d: "Your device font" },
};
// Reference page animations (verbatim keyframe names; CSS below).
const LOOK_ANIMS = ["none", "breathe", "slide", "pop", "blur", "fade"];
// Reference Looks presets — snow/cursor/goal keys dropped (features the user
// excluded); the small line under each swatch shows theme · font.
const LOOKS = {
  "Arctic night": { theme: "oled", bg: "theme", hue: 210, sat: 100, lit: 78, shift: 55, font: "arctic", surf: "glass", rad: 22, dens: "cozy", aur: 55, anim: "breathe", glow: true },
  "Glacier day": { theme: "glacier", bg: "theme", hue: 205, sat: 90, lit: 58, shift: 40, font: "clean", surf: "liquid", rad: 26, dens: "cozy", aur: 70, anim: "breathe", glow: true },
  "Aurora dream": { theme: "aurora", bg: "theme", hue: 160, sat: 85, lit: 66, shift: 95, font: "soft", surf: "liquid", rad: 28, dens: "roomy", aur: 80, anim: "blur", glow: true },
  "Midnight neon": { theme: "midnight", bg: "theme", hue: 278, sat: 95, lit: 76, shift: 70, font: "tech", surf: "liquid", rad: 20, dens: "cozy", aur: 75, anim: "pop", glow: true },
  "Blizzard": { theme: "blizzard", bg: "theme", hue: 195, sat: 95, lit: 74, shift: 50, font: "arctic", surf: "glass", rad: 22, dens: "cozy", aur: 40, anim: "slide", glow: true },
  "Minimal mono": { theme: "graphite", bg: "theme", hue: 210, sat: 12, lit: 90, shift: 20, font: "clean", surf: "outline", rad: 12, dens: "compact", aur: 8, anim: "fade", glow: false },
};
// OUR OWN defaults — what "Reset themes" restores (the user's explicit rule:
// "for reset use our own default themes, color, looks and everything"). theme
// null = the stock PhoeniX design (not a reference preset).
// r26 (user order): "Remove completely Accent colour, navigate position,
// navigate labels from theme section" — the three UI sections are GONE. The
// accent HSL state stays (Looks presets / Random / Reset still theme the app
// with it); navigation position/labels are removed END TO END — no state,
// no applier dataset, no CSS, no change-log rows. The nav renders stock:
// top rail with labels, permanently.
const LOOK_DEFAULTS = {
  theme: null, bg: "theme", bgA: "#0d4a63", bgB: "#06202e", bgAng: 160,
  hue: 219, sat: 100, lit: 83, shift: 40, font: "phoenix", fs: 100,
  surf: "solid", rad: 10, dens: "cozy",
  aur: 0, anim: "none", animSpd: 100, glow: false,
  // r31 PARITY REVERSED (r32): the r24 build note "No snow, no cursor"
  // was the user's OWN standing exclusion — Task 292's parity batch added the
  // two cards anyway, the user corrected it ("if i said earlier don't add
  // some of the specific sections then don't add"), and r32 removes them
  // COMPLETELY (user: "remove completely cursor options from the theme
  // section"). Incoming configs that still carry snow*/cur* keys have them
  // dropped by the normalizer below.
  lookV: 2, // r29 look-schema stamp: configs WITHOUT this key predate the 0-default and get the one-time 360→0 migration (explicit post-r29 360s are kept)
  // r30: the dashboard's base light/dark choice rides the look JSON so it
  // survives ONLY inside a saved configuration (Save persists, login
  // restores) — a fresh or reloaded page always boots dark.
  uiTheme: "dark",
};
// Task 472 (user order: "Remove 3D tilt permanently and completely from our
// configuration ui and our codes and files. Don't keep unused codes and
// files, remove if you find any"): the r27/r28 TILT machinery is REMOVED end
// to end, every reference verified before deletion —
//   • createGyroCalibrator (Task 367 stable-pair/pegged-start/re-baseline
//     calibration) — its only caller was the tilt engine;
//   • the r28 __phxGyro PERMISSION BUS (window.__phxGyro, the DeviceOrientation
//     .requestPermission ask walker, the r30 LS.motionPerm persistence and
//     the document-level click ask) — its only consumers were the tilt
//     engine, the enabling toggle and TiltStatusRow;
//   • the look.tilt / look.tiltDeg keys and TILT_VERTICAL_CAP.
// parseLookConfig whitelists LOOK_DEFAULTS keys, so old saved configs that
// still carry tilt/tiltDeg are dropped on parse (no resurrect, no state
// leak); the stale phoenix-motion-perm localStorage record is scrubbed in
// the boot purge below, matching the Task-393 consent-flag precedent.

// ════ r25 RECENT CHANGES — module-level pure machinery ══════════════════
// Ported same-to-same from the reference page's "Recent changes" card
// (logit() → capped feed of {m, t}; the card shows the last 5 with the
// reference's ago() wording, or the exact empty-state sentence). Our feed is
// FED BY A DIFF: one snapshot of every loggable setting, compared after a
// 700ms quiet window, produces the same wording the reference logs by hand
// ("Enabled X" / "Disabled X" / "Resolutions: …" / "Reordered providers" /
// "Theme: …"), so EVERY setting and option change is captured exactly —
// including ones the reference never wired. Named actions (save, versions,
// presets, import/export, reset, sign in/out) log explicitly at their press
// points. r30: the feed is MEMORY-ONLY (boot-purged localStorage key, never
// written) — unsaved entries die on every reload; the durable, cross-device
// copy is the SERVER ledger, which only receives entries after a successful
// Save (r30 one-shot push gate).
const CHANGE_LOG_CAP = 8;
const CHANGE_LOG_SHOW = 5;
const CHANGE_DEBOUNCE_MS = 700;

// The reference's relative-time wording, verbatim.
const agoLabel = (ts) => {
  const d = Math.max(0, Math.round((Date.now() - Number(ts || 0)) / 1000));
  return d < 5 ? "just now" : d < 60 ? d + "s ago" : d < 3600 ? Math.floor(d / 60) + "m ago" : Math.floor(d / 3600) + "h ago";
};

// Task 351: fmtDbBytes (the Server-storage card's byte formatter) removed
// with the card.

// Snapshot every loggable setting into a stable, comparable shape.
function changeSnapshot(s) {
  return {
    sources: { ...(s.sources || {}) },
    qualities: { ...(s.qualities || {}) },
    limits: { ...(s.limits || {}) },
    order: [...(s.order || [])],
    groupBy: s.groupBy || "none",
    sortBy: s.sortBy || "quality",
    timeout: Number(s.timeout) || 15,
    minGb: s.minGb == null ? "" : String(s.minGb),
    maxGb: s.maxGb == null ? "" : String(s.maxGb),
    // Task 609: the quality-metadata filter ladders + bitrate range join the
    // snapshot ("every loggable setting" — same law as the Task 537 TR join).
    sourceTypes: { ...(s.sourceTypes || {}) },
    codecs: { ...(s.codecs || {}) },
    hdr: { ...(s.hdr || {}) },
    minMb: s.minMb == null ? "" : String(s.minMb),
    maxMb: s.maxMb == null ? "" : String(s.maxMb),
    noDirect: !!s.noDirect,
    subsOff: !!s.subsOff,
    keys: { ...(s.keys || {}) },
    pLangs: [...(s.pLangs || [])],
    sLangs: [...(s.sLangs || [])],
    dual: !!s.dual,
    types: { ...(s.types || {}) },
    hi: s.hi || "include",
    platform: s.platform || "app",
    febbox: String(s.febbox || "").trim(),
    /* Task 537: the AI-translation section joins the snapshot — toggling it, swapping the
       provider or its keys, the multi picks, the targets, the custom endpoint or a model
       used to be invisible in the feed (the snapshot claimed "every loggable setting"). */
    tr: {
      on: !!s.trOn,
      provider: s.trProvider || "",
      keys: Object.fromEntries(Object.entries(s.trKeys || {}).map(([k, v]) => [k, String(v || "").trim()])),
      multi: !!s.trMulti,
      providers: [...(s.trProviders || [])].sort(),
      targets: [...(s.trTargets || [])].sort(),
      customUrl: String(s.trCustomUrl || "").trim(),
      customModel: String(s.trCustomModel || "").trim(),
      models: Object.fromEntries(Object.entries(s.trModels || {}).map(([k, v]) => [k, String(v || "").trim()])),
      /* Task 541 bug hunt: the Learn pair + the committed Preview scenario join the snapshot
         (the caller now passes them) — a Learn-Mode toggle or a saved Preview pick is a
         loggable setting exactly like every other AI field. */
      learn: { on: !!s.trLearnOn, langs: [...(s.trLearnLangs || [])].sort() },
      preview: s.preview ? JSON.parse(JSON.stringify(s.preview)) : null,
    },
    look: s.look ? JSON.parse(JSON.stringify(s.look)) : null,
  };
}

// Diff two snapshots into human-readable change messages (reference wording).
function describeChangeDiff(a, b) {
  const msgs = [];
  if (!a || !b) return msgs;
  // Sources — the reference logs "Enabled X" / "Disabled X" per toggle.
  const srcOn = [], srcOff = [];
  for (const p of providers()) {
    const was = !!(a.sources && a.sources[p.key]);
    const now = !!(b.sources && b.sources[p.key]);
    if (was === now) continue;
    (now ? srcOn : srcOff).push(p.name || p.id);
  }
  if (srcOn.length === 1) msgs.push("Enabled " + srcOn[0]);
  else if (srcOn.length > 1) msgs.push(`Enabled ${srcOn.length} sources`);
  if (srcOff.length === 1) msgs.push("Disabled " + srcOff[0]);
  else if (srcOff.length > 1) msgs.push(`Disabled ${srcOff.length} sources`);
  // Qualities — the reference logs "Resolutions: 1080p, 4K" / "none".
  const qChanged = qualities.some((q) => !!(a.qualities && a.qualities[q.key]) !== !!(b.qualities && b.qualities[q.key]));
  if (qChanged) {
    const sel = qualities.filter((q) => b.qualities && b.qualities[q.key]).map((q) => q.label);
    msgs.push("Resolutions: " + (sel.length ? sel.join(", ") : "none"));
  }
  // Per-source caps.
  const capKeys = new Set([...Object.keys(a.limits || {}), ...Object.keys(b.limits || {})]);
  let capCount = 0;
  for (const k of capKeys) {
    const wa = a.limits ? a.limits[k] : undefined;
    const wb = b.limits ? b.limits[k] : undefined;
    if (String(wa ?? "") === String(wb ?? "")) continue;
    capCount++;
  }
  if (capCount === 1) {
    for (const k of capKeys) {
      const wa = a.limits ? a.limits[k] : undefined;
      const wb = b.limits ? b.limits[k] : undefined;
      if (String(wa ?? "") === String(wb ?? "")) continue;
      // Task 621 audit (run-16, F2): the lookup compared a cap key
      // ("<providerId>_<rank>", e.g. 4khdhub_2160) against p.key ("source_<id>")
      // — it could NEVER match, so every entry rendered the raw key. Match on
      // the provider ID (the part before the last underscore).
      const pid = k.slice(0, k.lastIndexOf("_"));
      const name = (providers().find((p) => p.id === pid) || {}).name || k;
      msgs.push(wb == null || wb === "" ? `Removed cap for ${name}` : `Capped ${name} at ${wb}`);
    }
  } else if (capCount > 1) msgs.push("Per-source caps updated");
  // Order — the reference logs "Reordered providers".
  if (JSON.stringify(a.order || []) !== JSON.stringify(b.order || [])) msgs.push("Reordered providers");
  // Grouping / sort.
  if (a.groupBy !== b.groupBy) msgs.push("Grouping: " + (!b.groupBy || b.groupBy === "none" ? "Off" : b.groupBy));
  if (a.sortBy !== b.sortBy) msgs.push("Sort: " + (b.sortBy || "quality"));
  // Timeout.
  if (Number(a.timeout) !== Number(b.timeout)) msgs.push(`Timeout: ${b.timeout}s`);
  // File size range.
  if (a.minGb !== b.minGb || a.maxGb !== b.maxGb) {
    const has = (b.minGb != null && b.minGb !== "") || (b.maxGb != null && b.maxGb !== "");
    msgs.push(has
      ? `File size range: ${b.minGb ? b.minGb + " GB" : "no min"} – ${b.maxGb ? b.maxGb + " GB" : "no max"}`
      : "File size range cleared");
  }
  // Task 609: the quality-metadata filter ladders + bitrate range — same
  // wording family as the Resolutions message above.
  const classMsg = (label, opts, av, bv) => {
    const changed = opts.some((o) => !!(av || {})[o.key] !== !!(bv || {})[o.key]);
    if (!changed) return;
    const sel = opts.filter((o) => (bv || {})[o.key]).map((o) => o.label);
    msgs.push(`${label}: ` + (sel.length ? sel.join(", ") : "none"));
  };
  classMsg("Source types", sourceTypeOptions, a.sourceTypes, b.sourceTypes);
  classMsg("Codecs", codecOptions, a.codecs, b.codecs);
  classMsg("HDR formats", hdrOptions, a.hdr, b.hdr);
  if (a.minMb !== b.minMb || a.maxMb !== b.maxMb) {
    const hasMb = (b.minMb != null && b.minMb !== "") || (b.maxMb != null && b.maxMb !== "");
    msgs.push(hasMb
      ? `Bitrate range: ${b.minMb ? b.minMb + " Mbps" : "no min"} – ${b.maxMb ? b.maxMb + " Mbps" : "no max"}`
      : "Bitrate range cleared");
  }
  // Seekability + subtitles master.
  if (!!a.noDirect !== !!b.noDirect) msgs.push(b.noDirect ? "Non-seekable files hidden" : "Non-seekable files allowed");
  if (!!a.subsOff !== !!b.subsOff) msgs.push(b.subsOff ? "Subtitles off" : "Subtitles on");
  // Subtitle provider keys.
  for (const sp of SUB_PROVIDERS_UI) {
    const wa = String((a.keys || {})[sp.id] || "").trim();
    const wb = String((b.keys || {})[sp.id] || "").trim();
    if (wa === wb) continue;
    if (!wa && wb) msgs.push(`Added ${sp.name} key`);
    else if (wa && !wb) msgs.push(`Removed ${sp.name} key`);
    else msgs.push(`${sp.name} key updated`);
  }
  // Languages / dual / types / HI / platform.
  const langsEq = (x, y) => JSON.stringify([...(x || [])].sort()) === JSON.stringify([...(y || [])].sort());
  if (!langsEq(a.pLangs, b.pLangs)) msgs.push("Primary languages: " + ((b.pLangs || []).join(", ") || "none"));
  if (!langsEq(a.sLangs, b.sLangs)) msgs.push("Secondary languages: " + ((b.sLangs || []).join(", ") || "none"));
  if (!!a.dual !== !!b.dual) msgs.push(b.dual ? "Dual subtitles on" : "Dual subtitles off");
  const tKeys = ["translated", "retail", "machine", "forced"];
  if (tKeys.some((k) => !!(a.types || {})[k] !== !!(b.types || {})[k])) {
    const on = tKeys.filter((k) => (b.types || {})[k]);
    msgs.push("Subtitle types: " + (on.length ? on.join(", ") : "none"));
  }
  if (a.hi !== b.hi) msgs.push("Hearing impaired: " + (b.hi || "include"));
  if (a.platform !== b.platform) msgs.push("Install platform: " + (b.platform === "webapp" ? "web app" : "app"));
  // Task 396 (P3 hunt): the FebBox ui cookie now feeds the snapshot like every
  // neighboring Sources-tab setting — an add/change/remove gets its row.
  if (a.febbox !== b.febbox) msgs.push(b.febbox ? (a.febbox ? "FebBox cookie updated" : "FebBox cookie added") : "FebBox cookie removed");
  // Task 537: the AI-translation section diffs like every other (reference wording style).
  const trEq = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  if (a.tr && b.tr && !trEq(a.tr, b.tr)) {
    const ta = a.tr, tb = b.tr;
    if (!!ta.on !== !!tb.on) msgs.push(tb.on ? "AI translation on" : "AI translation off");
    if (ta.provider !== tb.provider) msgs.push("AI provider: " + ((TR_PROVIDERS_UI.find((p) => p.id === tb.provider) || {}).label || tb.provider || "none"));
    for (const tp of TR_PROVIDERS_UI) {
      if (!tp.configKey) continue;
      const wa = String((ta.keys || {})[tp.id] || "");
      const wb = String((tb.keys || {})[tp.id] || "");
      if (wa === wb) continue;
      if (!wa && wb) msgs.push(`Added ${tp.label} key`);
      else if (wa && !wb) msgs.push(`Removed ${tp.label} key`);
      else msgs.push(`${tp.label} key updated`);
    }
    if (!!ta.multi !== !!tb.multi) msgs.push(tb.multi ? "AI multi-provider on" : "AI multi-provider off");
    if (trEq(ta.providers, tb.providers) === false) {
      const names = (tb.providers || []).map((id) => (TR_PROVIDERS_UI.find((p) => p.id === id) || {}).label || id);
      msgs.push(names.length ? "AI providers: " + names.join(", ") : "AI providers cleared");
    }
    if (trEq(ta.targets, tb.targets) === false) msgs.push((tb.targets || []).length ? "AI target languages updated" : "AI target languages cleared");
    if (ta.customUrl !== tb.customUrl || ta.customModel !== tb.customModel) msgs.push("AI custom endpoint updated");
    const mk = new Set([...Object.keys(ta.models || {}), ...Object.keys(tb.models || {})]);
    for (const id of mk) {
      const ma = (ta.models || {})[id] || "", mbv = (tb.models || {})[id] || "";
      if (ma !== mbv) msgs.push(`AI model (${(TR_PROVIDERS_UI.find((p) => p.id === id) || {}).label || id}): ${mbv || "provider default"}`);
    }
  }
  // Themes (look) — the reference logs "Theme: <name>" on theme select; the
  // other look fields get one message per settled change (the 700ms debounce
  // collapses slider drags into a single entry). Guarded: a missing look on
  // either side (never in this app — parseLookConfig always fills defaults)
  // must yield NO look entries, not a NaN-comparison flood.
  if (a.look && b.look) {
    const la = a.look, lb = b.look;
    const themeChanged = (la.theme || null) !== (lb.theme || null);
    if (themeChanged) msgs.push("Theme: " + (lb.theme ? ((LOOK_THEMES[lb.theme] || {}).n || lb.theme) : "PhoeniX default"));
    else if (la.bg !== lb.bg) msgs.push("Background: " + (lb.bg === "custom" ? "custom gradient" : lb.bg === "theme" ? "theme" : ((LOOK_BGS[lb.bg] || {}).n || lb.bg)));
    if (la.bgA !== lb.bgA || la.bgB !== lb.bgB || Number(la.bgAng) !== Number(lb.bgAng)) msgs.push("Background gradient updated");
    if (Number(la.hue) !== Number(lb.hue)) msgs.push(`Accent hue: ${lb.hue}°`);
    if (Number(la.sat) !== Number(lb.sat) || Number(la.lit) !== Number(lb.lit)) msgs.push("Accent colour adjusted");
    if (Number(la.shift) !== Number(lb.shift)) msgs.push(`Gradient partner shift: ${lb.shift}°`);
    if (la.font !== lb.font) msgs.push("Font: " + ((LOOK_FONTS[lb.font] || {}).n || lb.font || "PhoeniX"));
    if (Number(la.fs) !== Number(lb.fs)) msgs.push(`Text size: ${lb.fs}%`);
    if (la.surf !== lb.surf) msgs.push("Surface: " + (lb.surf || "solid"));
    if (Number(la.rad) !== Number(lb.rad)) msgs.push(`Roundness: ${lb.rad}px`);
    if (la.dens !== lb.dens) msgs.push("Density: " + (lb.dens || "cozy"));
    // r26: navPos/navLabels are REMOVED (no UI, no state) — never diffed.
    if (Number(la.aur) !== Number(lb.aur)) msgs.push(`Aurora glow: ${lb.aur}%`);
    if (la.anim !== lb.anim) msgs.push("Animation: " + (lb.anim || "none"));
    if (Number(la.animSpd) !== Number(lb.animSpd)) msgs.push(`Animation speed: ${lb.animSpd}%`);
    if (!!la.glow !== !!lb.glow) msgs.push(lb.glow ? "Glow on" : "Glow off");
    // Task 472: the tilt/tiltDeg change-log rows are GONE with the feature —
    // no remaining look key can emit a "3D tilt" row (the snapshot diff is
    // key-exhaustive over LOOK_DEFAULTS, which no longer carry the tilt keys).
    // r32: the Snow/Cursor change-log rows are GONE with their sections —
    // the r24 "no snow, no cursor" exclusion stands.
  }
  return msgs;
}

// ── color helpers (ported: hsl2rgb / luminance / hex conversions) ──
function lookHsl2rgb(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))];
}
function lookLum(rgb) { return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255; }
function lookRgb2hex(rgb) { return "#" + rgb.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join(""); }
// r26: lookHex2hsl is removed with the exact-colour picker (its only
// consumer). lookRgb2hex/lookHsl2rgb/lookLum still power the palette engine.
function lookHexNow(look) { return lookRgb2hex(lookHsl2rgb(look.hue, look.sat, look.lit)); }

// The stock PhoeniX palettes — byte-parity with configure.css :root and
// [data-theme="light"] so look-at-defaults renders EXACTLY the current
// design (user rule: Reset = our own defaults, no visual change).
const PHOENIX_PALETTE = {
  dark: { bg: "#101114", surface: "#17191f", surface2: "#20232b", surface3: "#292d37", text: "#f4f7fb", muted: "#a7afbd", subtle: "#7f8897", line: "#343a46", lineStrong: "#4e5668", accent: "#a9c2ff", accent2: "#c8d6f5", on: "#111827" },
  light: { bg: "#f4f6fa", surface: "#ffffff", surface2: "#edf1f7", surface3: "#e4eaf3", text: "#151821", muted: "#5d6675", subtle: "#7b8493", line: "#d5dce8", lineStrong: "#aeb8ca", accent: "#6f8fd8", accent2: "#8da4dc", on: "#ffffff" },
};
// Derive the full palette for a reference theme + accent HSL. Dark tones use
// the reference's fixed ink colors; light tones the reference's light ink;
// surfaces are mixed off the theme bg. `mix` = linear sRGB mix (0..1 toward
// white), good enough without color-mix in JS.
const mix = (hex, toWhite, amt) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = [n >> 16 & 255, n >> 8 & 255, n & 255].map((c) => Math.round(c + (toWhite ? 255 - c : -c) * amt));
  return "#" + ch.map((c) => c.toString(16).padStart(2, "0")).join("");
};
function lookPaletteFor(look, baseTheme, forceTone) {
  if (!look.theme) {
    // r35: the ink tone follows the EFFECTIVE canvas (forceTone) — a bg
    // override that repaints the canvas light must carry light ink even when
    // the dashboard base is dark (img_5271…5273: white text on Ice). At the
    // stock defaults forceTone === baseTheme, so look-at-defaults is
    // byte-identical to the pre-r35 design.
    const p = PHOENIX_PALETTE[(forceTone || baseTheme) === "light" ? "light" : "dark"];
    // Byte-parity at the stock accent: when the HSL sliders sit at our
    // defaults the STOCK accent hex wins (hsl2rgb rounding would drift
    // #a9c2ff → #a8c7ff). Touch any slider and the computed accent takes
    // over.
    const stockAcc = look.hue === LOOK_DEFAULTS.hue && look.sat === LOOK_DEFAULTS.sat && look.lit === LOOK_DEFAULTS.lit;
    const stockShift = look.shift === LOOK_DEFAULTS.shift;
    return {
      ...p,
      accent: stockAcc ? p.accent : lookHexNow(look),
      accent2: (stockAcc && stockShift) ? p.accent2 : lookRgb2hex(lookHsl2rgb((look.hue + look.shift) % 360, look.sat, look.lit)),
    };
  }
  const th = LOOK_THEMES[look.theme] || LOOK_THEMES.oled;
  // r35: forceTone (the effective canvas tone) wins over the preset's own
  // tone — e.g. OLED + the Ice bg override must read as light ink. Without
  // an override forceTone carries th.tone anyway, so presets are unchanged.
  const dark = forceTone ? forceTone === "dark" : th.tone === "dark";
  const bg = th.bg;
  const accent = lookRgb2hex(lookHsl2rgb(look.hue, look.sat, look.lit));
  const accent2 = lookRgb2hex(lookHsl2rgb((look.hue + look.shift) % 360, look.sat, look.lit));
  return dark ? {
    bg, surface: mix(bg, true, 0.055), surface2: mix(bg, true, 0.10), surface3: mix(bg, true, 0.16),
    text: "#eef5ff", muted: "#8e9bb5", subtle: "#71809c",
    line: "rgba(238,245,255,0.14)", lineStrong: "rgba(238,245,255,0.30)",
    accent, accent2, on: lookLum(lookHsl2rgb(look.hue, look.sat, look.lit)) > 0.42 ? "#06101f" : "#ffffff",
  } : {
    bg, surface: mix(bg, true, 0.5), surface2: mix(bg, true, 0.25), surface3: mix(bg, false, 0.06),
    text: "#0b1a2e", muted: "#566a87", subtle: "#68789a",
    line: "rgba(11,26,46,0.16)", lineStrong: "rgba(11,26,46,0.34)",
    accent, accent2, on: lookLum(lookHsl2rgb(look.hue, look.sat, look.lit)) > 0.42 ? "#06101f" : "#ffffff",
  };
}

function parseLookConfig(raw) {
  const out = { ...LOOK_DEFAULTS };
  let o = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch { return out; } }
  if (!o || typeof o !== "object") return out;
  for (const k of Object.keys(LOOK_DEFAULTS)) {
    if (!(k in o)) continue;
    const d = LOOK_DEFAULTS[k], v = o[k];
    if (typeof d === "boolean") { if (typeof v === "boolean") out[k] = v; }
    else if (typeof d === "number") { const n = Number(v); if (Number.isFinite(n)) out[k] = n; }
    // Task 366 (user img_5280): "auto" is a first-class theme value — the
    // Themes pane offers the "Auto — Follows your device" card, but this gate
    // only accepted null + LOOK_THEMES keys, so every Auto click was silently
    // reverted to the default (dark) here: the card never showed selected and
    // the page never followed the device. Accept it; the resolution to
    // glacier/oled happens at apply time (applyLookToDom) and live via the
    // prefers-color-scheme listener.
    else if (k === "theme") { if (v === null || v === "auto" || v in LOOK_THEMES) out.theme = v; }
    else if (k === "font") { if (v in LOOK_FONTS) out[k] = v; }
    else if (k === "bg") { if (v === "theme" || v === "custom" || v in LOOK_BGS) out[k] = v; }
    else if (k === "surf") { if (["glass", "solid", "outline", "liquid"].includes(v)) out[k] = v; }
    else if (k === "dens") { if (["compact", "cozy", "roomy"].includes(v)) out[k] = v; }
    else if (k === "anim") { if (LOOK_ANIMS.includes(v)) out[k] = v; }
    else if (k === "bgA" || k === "bgB") { // r24 hardening: hex-only — these flow into a CSS gradient string; a crafted config must never inject declarations
      if (typeof v === "string" && /^#[0-9a-fA-F]{3,8}$/.test(v)) out[k] = v;
    }
    else { if (typeof v === "string" && v.length < 16 && /^[A-Za-z0-9_.-]*$/.test(v)) out[k] = v; }
  }
  // numeric ranges
  out.hue = ((Math.round(out.hue) % 360) + 360) % 360;
  out.sat = Math.max(0, Math.min(100, out.sat));
  out.lit = Math.max(25, Math.min(92, out.lit));
  out.shift = Math.max(0, Math.min(180, out.shift));
  out.fs = Math.max(88, Math.min(125, out.fs));
  out.rad = Math.max(6, Math.min(38, out.rad));
  out.aur = Math.max(0, Math.min(100, out.aur));
  out.animSpd = Math.max(40, Math.min(220, out.animSpd));
  out.bgAng = Math.max(0, Math.min(360, out.bgAng));
  // Task 472: the tiltDeg clamp + the r29 legacy 360→0 migration are GONE
  // with the key — tilt/tiltDeg never enter `out` (whitelisted above), so an
  // old saved config carrying them parses to a tilt-free look by construction.
  // r32: snow*/cur* keys are DROPPED (the sections are removed — an old
  // config carrying them must not resurrect the features or leak state).
  delete out.snow; delete out.snowAmt; delete out.snowSpd; delete out.snowSize; delete out.snowWind; delete out.snowShape; delete out.snowCol;
  delete out.cur; delete out.curSize; delete out.curTrail;
  out.lookV = LOOK_DEFAULTS.lookV; // always stamp the CURRENT schema on the parsed result
  return out;
}
// Task 396 (P3 hunt): lookIsDefault DELETED — zero callers since r35 (the look
// reset path uses setLook({ ...LOOK_DEFAULTS, ... }) directly).

// ── r35 effective-canvas ink (user, img_5265…5273 batch: "after applying
// themes and all styles options the titles and options are not properly
// visible … fix for all themes and custom gradients colors setting options
// to show texts, options, settings and boxes") ──
// The ink used to key on the THEME/dashboard tone only, so a background
// override repainting the canvas (Ice / Solid white → light; a custom
// gradient with a light end) left every label, pill, description and card
// title in the previous ink — white-on-white on Ice, washed-out over the
// light end of a viewport-fixed gradient. Three pieces:
//   1. the effective canvas stops + their luminance (lookBgStops),
//   2. ink + surfaces follow that canvas (applyLookToDom),
//   3. a same-geometry readability veil for gradients whose light end
//      washes the ink, plus a soft text halo while it is active
//      (lookReadabilityScrim + [data-look-scrim] CSS).
function lookHex2rgb(hex) {
  let h = String(hex || "").replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  h = h.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return [0, 0, 0];
  const n = parseInt(h, 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
// The effective canvas stops for a bg override (null when bg = "theme"):
// custom → [bgA, bgB]; preset → the literal gradient stops with their
// percent hints so the veil can reuse the exact geometry.
function lookBgStops(look) {
  if (look.bg === "custom") return [{ hex: look.bgA }, { hex: look.bgB }];
  if (look.bg === "theme" || !LOOK_BGS[look.bg]) return null;
  const img = String(LOOK_BGS[look.bg].img || "");
  const out = [];
  // alternation binds the % hint to the LAST branch — wrap the hex options
  const re = /(#[0-9a-fA-F]{8}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})(?:\s+([\d.]+)%)?/g;
  let m;
  while ((m = re.exec(img))) {
    out.push(m[2] !== undefined ? { hex: m[1], pct: parseFloat(m[2]) } : { hex: m[1] });
  }
  return out.length ? out : [{ hex: LOOK_BGS[look.bg].c }];
}

// ── Task 463 — the quickTheme truth helpers ─────────────────────────────
// WHY: applyLookToDom resolves the page's effective ink/canvas tone as
// bgTone || presetTone || baseTheme, but the topbar bulb used to decide ONLY
// off the base theme (stock) or the preset's own tone (look.theme set) — it
// never consulted the CANVAS. With a bg override active (Solid white, Dark
// grey, Ice, a custom gradient…) the override's luminance pins the tone, so
// pressing the bulb flipped the base-theme state back and forth while the
// page rendered pixel-identically forever (reproduced live: Dark-grey
// override, three presses, zero visual change — the exact "no matter how
// much user press it does nothing" report). These two helpers give the
// handler the SAME tone math the applier uses, so the button can honestly
// flip the canvas.

// The effective tone of the rendered page — mirrors applyLookToDom's
// resolution byte-for-byte: a bg override's average luminance wins, then the
// preset's tone ("auto" resolves through prefers-color-scheme exactly like
// the applier does), else the dashboard's own dark/light state.
function effectiveLookTone(look, baseTheme) {
  let themeKey = look.theme;
  if (themeKey === "auto") themeKey = (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) ? "glacier" : "oled";
  const th = themeKey ? LOOK_THEMES[themeKey] : null;
  const stops = lookBgStops(look);
  const lums = stops ? stops.map((s) => lookLum(lookHex2rgb(s.hex))) : null;
  const bgTone = lums ? (lums.reduce((a, b) => a + b, 0) / lums.length > 0.45 ? "light" : "dark") : null;
  return bgTone || (th ? th.tone : baseTheme);
}

// The quickTheme DECISION as a pure function (unit-testable without a DOM):
// snapshot the CURRENT look into the memory slot of its own tone, then
// restore the remembered opposite-tone look — or synthesize one when the
// visitor never had that tone in this session (glacier = light, oled = dark,
// both on the stock canvas so the tone flip is actually visible). The
// r24/r30 laws hold: memory-only (dies on reload like every unsaved
// setting), and the visitor's own look is never destroyed — flipping back
// restores exactly what they had, override included.
const quickThemeMemEmpty = () => ({ light: null, dark: null });
// Task 477 (owner, with the Task-475 revert: "Make all themes and options to
// follow all the settings and option in themes section of configuration ui,
// make it work roundness and everything as per the settings and options for
// all themes, backgrounds, looks and other all option" — measured bug: the
// first opposite-tone flip synthesized from LOOK_DEFAULTS, so a 38px/Liquid/
// Roomy canvas snapped to the stock 10px/Solid/Cozy in the new tone, and the
// remembered-slot restore could resurface an OLD snapshot's geometry after
// the sliders moved): every quickTheme RESULT carries the LIVE Themes-section
// settings. Only the TONE fields differ per side of the flip:
//   • settings that FOLLOW the current sliders/cards (LOOK_GEO_KEYS):
//     fs, font, surf, rad, dens, anim, animSpd, glow, aur;
//   • tone fields that stay per-look: theme (preset key), bg (+ custom
//     gradient colors), accent HSL (hue/sat/lit/shift — preset-owned since
//     the r26 Accent-section removal), uiTheme (set to the target anyway).
// The synthesized side still rides the STOCK canvas (bg: "theme") so the
// tone flip is actually visible, exactly as the r24 contract intended.
const LOOK_GEO_KEYS = ["fs", "font", "surf", "rad", "dens", "anim", "animSpd", "glow", "aur"];
function quickThemeNext(look, baseTheme, mem) {
  const cur = effectiveLookTone(look, baseTheme); // "dark" | "light"
  const target = cur === "dark" ? "light" : "dark";
  const nextMem = { ...mem, [cur]: { ...look, uiTheme: cur } };
  const remembered = nextMem[target];
  const geo = {};
  for (const k of LOOK_GEO_KEYS) geo[k] = look[k];
  const next = remembered
    ? { ...remembered, ...geo, uiTheme: target }
    : { ...LOOK_DEFAULTS, theme: target === "light" ? "glacier" : "oled", ...geo, uiTheme: target };
  return { look: next, uiTheme: target, mem: nextMem, msg: (target === "light" ? "Light" : "Dark") + " preset on" };
}
// The same-geometry veil: dark ink washes where a stop's luminance rises
// past ~0.22 (white text contrast drops under ~3:1); light ink washes where
// a stop falls under ~0.44 — keyed on the MUTED shade (#566a87), the weakest
// text the canvas must carry, not just the primary ink. Each offending stop
// is nudged back toward the readable band by an rgba overlay at the SAME
// angle/stop positions as the canvas gradient — the canvas keeps its hues,
// only the offending luminance range is compressed. Cap 0.62 (dark) / 0.5
// (light) so a gradient never turns into a flat slab.
function lookScrimAlphas(tone, lums) {
  const dark = tone !== "light";
  const alphaFor = (L) => {
    if (dark) return L <= 0.22 ? 0 : Math.min(0.62, (L - 0.22) / Math.max(0.05, L - 0.05));
    return L >= 0.44 ? 0 : Math.min(0.5, (0.44 - L) / 0.44);
  };
  return lums.map(alphaFor);
}
// r36: the veil overlay's own luminance per tone (white wash vs rgba(8,12,20)).
const LOOK_VEIL_LUM = { light: 1, dark: (0.2126 * 8 + 0.7152 * 12 + 0.0722 * 20) / 255 };
// The veiled canvas luminance — what the ink actually sits on after the
// readability veil compresses the offending stops.
function lookVeiledLum(tone, lums, alphas) {
  const t = LOOK_VEIL_LUM[tone !== "light" ? "dark" : "light"];
  const v = lums.map((L, i) => L + (t - L) * (alphas[i] || 0));
  return v.reduce((a, b) => a + b, 0) / (v.length || 1);
}
// r36 (user img_5276…5278 batch: "fix all background setting options to
// show visible text even after applied. Most of the text and word are dim
// using themes and backgrounds settings option"): the r35 ink TONE follows
// the canvas, but the palette's SECONDARY inks (muted/subtle/accent) are
// fixed shades per tone — on mid-luminance canvases (a peach custom
// gradient, a washed preset) they sit at 1.5–2.6:1 = the user's "dim".
// Each secondary ink walks TOWARD the primary ink (same family, stronger
// contrast) until it holds its target ratio against the veiled canvas.
// Accent corrections publish into the SEPARATE --lk-accent-ink token —
// borders, glows, chips and tints keep the user's chosen --accent byte.
function lookInkContrast(hex, textHex, canvasLum, minRatio) {
  const txt = lookHex2rgb(textHex);
  let rgb = lookHex2rgb(hex);
  const ratio = (ink) => { const L = lookLum(ink); return (Math.max(L, canvasLum) + 0.05) / (Math.min(L, canvasLum) + 0.05); };
  if (ratio(rgb) >= minRatio) return lookRgb2hex(rgb);
  for (let k = 0.08; k <= 0.92; k += 0.04) {
    const mixed = rgb.map((c, i) => c + (txt[i] - c) * k);
    if (ratio(mixed) >= minRatio) return lookRgb2hex(mixed);
  }
  return lookRgb2hex(txt);
}
const LOOK_INK_TARGETS = { muted: 3.4, subtle: 2.8, accent: 3.0, accent2: 2.4 };
function lookReadabilityScrim(look, stops, lums, tone) {
  if (!stops || stops.length < 2) return null;
  const alphas = lookScrimAlphas(tone, lums);
  if (!alphas.some((a) => a > 0.04)) return null;
  const img = look.bg === "custom" ? `linear-gradient(${look.bgAng}deg,${look.bgA},${look.bgB})` : String(LOOK_BGS[look.bg]?.img || "");
  const ang = (img.match(/(-?[\d.]+)deg/) || [])[1];
  if (ang === undefined) return null;
  const col = tone !== "light" ? "8,12,20" : "255,255,255";
  const segs = stops.map((s, i) => `rgba(${col},${Math.max(0, alphas[i]).toFixed(3)})${Number.isFinite(s.pct) ? ` ${s.pct}%` : ""}`);
  return `linear-gradient(${ang}deg,${segs.join(",")})`;
}

// ── the DOM applier — mirrors the reference applyLook() ──
// Sets the --lk-* custom properties + data attributes the look CSS layer
// keys on. At OUR defaults every var equals the stock palette, so the page
// renders pixel-identically to the pre-Themes design.
function applyLookToDom(look, baseTheme) {
  const R = document.documentElement;
  // tone resolution: reference preset tone wins; else the dashboard's own
  // dark/light state; "auto" follows the device (reference eff()).
  let themeKey = look.theme;
  if (themeKey === "auto") themeKey = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "glacier" : "oled";
  const th = themeKey ? LOOK_THEMES[themeKey] : null;
  // r35: the effective canvas decides the ink. A bg override (Ice, Solid
  // white, custom gradient) repaints what the user actually SEES — its
  // average luminance picks the tone; presets (bg = "theme") keep theirs.
  const bgStops = lookBgStops(look);
  const stopLums = bgStops ? bgStops.map((s) => lookLum(lookHex2rgb(s.hex))) : null;
  const avgLum = stopLums ? stopLums.reduce((a, b) => a + b, 0) / stopLums.length : null;
  const bgTone = stopLums ? (avgLum > 0.45 ? "light" : "dark") : null;
  const effTone = bgTone || (th ? th.tone : baseTheme);
  // The dashboard's own theme engine still drives data-theme (native inputs,
  // color-scheme, the status embed). A look preset implies its tone — and a
  // bg override implies the canvas tone (r35).
  if (R.dataset.theme !== effTone) { R.dataset.theme = effTone; document.querySelector('meta[name="theme-color"]')?.setAttribute("content", effTone === "light" ? "#f4f6fa" : "#101114"); } // Task 537: the browser chrome follows a look-driven tone (the [theme] effect only covered the base theme)
  let pal = lookPaletteFor({ ...look, theme: themeKey }, baseTheme, effTone);
  // body-level background (theme default / preset gradient / custom).
  let bgImg = pal.bg, bgc = pal.bg;
  if (look.bg === "custom") { bgc = look.bgA; bgImg = `linear-gradient(${look.bgAng}deg,${look.bgA},${look.bgB})`; }
  else if (look.bg !== "theme" && LOOK_BGS[look.bg]) { bgc = LOOK_BGS[look.bg].c; bgImg = LOOK_BGS[look.bg].img; }
  // r36 publish-order fix (user img_5276…5278): the r35 canvas-mixed
  // surfaces were computed AFTER the --lk-* setProperty calls below, so the
  // mixed values never reached the DOM — the selected .on option cards
  // (.thm.on/.fnt.on fall back to opaque var(--surface-2)) kept the raw
  // tone-palette surface (pale #edf1f7 on a dark canvas = the white-on-pale
  // selected card) and no surface ever followed the canvas. The whole
  // override now resolves BEFORE the publishes.
  const scrimAlphas = stopLums ? lookScrimAlphas(effTone, stopLums) : null;
  const canvasLum = stopLums ? lookVeiledLum(effTone, stopLums, scrimAlphas) : null;
  if (stopLums) {
    const avgHex = lookRgb2hex([0, 1, 2].map((i) => Math.round(bgStops.reduce((a, s) => a + lookHex2rgb(s.hex)[i], 0) / bgStops.length)));
    const light = effTone === "light";
    pal = { ...pal,
      bg: bgc,
      surface: light ? mix(avgHex, true, 0.5) : mix(avgHex, true, 0.055),
      surface2: light ? mix(avgHex, true, 0.25) : mix(avgHex, true, 0.10),
      surface3: light ? mix(avgHex, false, 0.06) : mix(avgHex, true, 0.16),
      // r36: secondary inks hold their target contrast against the VEILED
      // canvas (the primary text tone + veil only guaranteed the PRIMARY
      // ink). muted/subtle correct in place; accent/accent-2 corrections
      // publish into --lk-accent-ink/--lk-accent-2-ink so borders, glows,
      // chips and tint fills keep the user's chosen accent bytes.
      muted: lookInkContrast(pal.muted, pal.text, canvasLum, LOOK_INK_TARGETS.muted),
      subtle: lookInkContrast(pal.subtle, pal.text, canvasLum, LOOK_INK_TARGETS.subtle),
    };
    pal.accentInk = lookInkContrast(pal.accent, pal.text, canvasLum, LOOK_INK_TARGETS.accent);
    pal.accent2Ink = lookInkContrast(pal.accent2, pal.text, canvasLum, LOOK_INK_TARGETS.accent2);
  } else {
    // no override: the ink tokens mirror the palette (byte-parity).
    pal.accentInk = pal.accent;
    pal.accent2Ink = pal.accent2;
  }
  R.dataset.look = "on";
  R.dataset.lookSurf = look.surf;
  R.dataset.lookFont = look.font;
  R.dataset.lookAnim = look.anim;
  R.dataset.lookDens = look.dens;
  // r26: look-navpos/look-navlabels are GONE with their options — the nav is
  // permanently stock (top rail, labels on); the CSS hooks were removed.
  R.dataset.lookGlow = look.glow ? "on" : "off";
  // Task 472 (fast-scroll glitch hardening): the aurora layer renders
  // unconditionally, but its three orbs carry will-change:transform + an
  // infinite compositor animation — permanent compositor work and layer
  // memory even at the default --lk-aur:0, competing with content-tile
  // rasterization on iOS during fast flings. The layer is now DISPLAY-GATED
  // on the setting actually being on (see .look-aur CSS); aurora-on rendering
  // is byte-identical, aurora-off users carry zero orb layers.
  R.dataset.lookAur = Number(look.aur) > 0 ? "on" : "off";
  const S = R.style;
  S.setProperty("--lk-bg", pal.bg);
  S.setProperty("--lk-surface", pal.surface);
  S.setProperty("--lk-surface-2", pal.surface2);
  S.setProperty("--lk-surface-3", pal.surface3);
  S.setProperty("--lk-text", pal.text);
  S.setProperty("--lk-muted", pal.muted);
  S.setProperty("--lk-subtle", pal.subtle);
  S.setProperty("--lk-line", pal.line);
  S.setProperty("--lk-line-strong", pal.lineStrong);
  S.setProperty("--lk-accent", pal.accent);
  S.setProperty("--lk-accent-2", pal.accent2);
  // r36: accent as TEXT rides the contrast-corrected token (see CSS
  // --accent-ink); --lk-accent itself stays the user's chosen accent.
  S.setProperty("--lk-accent-ink", pal.accentInk);
  S.setProperty("--lk-accent-2-ink", pal.accent2Ink);
  S.setProperty("--lk-on", pal.on);
  S.setProperty("--lk-radius", look.rad + "px");
  const pads = { compact: [12, 10], cozy: [16, 12], roomy: [22, 18] }[look.dens] || [16, 12];
  S.setProperty("--lk-pad", pads[0] + "px");
  S.setProperty("--lk-gap", pads[1] + "px");
  S.setProperty("--lk-fs", String(look.fs));
  const F = LOOK_FONTS[look.font] || LOOK_FONTS.phoenix;
  S.setProperty("--lk-font-head", F.h + ",system-ui,sans-serif");
  S.setProperty("--lk-font-body", F.b + ",system-ui,sans-serif");
  S.setProperty("--lk-accent-hue", String(look.hue));
  S.setProperty("--lk-anim-spd", String(100 / look.animSpd));
  S.setProperty("--lk-aur", look.aur === 0 ? "0" : String(Math.min(0.7, (look.aur / 100) * 0.34 * (th ? th.k : 1))));
  // r35: readability veil — a viewport-FIXED gradient puts its light end
  // behind the text at EVERY scroll position; when any stop washes the
  // chosen ink, a same-geometry overlay compresses the offending luminance
  // back into the readable band (canvas hues preserved), and the
  // [data-look-scrim] CSS adds a soft ink-contrast text halo while on.
  const scrim = lookReadabilityScrim(look, bgStops, stopLums, effTone);
  S.setProperty("--lk-bgscrim", scrim || "none");
  R.dataset.lookScrim = scrim ? "on" : "off";
  S.setProperty("--lk-bgimg", bgImg);
  S.setProperty("--lk-bgc", bgc);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bgc);
}

// ── Task 198: library transport helpers ──
// LIB_KEYS are the library fields embedded in the SAVED config payload.
// They must NEVER appear in: URL-embedded install segments (manifestPath
// strips them — a version list would balloon the URL past browser limits),
// version snapshots (stripLibraries — nesting versions inside versions
// would grow the payload exponentially), or URL store POSTs.
// Task 386: formatter_active_id records WHICH saved format is applied so a
// reload/login re-marks it applied even if the pair's exact bytes ever drift
// (the user law: an applied format stays applied until the user picks
// another one) — it rides the same library transport rules.
const LIB_KEYS = ["formatter_templates", "local_versions", "activated_version_id", "formatter_active_id"];
const LIB_VERSION_CAP = 20;
const LIB_TEMPLATE_CAP = 100;
function stripLibraries(config) {
  if (!config || typeof config !== "object") return {};
  const out = { ...config };
  for (const k of LIB_KEYS) delete out[k];
  return out;
}
// Harden server-restored library shapes. Caps mirror buildConfig() so a
// sanitized restore and a fresh build always compare equal.
function sanitizeLibraries(config) {
  const rawT = Array.isArray(config?.formatter_templates) ? config.formatter_templates : [];
  const templates = rawT
    .filter((t) => t && typeof t === "object" && typeof t.name === "string" && typeof t.description === "string")
    .slice(-LIB_TEMPLATE_CAP)
    .map((t, i) => {
      const entry = {
        id: typeof t.id === "string" && t.id ? String(t.id).slice(0, 48) : `t${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 6)}`,
        label: typeof t.label === "string" ? t.label.slice(0, 120) : "",
        // Task 383: NO character cap on templates (user law — unlimited),
        // superseding Task 382's 15000 mirror of the reference's
        // maxFormatterTemplateLength. The old 400/8000 caps MANGLED every
        // real AIOStreams template (TamTaro's name alone is 829 chars, its
        // description 5582) on every restore: the saved format unselected on
        // re-login (exact-match against the active pair failed) and
        // re-selecting loaded the truncated copy — the reported
        // save→refresh→login corruption loop. Storage is bounded honestly at
        // the DURABLE layer by compressed size (userStore gzip bytea gate),
        // never by mangling user bytes here.
        name: String(t.name),
        description: String(t.description),
      };
      if (typeof t.savedAt === "string") entry.savedAt = t.savedAt;
      return entry;
    });
  const rawV = Array.isArray(config?.local_versions) ? config.local_versions : [];
  const versions = rawV
    .filter((v) => v && typeof v === "object" && typeof v.id === "string" && v.config && typeof v.config === "object")
    .slice(-LIB_VERSION_CAP)
    .map((v) => ({
      id: String(v.id).slice(0, 48),
      label: typeof v.label === "string" ? v.label.slice(0, 120) : "",
      createdAt: typeof v.createdAt === "string" ? v.createdAt : new Date(0).toISOString(),
      config: stripLibraries(v.config), // defensive: never nest libraries
    }));
  const active = typeof config?.activated_version_id === "string" && versions.some((v) => v.id === config.activated_version_id)
    ? config.activated_version_id
    : null;
  // Task 386: the applied-format marker restores with the library — it only
  // counts when the id names a template that actually restored (a deleted or
  // foreign id degrades to the exact-match fallback in applyServerConfig).
  const activeTemplateId = typeof config?.formatter_active_id === "string" && templates.some((t) => t.id === config.formatter_active_id)
    ? config.formatter_active_id
    : null;
  return { templates, versions, activeVersionId: active, activeTemplateId };
}

// Task 232: label → URL slug — the client-side twin of the server's
// versionLabelSlugOf. Used to resolve ?version= gear deep links that carry a
// Task 226-era label slug, and to keep id-matching the primary path.
function versionLabelSlug(label) {
  return String(label || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}
// Task 243→244 REVISION: the `?r=` freshness stamp is GONE from every
// install/copy URL. Rationale: Nuvio-class clients VALIDATE the addon URL —
// nuvioweb throws "Invalid manifest URL (must end with manifest.json)" and
// RN-builds append '/manifest.json' to whatever they get — so a query-stamped
// URL silently breaks or is rejected outright at the user's re-install
// gesture, and the app keeps its OLD stored endpoint (the exact
// "reinstalled and it still shows all sources" report — the re-add never
// landed). Clean manifest.json URLs are accepted by every client. Server-side
// staleness is fully healed by the Task 242/243/244 doctrine (store-wins,
// owner-map rehydration, honest empties), so transport-cache busting is no
// longer worth any client-compat risk. withFreshness SURVIVES in exactly one
// place: the Diagnose link (a /debug/stream URL no client installs).
function withFreshness(urlStr) {
  try {
    const u = new URL(urlStr, window.location.origin);
    u.searchParams.set("r", Date.now().toString(36));
    return u.href;
  } catch { return urlStr; }
}
// Task 233: a hint is "installed in the app" while the app talked to that
// install URL within the last 48 hours (manifest fetch on install / app open /
// update check, or an actual stream call). The user lived the 30-day window:
// they removed an addon from the app and the card kept claiming "In app" for
// weeks. 48h keeps the badge honest for daily-driver installs while fading
// within a couple of days of a removal or an idle addon.
const INSTALL_HINT_FRESH_MS = 48 * 60 * 60 * 1000;

// Task 196: canonical comparison form for "did the live settings change
// since the last save/load". Strips the transport- and server-owned keys —
// sync_id (client transport), lastModified/configVersion (stale-save
// guard), and configHash (the md5 integrity tag userStore embeds INSIDE
// the stored config on every write) — so a loaded server config and a
// freshly built client config compare equal when the settings match.
// Missing any of these strips would light "Unsaved changes" right after a
// clean login/save.
// Task 198: two hardening passes the library payload demands.
//   ① canonJson sorts object keys at EVERY depth — the SQL store keeps config_data
//     as JSONB, which does not preserve nested key order, so a restored
//     library's nested objects would stringify in a different key order
//     than the live build and light a false "Unsaved changes" after login.
//   ② EMPTY library fields canonicalize to ABSENT — configs saved before
//     Task 198 carry no library keys at all; a client with empty libraries
//     must compare CLEAN against them (and stay dirty when its libraries
//     actually hold data, which is the honest unsaved state).
function canonJson(value) {
  if (Array.isArray(value)) return value.map(canonJson);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      const v = value[k];
      if (v === undefined) continue;
      out[k] = canonJson(v);
    }
    return out;
  }
  return value;
}
function stableConfigJson(cfg) {
  try {
    const out = {};
    for (const k of Object.keys(cfg || {}).sort()) {
      if (k === "sync_id" || k === "lastModified" || k === "configVersion" || k === "configHash") continue;
      const v = cfg[k];
      if (LIB_KEYS.includes(k)) {
        // empty library field ≡ absent (pre-Task-198 configs)
        if (k === "activated_version_id" || k === "formatter_active_id") { if (v == null || v === "") continue; }
        else if (Array.isArray(v) && v.length === 0) continue;
      }
      if (v === undefined) continue;
      out[k] = v;
    }
    return JSON.stringify(canonJson(out));
  } catch { return ""; }
}

// ── Task 568: the Stream Badge pack compares SEMANTICALLY in the dirty check ──
// Owner: "when i logged in and open the stream badges section and just check any of the
// tabs without changing any options and settings, it automatically shows unsaved changes …
// only show when the settings and options are change than the configured".
// ROOT CAUSE (measured, not guessed): the chip stages its WHOLE state on pure UI-session
// actions — setTab() saves on every tab switch (S.tab rides the pack, the Task-514 law),
// the category open/close toggle saves (g.open), the badge editor's ✎ saves (S.sel) —
// and buildConfig() emits badge_pack from the STAGED bytes while savedBaseline carries the
// LAST-SAVED pack bytes. badge_pack is a JSON STRING inside the config, so canonJson's
// key-sorting never reaches it: any session-only drift lit "Unsaved changes" on the
// Overview with nothing configured. canonBadgePackForCompare parses the pack and
// canonicalizes it the same way stableConfigJson canonicalizes the config (sorted keys,
// undefined dropped) MINUS what carries no setting semantics:
//   ① session-only fields (tab = which editor tab is open, q = catalog search text,
//     sel = which badge row is selected, titles = the preview sample textarea, and each
//     group's open = category expand state) — browsing these is navigation, not a change;
//   ② heal-default values (measured live: a fresh-chip pack lacks `deletedGroups` and the
//     embed's Task-516 normalize() adds `deletedGroups: []` at boot — staged ≠ committed
//     with ZERO user actions; the same additive class covers every normalize() default:
//     preset 'ash', urlMode 'gist', nround true, corners 'round', fillStyle 'default',
//     colorBy 'group', tone 'color', mono/accent '#8fb4ff', pack null). A field whose
//     value EQUALS the chip's heal default carries the same rendering as an absent field,
//     so both sides drop it — reverting a setting to its default over a SAVED non-default
//     still dirties (the baseline side keeps its non-default value).
// Every REAL setting (badge toggles, colors, styles, renames, moves, imports, deletions,
// url mode, starter pack, tone…) STAYS in the compare, so a real edit still lights the
// banner — the Task-555/556 DB-sync law is untouched. A pack that fails to parse keeps
// its raw bytes (the compare stays byte-exact there — never looser than before).
const BADGE_PACK_SESSION_KEYS = ["tab", "q", "sel", "titles"];
const BADGE_PACK_HEAL_DEFAULTS = { preset: "ash", urlMode: "gist", nround: true, corners: "round", fillStyle: "default", colorBy: "group", tone: "color", mono: "#8fb4ff", accent: "#8fb4ff", pack: null };
function canonBadgePackForCompare(packStr) {
  if (typeof packStr !== "string" || !packStr) return packStr;
  try {
    const s = JSON.parse(packStr);
    if (!s || typeof s !== "object" || Array.isArray(s)) return packStr;
    const out = canonJson(s);
    for (const k of BADGE_PACK_SESSION_KEYS) delete out[k];
    for (const [k, dflt] of Object.entries(BADGE_PACK_HEAL_DEFAULTS)) {
      if (out[k] === dflt || (k === "pack" && out[k] == null)) delete out[k];
    }
    if (Array.isArray(out.deletedGroups) && out.deletedGroups.length === 0) delete out.deletedGroups;
    if (Array.isArray(out.groups)) {
      for (const g of out.groups) { if (g && typeof g === "object" && !Array.isArray(g)) delete g.open; }
    }
    return JSON.stringify(out);
  } catch { return packStr; }
}

// ── Task 226 (img 5089/5090): restore-faithful settings canonicalizer ──
// "Save this change" lit on version cards the moment a version was activated
// or a session loaded, with NOTHING edited. Root cause: the compare ran the
// RAW buildConfig() output against the version snapshot byte-for-byte, while
// the RESTORE path (applyServerConfig) is schema-normalizing — absent source/
// quality keys become OFF, absent max_timeout becomes 15, absent formatter
// pair becomes the default template, "none"/"quality" collapse to unset. Any
// snapshot written before a source shipped (or by an older emit rule — the
// always-on max_timeout, the explicit on/off tiers) held keys the live build
// newly emits or lacked keys it now always emits, so the raw compare faked a
// diff. This canonicalizer maps BOTH sides through the restore's own
// semantics: only settings that would survive a restore→build round-trip
// differently can light the dirty flag now. A real settings edit still flips
// it — a toggled source changes the "on" set, a timeout change moves
// max_timeout, a formatter edit changes the pair.
function canonicalSettingsForCompare(cfg) {
  const out = {};
  const raw = cfg && typeof cfg === "object" ? cfg : {};
  const sourceKeys = new Set(providers().map((p) => p.key));
  const qualityKeys = new Set(qualities.map((q) => q.key));
  for (const [k, v] of Object.entries(raw)) {
    if (sourceKeys.has(k) || qualityKeys.has(k)) {
      // restore semantics: "on"/true → selected; everything else → off
      if (v === "on" || v === true) out[k] = "on";
      continue;
    }
    if (k === "max_timeout") {
      const n = Number(v);
      out.max_timeout = Number.isFinite(n) && n > 0 ? n : 15;
      continue;
    }
    if (k === "min_size_gb" || k === "max_size_gb") {
      const n = Number(v);
      if (v != null && v !== "" && Number.isFinite(n) && n > 0) out[k] = n;
      continue;
    }
    if (k === "group_by") { const s = String(v || "none"); if (s !== "none") out.group_by = s; continue; }
    if (k === "sort_by") { const s = String(v || "quality"); if (s !== "quality") out.sort_by = s; continue; }
    if (k === "provider_order") {
      const list = typeof v === "string" && v.trim() ? v.split(",").map((id) => id.trim()).filter(Boolean) : [];
      if (list.length) out.provider_order = list;
      continue;
    }
    if (k === "subtitles_disabled" || k === "disable_direct" || k === "sub_dual") {
      if (v === "on" || v === true) out[k] = "on";
      continue;
    }
    // Task 266: subtitle provider settings — same restore-faithful shape.
    // Keys are trimmed strings (absent/empty → dropped, mirrors the emit rule
    // "only emit non-empty"); language lists keep the USER'S ORDER (it decides
    // dual pairing), deduped, validated against the known table.
    if (SUB_CONFIG_KEYS.includes(k)) {
      const s = String(v || "").trim();
      if (s) out[k] = s;
      continue;
    }
    // Task 318: the febbox credential participates in dirty-compare exactly
    // like the subtitle keys (trimmed; empty = dropped on both sides).
    if (k === "febbox_ui_token") {
      const s = String(v || "").trim();
      if (s) out[k] = s;
      continue;
    }
    // Task 396 (P2 hunt): the look rides the saved config AND every version
    // snapshot (a saved version carries its own look; activation restores it)
    // — so a Themes-tab edit IS a version diff and must survive the
    // canonicalizer. Compared PARSED (both sides stringify the same object
    // shape; canonJson sorts keys) so whitespace/key-order can never fake a
    // diff; empty/invalid drops like every other restored key.
    if (k === "look") {
      let parsed = null;
      try { parsed = JSON.parse(v); } catch {}
      if (parsed && typeof parsed === "object") out.look = canonJson(parsed);
      continue;
    }
    if (k === "sub_langs_primary" || k === "sub_langs_secondary") {
      const arr = Array.isArray(v) ? v : String(v || "").split(",");
      const codes = [];
      for (const c of arr) {
        const code = String(c || "").trim().toLowerCase();
        if (SUB_LANG_TABLE.some((l) => l.code === code) && !codes.includes(code)) codes.push(code);
      }
      if (codes.length) out[k] = codes;
      continue;
    }
    if (k === "formatter_name") {
      // Task 382: compare the PAIR — the Default state is the empty pair and
      // the legacy pass-through pair ({stream.provider}/{stream.fullTitle})
      // migrates to it, so a live Default never phantom-diffs against a
      // config saved under the old engine (and one-sided keys always emit
      // together, like buildConfig's committed pair does).
      const pair = normaliseFormatterPair(v, cfg.formatter_description);
      if (pair.name.trim() || pair.description.trim()) {
        out.formatter_name = pair.name;
        out.formatter_description = pair.description;
      }
      continue;
    }
    if (k === "formatter_description") continue; // compared with formatter_name above
    // Task 508: the formatter PREVIEW scenario rides the saved config too —
    // the owner's sample-value toggles (Cached/Library/…/SeaDex, sizes,
    // scores) are part of the user's saved configuration and must survive a
    // reload exactly like every other saved surface. Compared PARSED (both
    // sides run the same validator; canonJson sorts keys) so key-order can
    // never fake a diff; absent/invalid drops like every other restored key.
    if (k === "formatter_preview") {
      const restored = parsePreviewInputConfig(v);
      if (restored) out.formatter_preview = canonJson(restored);
      continue;
    }
    if (k.startsWith("quality_limit_")) {
      const n = Number(v);
      if (Number.isFinite(n) && (n > 0 || n === 0)) out[k] = n;
      continue;
    }
    // Task 541 bug hunt: the WHOLE AI-translation family + the subtitle type/HI/platform
    // trio ride the saved config AND every version snapshot (buildConfig emits them,
    // applyServerConfig restores them) — they are version diffs exactly like the subtitle
    // keys. But the fall-through below silently dropped them from BOTH sides, so a version
    // dirty-compare never saw an AI/HI/type/platform edit: "Save into version" replied
    // "already up to date" while nothing was saved, and "Save this change" never lit.
    // Same trim law as SUB_CONFIG_KEYS (empty = dropped on both sides, mirroring emit).
    if (k.startsWith("tr_")) {
      const s = String(v || "").trim();
      if (s) out[k] = s;
      continue;
    }
    if (k === "sub_types") {
      const csv = Array.isArray(v) ? v.filter(Boolean).map((x) => String(x).trim()).filter(Boolean).join(",") : String(v || "").trim();
      if (csv) out[k] = csv;
      continue;
    }
    if (k === "sub_hi") {
      if (v === "exclude" || v === "only") out[k] = v; // the emitted values only (buildConfig never emits "include")
      continue;
    }
    if (k === "sub_platform") {
      if (v === "webapp") out[k] = v; // buildConfig emits only the non-default "webapp"
      continue;
    }
    // Unknown keys: snapshot-era noise the live build no longer emits — they
    // must not fake a diff. Dropped from BOTH sides alike.
  }
  return out;
}

// Task 508 — the saved formatter PREVIEW scenario validator. Takes the raw
// config value (JSON string or object), returns a bounded previewInput shaped
// EXACTLY like applyScenarioInput("movie") (unknown keys dropped, scalars
// type-checked against the template, strings capped at 400, arrays at 16,
// nested parsed/metadata merged over the scenario's own defaults) — or null
// when nothing usable was saved. The template-shape law means future preview
// fields persist automatically without a hand-maintained key list.
function parsePreviewInputConfig(raw) {
  if (raw == null) return null;
  let parsed = null;
  try { parsed = typeof raw === "string" ? JSON.parse(raw) : raw; } catch {}
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const template = applyScenarioInput("movie");
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    // Task 508: the value crosses a trust boundary (saved config JSON) — the
    // prototype-pollution trio never enters the builder
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (!(k in template)) continue;
    const tv = template[k];
    if (typeof tv === "boolean") { out[k] = v === true; continue; }
    if (typeof tv === "number") { const n = Number(v); if (Number.isFinite(n)) out[k] = n; continue; }
    if (typeof tv === "string") { if (typeof v === "string") out[k] = v.slice(0, 400); continue; }
    if (tv && typeof tv === "object" && !Array.isArray(tv) && v && typeof v === "object" && !Array.isArray(v)) {
      const sub = {};
      for (const [sk, sv] of Object.entries(v)) {
        if (sk === "__proto__" || sk === "constructor" || sk === "prototype") continue;
        if (!(sk in tv)) continue;
        if (typeof tv[sk] === "string") { if (typeof sv === "string") sub[sk] = sv.slice(0, 400); }
        else if (typeof tv[sk] === "number") { const n = Number(sv); if (Number.isFinite(n)) sub[sk] = n; }
        else if (typeof tv[sk] === "boolean") sub[sk] = sv === true;
        else if (Array.isArray(tv[sk]) && Array.isArray(sv)) sub[sk] = sv.slice(0, 16);
      }
      out[k] = { ...tv, ...sub };
      continue;
    }
    if (Array.isArray(tv) && Array.isArray(v)) out[k] = v.slice(0, 16);
  }
  // the scenario id must resolve to a known scenario — an unknown one would
  // leave the select dead; fall back to the movie default and keep the
  // restored scalars riding on top of its honest defaults.
  const sid = typeof out.scenario === "string" && PREVIEW_SCENARIOS.some((s) => s.id === out.scenario) ? out.scenario : "movie";
  const base = applyScenarioInput(sid);
  return { ...base, ...out, scenario: sid,
    parsed: { ...base.parsed, ...(out.parsed || {}) },
    metadata: { ...base.metadata, ...(out.metadata || {}) } };
}

// ── stable SYNC ID for anonymous bootstrap installs ──
// Every generated install URL embeds this id (config.sync_id) so the
// URL-embedded bootstrap can seed the store on a miss. Task 196: the page
// no longer POSTs the live config on every change — the store entry under
// this id is only ever (re)written by an explicit Save Configuration (the
// server bridges saved/loaded/updated configs into the store itself), so
// an installed addon picks up changes ONLY when the user saves. Stable per
// browser; saved config versions each get their own id (their entry id) so
// version-link installs stay pinned to their own published snapshot.
function deviceSyncId() {
  try {
    let id = localStorage.getItem(LS.syncId);
    if (!id || !/^[a-zA-Z0-9_-]{4,48}$/.test(id)) {
      const bytes = new Uint8Array(8);
      (window.crypto || {}).getRandomValues?.(bytes);
      if (!bytes[0]) bytes.set([Date.now() & 0xff, (Date.now() >> 8) & 0xff]);
      id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(LS.syncId, id);
    }
    return id;
  } catch {
    // Task 177: add randomness — two browsers falling back in the same
    // millisecond shared one sync id and last-write-wins clobbered each
    // other's store entries.
    return "web" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
}

// ── source registry (fetched from /sources.json at load) ──
// providers: [{ id, name, tags, animeOnly, contentTypes, key }]
let REGISTRY = [];
const providers = () => REGISTRY;
const providerKey = (id) => `source_${id}`;

// ── presets ──
// Task 136: TAG-DRIVEN — a preset's membership is computed from each source's
// /sources.json tags (curated SOURCE_TAGS → instance-declared → derived), so
// a NEWLY ADDED source that carries the right tag ("4K", "Anime", "Fast",
// "Regional"/"Hindi"/"Persian") is selected by the matching preset
// automatically. No hand-maintained id lists to forget when the registry
// grows. `extraIds` preserves legacy curated members the tag predicate
// doesn't match (kept until the audits tag them).
const PRESETS_BY_ID = {
  // Task 185: 4khdhub removed from dev ids — duplicate registration of
  // fourkhdhubone (same scraper); fourkhdhubone joins via its tags.
  dev: { id: "dev", label: "Developer's Choice", ids: ["fourkhdhubone", "moviebox", "hdhub4uv2", "cinewave"] },
  "4k": { id: "4k", label: "4K Cinema", match: (p) => p.tags.includes("4K") },
  fast: { id: "fast", label: "Fast & Light", match: (p) => p.tags.includes("Fast") },
  regional: { id: "regional", label: "Regional / South Asian", match: (p) => p.tags.includes("Regional") || p.tags.includes("Hindi") || p.tags.includes("Persian") },
  anime: {
    id: "anime", label: "Anime",
    // Anime-dedicated sources AND movies/series sources that support anime
    // (both carry the "Anime" tag; animeOnly/contentTypes is belt-and-braces
    // for a future source the audits haven't tagged yet).
    match: (p) => p.tags.includes("Anime") || p.animeOnly === true || (Array.isArray(p.contentTypes) && p.contentTypes.includes("anime")),
    // Task 185: legacy extraIds 4khdhub entry removed with the duplicate source.
  },
};
// Resolve a preset's source ids against the CURRENT registry at render time.
function presetIdsFor(preset) {
  // Task 149: EVERY id — static (dev preset) and tag-matched alike — is
  // filtered against the CURRENT registry, so a removed source can never
  // ghost into a preset after being taken out of the addon.
  const known = new Set(REGISTRY.map((p) => p.id));
  const keep = typeof preset.match === "function"
    ? new Set(REGISTRY.filter((p) => preset.match(p)).map((p) => p.id))
    : new Set((preset.ids || []).filter((id) => known.has(id)));
  for (const id of preset.extraIds || []) { if (known.has(id)) keep.add(id); }
  return REGISTRY.filter((p) => keep.has(p.id)).map((p) => p.id);
}
// "Everything" is registry-complete at render time.
const presets = () => [
  ...Object.values(PRESETS_BY_ID).map((preset) => ({ ...preset, ids: presetIdsFor(preset) })),
  { id: "all", label: "Everything", ids: REGISTRY.map((p) => p.id) },
];

// Task 136: parse an imported formatter file into template entries — accepts
// every shape this page exports and the community shares:
//   ① { name, description }                          shared formatter / Export JSON
//   ② { templates: [{ label, name, description }] }  LEGACY pre-368 saved-tab
//                                                    export files still shared
//                                                    around (import stays
//                                                    accepting them forever)
//   ③ [{ name, description }, …]                     array of formatters
// Returns { templates, error: null } or { templates: [], error: "reason" }.
function templatesFromFormatterJson(parsed, fallbackLabel) {
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && Array.isArray(parsed.templates)
      ? parsed.templates
      : parsed && typeof parsed === "object"
        ? [parsed]
        : [];
  const out = [];
  for (const raw of list) {
    const name = typeof raw?.name === "string" ? raw.name : "";
    const description = typeof raw?.description === "string" ? raw.description : "";
    if (!name.trim() && !description.trim()) continue;
    out.push({
      label: typeof raw?.label === "string" && raw.label.trim() ? raw.label.trim() : fallbackLabel,
      name, description,
    });
  }
  if (!out.length) return { templates: [], error: "no usable \"name\" or \"description\" template" };
  return { templates: out, error: null };
}

const qualities = [
  { key: "res_2160", rank: 2160, label: "4K", hint: "2160p" },
  { key: "res_1440", rank: 1440, label: "1440p", hint: "QHD" },
  { key: "res_1080", rank: 1080, label: "1080p", hint: "Full HD" },
  { key: "res_720", rank: 720, label: "720p", hint: "HD" },
  // Task 521 (owner: "add more quality selection option 576p 240p, 144p and unknown"): the
  // ladder grows five tiers. 576p sits between 720p and 480p (PAL SD); 240p/144p extend the
  // low end (previously heights <360p had NO tier — they fell to rank 0 and were dropped
  // whenever any whitelist was active, and uncappable); Unknown is the explicit tier for
  // streams that carry NO resolution tag anywhere in the metadata (resolver: meta.height 0,
  // or the display-fallback guess marked heightGuess) — the owner's "even if its 8k, 4k if
  // the resolution tags is not present" law. The main grid, the per-source caps drawer,
  // the save/restore loops and the reset "Clear" are generic over this array, so every
  // new tier rides every surface with zero further UI wiring.
  { key: "res_576", rank: 576, label: "576p", hint: "PAL SD" },
  { key: "res_480", rank: 480, label: "480p", hint: "SD" },
  { key: "res_360", rank: 360, label: "360p", hint: "Low data" },
  { key: "res_240", rank: 240, label: "240p", hint: "Tiny data" },
  { key: "res_144", rank: 144, label: "144p", hint: "Minimum" },
  { key: "res_unknown", rank: "unknown", label: "Unknown", hint: "No resolution tag" },
];

const timeoutOptions = [
  { value: 5, label: "5s", hint: "Speedy" },
  { value: 10, label: "10s", hint: "Fast" },
  { value: 15, label: "15s", hint: "Balanced" },
  { value: 30, label: "30s", hint: "Thorough" },
  { value: 45, label: "45s", hint: "Patient" },
];

// ── Task 609: quality-metadata FILTER ladders (the pengu.uk set, minus
// Resolutions which keeps its own `qualities` array above) ──
// Owner: "instead of preference make it filtering like our resolutions ... if
// user doesn't select the blueray and webdl then don't show the streams which
// is blueray and webdl ... add option for unknown for all those new options".
// Same shape/laws as `qualities`: every option is emitted on/off explicitly,
// the Unknown tier is the explicit class for cards whose metadata carries NO
// tag of that ladder, and the server clones the res_* whitelist law
// (addonConfig.cjs SOURCE_TYPE_CLASSES / CODEC_CLASSES / HDR_CLASSES — keep
// the class tokens in sync with those tables and with StreamResolver's
// classifiers).
const sourceTypeOptions = [
  { key: "stype_remux", label: "Remux", hint: "BluRay remux" },
  { key: "stype_bluray", label: "BluRay", hint: "BluRay / BRRip / BDRip" },
  { key: "stype_webdl", label: "WEB-DL", hint: "Streaming download" },
  { key: "stype_webrip", label: "WEBRip", hint: "Streaming rip" },
  { key: "stype_hdtv", label: "HDTV", hint: "TV capture" },
  { key: "stype_hdrip", label: "HDRip", hint: "HD rip" },
  { key: "stype_dvdrip", label: "DVDRip", hint: "DVD rip" },
  { key: "stype_cam", label: "CAM", hint: "Theatre cam" },
  { key: "stype_ts", label: "TS", hint: "Telesync" },
  { key: "stype_tc", label: "TC", hint: "Telecine" },
  { key: "stype_scr", label: "SCR", hint: "Screener" },
  { key: "stype_unknown", label: "Unknown", hint: "No source-type tag" },
];
const codecOptions = [
  { key: "vcodec_av1", label: "AV1", hint: "Next-gen" },
  { key: "vcodec_hevc", label: "HEVC", hint: "H.265 / x265" },
  { key: "vcodec_avc", label: "AVC", hint: "H.264 / x264" },
  { key: "vcodec_vc1", label: "VC-1", hint: "SMPTE VC-1" },
  { key: "vcodec_xvid", label: "XviD", hint: "MPEG-4 ASP" },
  { key: "vcodec_divx", label: "DivX", hint: "MPEG-4 ASP" },
  { key: "vcodec_mpeg4", label: "MPEG-4", hint: "Part 2 visual" },
  { key: "vcodec_unknown", label: "Unknown", hint: "No codec tag" },
];
const hdrOptions = [
  { key: "hdr_dv", label: "DV", hint: "Dolby Vision" },
  { key: "hdr_hdr10p", label: "HDR10+", hint: "Dynamic metadata" },
  { key: "hdr_hdr10", label: "HDR10", hint: "Static HDR" },
  { key: "hdr_hdr", label: "HDR", hint: "Generic HDR / HLG" },
  { key: "hdr_sdr", label: "SDR", hint: "Standard range" },
  { key: "hdr_unknown", label: "Unknown", hint: "No HDR tag" },
];

// ── Task 266: official subtitle providers (Subtitles tab) ──
// Mirror of the server-side SUB_PROVIDERS table (src/utils/subtitleProviders.js).
// Each provider is integrated DIRECTLY with its official API and gets its own
// key box; the Test API key button validates every pasted key in real time.
// Task 270 (user): exactly four providers (OpenSubtitles removed completely)
// and these Get key URLs.
const SUB_PROVIDERS_UI = [
  { id: "subsource", name: "SubSource", site: "https://subsource.net", keyUrl: "https://subsource.net/", configKey: "subsource_api_key", hint: "subsource.net" },
  { id: "subdl", name: "SubDL", site: "https://subdl.com", keyUrl: "https://subdl.com/", configKey: "subdl_api_key", hint: "subdl.com" },
  { id: "wyzie", name: "Wyzie Subs", site: "https://sub.wyzie.io", keyUrl: "https://store.wyzie.io/redeem", configKey: "wyzie_api_key", hint: "free key at store.wyzie.io/redeem" },
  { id: "jimaku", name: "Jimaku", site: "https://jimaku.cc", keyUrl: "https://jimaku.cc/", configKey: "jimaku_api_key", hint: "jimaku.cc (anime subs — romaji/english/japanese titles)" },
  // Task 426 (StremioSubMaker port): the fifth keyed provider — Subs.ro,
  // Romanian-focused inventory (ro/en/ita/fra/ger/ung/gre/por/spa).
  { id: "subsro", name: "Subs.ro", site: "https://subs.ro", keyUrl: "https://subs.ro/api", configKey: "subsro_api_key", hint: "subs.ro — Romanian-first inventory (ro, en, it, fr, de, hu, el, pt, es)" },
];
const SUB_CONFIG_KEYS = SUB_PROVIDERS_UI.map((p) => p.configKey);
const SUB_KEY_IDS = SUB_PROVIDERS_UI.map((p) => p.id);
// ── Task 426: AI translation providers (SubMaker port, Experimental) ──
// Mirror of the server-side TR_PROVIDERS table (src/utils/subtitleTranslation.js).
// One provider is ACTIVE (trProvider); its key box rides below the picker.
// googletranslate needs no key; custom needs a base URL + model.
// Task 468: UI mirror of the server's humanizeModelLabel — curated registry
// ids and a saved pick outside the loaded catalog still get organized titles
// ("gemini-3-flash-preview" → "Gemini 3 Flash (preview)") without a network
// round trip; live catalog rows carry the provider's own label from the API.
const TR_MODEL_HUMAN_EDGE = (w) => {
  if (/^[\d.]+$/.test(w)) return w;
  const brand = { openai: "OpenAI", xai: "xAI", deepseek: "DeepSeek", gemini: "Gemini" }[w.toLowerCase()];
  if (brand) return brand;
  if (/^(it|ai|gpt|hl|bge|sdxl|sd3|x0)$/i.test(w)) return w.toUpperCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};
const humanizeModelLabel = (id) => {
  const s = String(id || "").trim();
  if (!s) return "";
  let label = s.replace(/:free$/i, "");
  label = label.replace(/\.(v\d+)/i, " $1");
  label = label.split("/").map((seg) => seg.replace(/[-_]+/g, " ").trim().split(/\s+/).map(TR_MODEL_HUMAN_EDGE).join(" ")).join(" — ");
  if (/preview/i.test(s)) label = `${label.replace(/\s*preview\s*$/i, "")} (preview)`;
  if (/:free$/i.test(s)) label = `${label} (free)`;
  return label || s;
};
const TR_PROVIDERS_UI = [
  // defaultModel mirrors the SERVER registry (src/utils/subtitleTranslation.js
  // TR_PROVIDERS — Task 437 refresh, memory §2165 model half-life). Task 466:
  // `models` = the curated fallback list (verified entries only — the LIVE
  // catalog loads through /api/subtitles/tr-models with the user's own key
  // and is the real list); `modelListable` mirrors the server flag so the
  // select renders only where a catalog can actually be listed.
  // Task 445 (owner: "add get key option like subtitles providers, make it
  // directly redirect to their real, correct official website for all the
  // providers"): keyUrl = the provider's OFFICIAL API-key page (the exact
  // page where a key is issued — not the marketing site). googletranslate
  // and custom are keyless by design and carry none.
  { id: "gemini", label: "Google Gemini", configKey: "tr_gemini_api_key", keyRequired: true, defaultModel: "gemini-3.1-flash-lite", models: ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3-flash-preview"], modelListable: true, keyUrl: "https://aistudio.google.com/apikey", hint: "aistudio.google.com — free tier available" },
  { id: "openai", label: "OpenAI", configKey: "tr_openai_api_key", keyRequired: true, defaultModel: "gpt-6-luna", models: ["gpt-6-luna"], modelListable: true, keyUrl: "https://platform.openai.com/api-keys", hint: "platform.openai.com" },
  { id: "anthropic", label: "Anthropic Claude", configKey: "tr_anthropic_api_key", keyRequired: true, defaultModel: "claude-haiku-5-5", models: ["claude-haiku-5-5"], modelListable: true, keyUrl: "https://console.anthropic.com/settings/keys", hint: "console.anthropic.com" },
  { id: "deepl", label: "DeepL", configKey: "tr_deepl_api_key", keyRequired: true, defaultModel: "", models: [], modelListable: false, keyUrl: "https://www.deepl.com/your-account/keys", hint: "free keys end with :fx" },
  { id: "deepseek", label: "DeepSeek", configKey: "tr_deepseek_api_key", keyRequired: true, defaultModel: "deepseek-flash", models: ["deepseek-flash"], modelListable: true, keyUrl: "https://platform.deepseek.com/api_keys", hint: "platform.deepseek.com" },
  { id: "xai", label: "xAI (Grok)", configKey: "tr_xai_api_key", keyRequired: true, defaultModel: "grok-4.7", models: ["grok-4.7"], modelListable: true, keyUrl: "https://console.x.ai", hint: "console.x.ai" },
  { id: "mistral", label: "Mistral", configKey: "tr_mistral_api_key", keyRequired: true, defaultModel: "mistral-small-latest", models: ["mistral-small-latest"], modelListable: true, keyUrl: "https://console.mistral.ai/api-keys", hint: "console.mistral.ai" },
  { id: "openrouter", label: "OpenRouter", configKey: "tr_openrouter_api_key", keyRequired: true, defaultModel: "openai/gpt-6-luna", models: ["openai/gpt-6-luna", "nvidia/nemotron-3.5-lightning:free", "recursive/flint-v1.0:free"], modelListable: true, keyUrl: "https://openrouter.ai/settings/keys", hint: "openrouter.ai — one key, many models" },
  { id: "cfworkers", label: "Cloudflare AI", configKey: "tr_cloudflare_api_key", keyRequired: true, defaultModel: "@cf/meta/llama-3.1-8b-instruct-fp8", models: ["@cf/meta/llama-3.1-8b-instruct-fp8"], modelListable: true, keyUrl: "https://dash.cloudflare.com/profile/api-tokens", hint: "key format: ACCOUNT_ID|API_TOKEN" },
  { id: "googletranslate", label: "Google Translate", configKey: "", keyRequired: false, defaultModel: "", models: [], modelListable: false, hint: "no key needed — unofficial free endpoint (Google IP-throttles some datacenter hosts; a keyed provider is the reliable path there)" },
  // Task 468 (owner order): the subtitlecat.com translate engine as a keyless
  // lane — their own measured method (translate.js dials the free Google web
  // endpoint line-by-line); rides the server's 4-method walk.
  { id: "subtitlecat", label: "SubtitleCat Translate", configKey: "", keyRequired: false, defaultModel: "", models: [], modelListable: false, hint: "no key — subtitlecat.com's translate engine (free Google web endpoint, line-by-line; covers ~all Google languages incl. Nepali)" },
  { id: "custom", label: "Custom (OpenAI-compatible)", configKey: "tr_custom_api_key", keyRequired: false, defaultModel: "", models: [], modelListable: true, hint: "Ollama / LM Studio / LocalAI — needs base URL + model" },
];
const TR_PROVIDER_IDS_UI = TR_PROVIDERS_UI.map((p) => p.id);
// Task 466 (owner: "integrate the their built in subtitles provider that
// doesn't need any api keys like the subtitles database and stremio community
// subs"): the keyless layer rendered as REAL provider cards with live status
// chips (the engine has served them since Task 426 — they now SHOW, with an
// honest up/down probe per layer instead of a silent rider). The other four
// built-in layers ride the same probe group.
const KEYLESS_PROVIDERS_UI = [
  { id: "tsdb", name: "The Subtitle Database", site: "https://api.thesubtitledb.org", hint: "built-in — no key needed · api.thesubtitledb.org (imdb/tmdb lookup, multi-language)" },
  { id: "scs", name: "Stremio Community Subs", site: "https://stremio-community-subtitles.top", hint: "built-in — no key needed · community hash/filename-matched subs for all languages" },
];
const KEYLESS_GROUP_UI = [
  { id: "osv3", name: "OpenSubtitles V3 (Stremio mirror)" },
  { id: "osub", name: "OpenSubtitles (anonymous XML-RPC)" },
  { id: "granite", name: "Granite (keyless scraper)" },
  { id: "natsuki", name: "Natsuki (keyless scraper)" },
  { id: "subtitlecat", name: "SubtitleCat (keyless scraper)" },
];

// Task 450: verdict classes for the test chips — the old binary shape
// headlined EVERY failure "Invalid", which blamed the owner's VALID Gemini
// key while Google answered a transient 503 'high demand' (measured on prod
// v1.9.239; the real reason only lived in the hover title, invisible on
// mobile). The server now stamps verdictClass on each AI verdict; these
// helpers use it (or classify from the message when an older cached server
// omits it) and map classes to honest headlines + chip colors:
//   Valid (green) · Invalid = auth only (red) · Quota / Busy / Restricted
//   (amber — the key is NOT the problem) · Error (red, cause unclear).
const trVerdictClass = (v) => {
  if (!v || typeof v !== "object") return "error";
  if (v.valid) return "valid";
  if (typeof v.verdictClass === "string" && v.verdictClass) return v.verdictClass;
  const m = String(v.message || "");
  if (/HTTP 401\b|API_KEY_INVALID|API key not valid/i.test(m)) return "auth";
  if (/HTTP 429\b|\bquota/i.test(m)) return "quota";
  if (/HTTP 403\b|PERMISSION_DENIED|has not been used in project|is disabled|location is not supported/i.test(m)) return "restricted";
  if (/HTTP 5\d\d\b|high demand|aborted due to timeout|timed out|timeout/i.test(m)) return "capacity";
  return "error";
};
const TR_CHIP_TEXT = { valid: "Valid", auth: "Invalid", quota: "Quota", capacity: "Busy", restricted: "Restricted", error: "Error", retry: "Retry" };
const TR_CHIP_CLASS = { valid: "is-ok", auth: "is-bad", quota: "is-warn", capacity: "is-warn", restricted: "is-warn", error: "is-bad", retry: "is-muted" };
// Task 268 (user): the Subtitles save-gate warning shows this EXACT text,
// same to same, never reworded — "for subtitle warning only" (no other
// warning text in the app may change).
// Task 285 r18: the old SUB_SAVE_GATE_MSG hard blocker is GONE — the keyless
// layer serves subtitles with zero keys, and rejected keys warn (not block).

// Task 285 r4 (user img_5164/5165 + "login uuid showed 502 first, retried and
// it logged in"): Render's free tier spins the service down after idle time —
// the FIRST request after a wake can die with a 502/503/504 from Render's
// router while the container boots, and a booting service can also just HANG
// (no response at all). Both dashboard-critical account calls (login, save)
// previously fired ONE bare fetch: a cold-start 502 surfaced as "Load failed
// (502)" / "Save failed (502)" and needed a manual retry — and a failed SAVE
// is the silent killer: the user's typed subtitle settings never reached the
// account row, so the addon kept serving keys=0/primary=0/secondary=0/dual=0
// no matter what the screen showed. Every dashboard account call now rides
// this helper: 30s per-attempt timeout + up to 8 attempts with STAGED backoff,
// retrying ONLY the cold-start classes (502/503/504 + network/abort errors).
// Real validation failures (400/401/403) and the stale-save 409 are NEVER
// retried — they return exactly as before. onRetry(attempt, status) lets the
// dialogs show "Server waking up — retrying" instead of a dead error.
//
// r21 (img_5187 "Server waking up (HTTP 502) — retrying (2/3)"): the r4 retry
// budget (3 attempts, 1.5s/3s backoff ≈ 5s total) EXHAUSTED long before a
// real wake completed — Render's free-tier boot runs 30-60s+ (container
// provision + module import on the 0.1-CPU tier), so all 3 attempts 502'd
// while the instance was still coming up. The window is now sized for the
// WORST wake: 8 attempts × 30s timeout with staged backoff (3/5/8/12/15/15/15s
// ≈ 73s of waits + request time ≈ 80-90s of coverage), and the dialog copy no
// longer pretends it takes 3 tries. The server ALSO self-pings every 10 min
// now (r21), making wakes rare in the first place — this is the safety net
// for deploys and infra hiccups.
const WAKE_RETRY_STATUS = new Set([502, 503, 504]);
const WAKE_BACKOFF_MS = [3000, 5000, 8000, 12000, 15000, 15000, 15000];
// ── Task 453 (owner: "make it login extremely fast and without latency") ──
// The server already self-pings every 10 min (anti-hibernate), but a wake can
// still be in progress right after a deploy/infra restart when the user opens
// the Load Saved Configuration dialog. One light INBOUND request at the moment
// the dialog opens (and when a suspended mobile tab becomes visible again)
// starts the wake BEFORE the user finishes typing — their first real Load
// press then rides a boot that began seconds earlier, shaving the worst part
// of the cold-start wait. Fire-and-forget, never awaited, never retried, and
// the resume ping is throttled to one per 5 min so tab-switching stays free.
let phoenixWakeLastAt = 0;
function wakePing(force) {
  const now = Date.now();
  if (!force && now - phoenixWakeLastAt < 5 * 60 * 1000) return;
  phoenixWakeLastAt = now;
  try { fetch("/manifest.json", { cache: "no-store" }).catch(() => {}); } catch { /* never surfaces */ }
}
// ── Task 586 (owner: "its taking more than a minute and still not logging … do
// faster login with server"): MEASURED root cause before a line moved. (1) The
// awake login itself is fast — production POST /api/config/load with dummy
// credentials answers 401 in 1.3-5.2s (DB+bcrypt path, 3 runs). (2) The killer
// is the Render free-tier COLD BOOT (60-120s+): during boot the router either
// fast-502s the attempt or holds it, and the r21 budget burned ALL 8 attempts
// in ~73s of staged backoff + ~0-1s per fast-502 attempt — the boot outlived
// the budget, so login FAILED outright ("more than a minute and still not
// logging", the (2/8) screenshot). Fix: a WAKE-PROBE phase, opt-in per call
// (wakeProbeMs > 0 — ONLY the login uses it today; every other call site keeps
// the exact r21 behavior). On a wake-class failure the fetch stops burning
// attempt slots and instead light-probes /manifest.json every 2.5s (the same
// light route the server's self-ping uses); the moment ONE probe answers 200
// the real request fires immediately — login lands ≤2.5s after boot completion
// instead of failing. Budget 240s > worst measured boot; probes never consume
// attempts, and non-wake statuses (400/401/409/500) return exactly as before.
function wakeProbeOnce(url, timeoutMs) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  return fetch(url, { cache: "no-store", ...(ctrl ? { signal: ctrl.signal } : {}) })
    .then((r) => r.ok === true)
    .catch(() => false)
    .finally(() => { if (timer) clearTimeout(timer); });
}
// ── Task 634 (owner: "server takes more than 1 minutes every time when user
// tries to login … verify in production for multiple times") — MEASURED from
// the owner's own screen recording (89.9s, 02:32): Load pressed at ~13s, the
// button sat on "Loading…" for a FULL 30s while the first login POST hung
// against a server that was coming back up (a deploy restart window — commits
// 18:43Z/18:58Z/19:03Z/19:21Z/19:28Z bracket the recording), THEN the wake-
// probe phase ran ~32s more. Total ≈ 74s. The first attempt's 30s timeout is
// dead weight whenever the server is actually DOWN: no response can arrive,
// so waiting it out only delays the probes that already know how to find the
// boot. The DOWN-WATCH runs the same light probe CONCURRENTLY with the first
// attempt (wakeProbeMs>0 callers = the login only): two consecutive probe
// failures prove the server is not answering anything, so the pending attempt
// is aborted immediately and the flow lands in the proven wake-probe phase —
// login fires ≤2.5s after the server's first 200 instead of ≤32.5s. When the
// probes ANSWER (the measured degraded-Turso class: the login itself can take
// 3.6→22.3s while /health holds 0.21s) the watch never aborts — a slow-but-
// alive login keeps its full 30s window. Probe budget inside the watch is
// capped at 5s each so the worst case (router holding every request) still
// aborts by ~10s instead of burning the full 30s.
function startLoginDownWatch(ctrl, probeUrl, probeTimeoutMs) {
  let stopped = false;
  (async () => {
    let fails = 0;
    while (!stopped) {
      const ok = await wakeProbeOnce(probeUrl, Math.min(probeTimeoutMs, 5000));
      if (stopped) return; // the attempt settled on its own — the watch stands down
      fails = ok ? 0 : fails + 1;
      if (fails >= 2) { try { ctrl.abort(); } catch { /* already aborted */ } return; }
    }
  })();
  return () => { stopped = true; };
}
async function fetchResilient(url, opts = {}, { attempts = 8, timeoutMs = 30000, onRetry, onWake, wakeProbeMs = 0, probeUrl = "/manifest.json", probeEveryMs = 2500, probeTimeoutMs = 10000 } = {}) {
  let wakeDeadline = 0;
  for (let i = 1; ; i++) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    // Task 634: the down-watch rides ONLY the first attempt (later attempts
    // fire right after a probe proved the server up) and only for callers
    // that opted into wake-probing — every other call site is byte-untouched.
    let stopDownWatch = null;
    if (i === 1 && wakeProbeMs > 0 && ctrl) stopDownWatch = startLoginDownWatch(ctrl, probeUrl, probeTimeoutMs);
    try {
      const res = await fetch(url, { ...opts, ...(ctrl ? { signal: ctrl.signal } : {}) });
      if (WAKE_RETRY_STATUS.has(res.status) && i < attempts) {
        if (onRetry) onRetry(i, res.status);
        if (wakeProbeMs > 0) {
          if (!wakeDeadline) wakeDeadline = Date.now() + wakeProbeMs;
          for (;;) {
            const now = Date.now();
            if (now >= wakeDeadline) return res; // boot outlived the wake budget — surface the real response
            if (onWake) onWake(now - (wakeDeadline - wakeProbeMs));
            if (await wakeProbeOnce(probeUrl, probeTimeoutMs)) break; // server is UP — fire the real attempt now
            await new Promise((r) => setTimeout(r, Math.min(probeEveryMs, Math.max(1, wakeDeadline - Date.now()))));
          }
          continue;
        }
        await new Promise((r) => setTimeout(r, WAKE_BACKOFF_MS[Math.min(i - 1, WAKE_BACKOFF_MS.length - 1)]));
        continue;
      }
      return res;
    } catch (e) {
      if (i >= attempts) throw e;
      if (onRetry) onRetry(i, 0);
      if (wakeProbeMs > 0) {
        if (!wakeDeadline) wakeDeadline = Date.now() + wakeProbeMs;
        for (;;) {
          const now = Date.now();
          if (now >= wakeDeadline) throw e; // boot outlived the wake budget — surface the real error
          if (onWake) onWake(now - (wakeDeadline - wakeProbeMs));
          if (await wakeProbeOnce(probeUrl, probeTimeoutMs)) break; // server is UP — fire the real attempt now
          await new Promise((r) => setTimeout(r, Math.min(probeEveryMs, Math.max(1, wakeDeadline - Date.now()))));
        }
        continue;
      }
      await new Promise((r) => setTimeout(r, WAKE_BACKOFF_MS[Math.min(i - 1, WAKE_BACKOFF_MS.length - 1)]));
    } finally {
      if (timer) clearTimeout(timer);
      if (stopDownWatch) stopDownWatch(); // Task 634: the watch stands down the moment the attempt settles
    }
  }
}

// ── Task 601 (owner: "fix this circled loading shows after our loading anime
// animation, remove that circled loading screen before showing the logging box
// and before showing configuration ui for fresh and new"): the boot-critical
// /sources.json fetch used to START inside the App's mount-time effect — i.e.
// only AFTER the boot-eyes choreography handed off — so the sources-registry
// spinner always painted between the splash and the dashboard. The fetch now
// starts at BUNDLE EXECUTION (parallel with the ~7.6s eyes choreography), and
// the splash's removal is HELD until this promise settles (boot-eyes.js
// holdUntil): the app mounts BEHIND the opaque splash, the registry gate's
// spinner renders where nobody can see it, and the dashboard/logging box
// appear the moment data is ready. The first effect run consumes THIS promise
// (no duplicate network call); a retry tick (honest error card → Try again)
// re-fetches fresh.
let REGISTRY_FETCH_TICK0 = null;
function startRegistryFetchTick0() {
  if (!REGISTRY_FETCH_TICK0) {
    // Task 630 (owner: "after showing welcome to Phoenix make it open the
    // configuration ui page instantly fast without latency"): boot-eyes.js
    // starts the /sources.json fetch at INTRO START (window.__phoenixRegis
    // tryEarly), in parallel with THIS bundle's download — previously the
    // fetch waited for the bundle to download+execute first, and the splash
    // hold waits for exactly this fetch, so WELCOME sat on screen for the
    // whole bundle+registry tail. Adopt the early attempt as tick 0 when it
    // is present and carries the registry (an array): the hold and the
    // mount effect consume the SAME promise — no duplicate network call.
    // A failed/absent early attempt (non-ok, abort at 10s, network error,
    // boot-eyes never ran) falls back to the exact pre-Task-630 resilient
    // path — never worse than before, never fabricated data (the early
    // promise resolves null on failure, real bytes only on r.ok).
    const early = (typeof window !== "undefined" && window.__phoenixRegistryEarly) || null;
    const runResilient = () => fetchResilient("/sources.json", { cache: "no-store" }, { attempts: 4, timeoutMs: 20000 })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("registry"))));
    REGISTRY_FETCH_TICK0 = early
      ? early.then((data) => (Array.isArray(data) && data.length ? data : runResilient()))
      : runResilient();
  }
  return REGISTRY_FETCH_TICK0;
}
startRegistryFetchTick0();
// ── Task 384 (user: "Fix the sync properly like before"): the sync TRANSPORT
// layer for UNLIMITED templates. Task 383 removed every character cap and made
// the honest boundary the COMPRESSED durable row (512KB gzip-9), but the
// request itself still traveled as RAW JSON under the server body parser's
// 4mb cap: a legal dense-template config (measured seed: 74 sources + a
// 900KB emoji pair + saved formats + version snapshots = 4.9MB raw that
// gzip-9s to 21KB) died at the parser with an opaque 413 — or mid-upload on a
// phone (this fetch's 30s abort) — in BOTH cases before the durable gate
// could run, and the pending-save stash then replayed the same doomed
// payload on every login ("Unsaved changes" forever). The wire now carries
// what the durable gate actually measures: bodies over 1MB travel
// gzip-COMPRESSED (Content-Encoding: gzip — body-parser inflates natively,
// verified against prod), so a multi-MB dense config uploads in a few
// hundred KB and the 30s mobile window is safe again.
function bytesToBase64(buf) {
  const u = new Uint8Array(buf); let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function base64ToBytes(b64) {
  const s = atob(b64); const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
async function gzipString(jsonString) {
  const stream = new Blob([jsonString]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function gunzipBytes(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}
// The request ceiling the SERVER enforces (its body parser's inflated cap —
// keep in sync with src/index.js express.json limit; the durable compressed
// gate downstream stays the honest final boundary).
const MAX_REQUEST_CONFIG_BYTES = 32 * 1024 * 1024;
async function buildJsonRequest(jsonString) {
  // ≤64K chars cannot cross any decision threshold in any encoding — skip the
  // byte measure entirely (byte-identical fast path for the common small save).
  const bytes = jsonString.length <= 65536 ? jsonString.length : new Blob([jsonString]).size;
  if (bytes > 1048576 && typeof CompressionStream !== "undefined") {
    try {
      const buf = await gzipString(jsonString);
      return { headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" }, body: buf, bytes };
    } catch { /* CompressionStream present but failed — raw fallback below */ }
  }
  return { headers: { "Content-Type": "application/json" }, body: jsonString, bytes };
}
// Task 384: stash entries over ~1MB store gzip+base64 ("gz1:" prefix) —
// multi-MB raw configs blew the ~5MB localStorage quota at setItem, so the
// recovery contract silently vanished exactly when it was needed. The flush
// path reads both shapes. (The function itself lives INSIDE the component —
// it reads accountRef/accountBaseRef.)
// Task 285 r4: the canonical "what does this config say about subtitles"
// summary shared by the server-echo compare (save) and the unsaved-changes
// banner. keys = provider key COUNT (never values), langs = lowercase code
// lists, dual = the toggle. The login path feeds it the RAW server config
// map, the save path feeds it the config the client just built — same shape.
function subStateFromConfigMap(config) {
  const keys = SUB_CONFIG_KEYS.filter((k) => typeof config?.[k] === "string" && config[k].trim()).length;
  const csv = (v) => (Array.isArray(v) ? v : String(v || "").split(",")).map((c) => String(c || "").trim().toLowerCase()).filter(Boolean);
  return { keys, primary: csv(config?.sub_langs_primary), secondary: csv(config?.sub_langs_secondary), dual: config?.sub_dual === "on" || config?.sub_dual === true };
}
function subStatesEqual(a, b) {
  return !!a && !!b && a.keys === b.keys && a.dual === b.dual
    && JSON.stringify(a.primary || []) === JSON.stringify(b.primary || [])
    && JSON.stringify(a.secondary || []) === JSON.stringify(b.secondary || []);
}

// Language table (canonical server copy: SUB_LANGUAGES in
// src/utils/subtitleProviders.js). Primary = the languages the addon fetches
// first and pairs as the dual track's main line; Secondary = dual-subtitle
// translation line + extra single tracks. Unlimited selection, user order kept.
const SUB_LANG_TABLE = [
  { code: "en", name: "English", native: "English" },
  { code: "es", name: "Spanish", native: "Español" },
  // Task 285 bug-hunt: the repo's 'spl' language — full repo language-list
  // parity (every stremio-dual-subtitles language selectable).
  { code: "es-419", name: "Spanish (Latin America)", native: "Español latino" },
  { code: "fr", name: "French", native: "Français" },
  { code: "de", name: "German", native: "Deutsch" },
  { code: "it", name: "Italian", native: "Italiano" },
  { code: "pt", name: "Portuguese", native: "Português" },
  { code: "pt-br", name: "Portuguese (Brazil)", native: "Português (Brasil)" },
  { code: "ru", name: "Russian", native: "Русский" },
  { code: "ja", name: "Japanese", native: "日本語" },
  { code: "ko", name: "Korean", native: "한국어" },
  { code: "zh", name: "Chinese", native: "中文" },
  { code: "ar", name: "Arabic", native: "العربية" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "tr", name: "Turkish", native: "Türkçe" },
  { code: "nl", name: "Dutch", native: "Nederlands" },
  { code: "pl", name: "Polish", native: "Polski" },
  { code: "sv", name: "Swedish", native: "Svenska" },
  { code: "no", name: "Norwegian", native: "Norsk" },
  { code: "da", name: "Danish", native: "Dansk" },
  { code: "fi", name: "Finnish", native: "Suomi" },
  { code: "cs", name: "Czech", native: "Čeština" },
  { code: "el", name: "Greek", native: "Ελληνικά" },
  { code: "he", name: "Hebrew", native: "עברית" },
  { code: "hu", name: "Hungarian", native: "Magyar" },
  { code: "id", name: "Indonesian", native: "Bahasa Indonesia" },
  { code: "sr", name: "Serbian", native: "Српски" },
  { code: "sk", name: "Slovak", native: "Slovenčina" },
  { code: "sl", name: "Slovenian", native: "Slovenščina" },
  { code: "th", name: "Thai", native: "ไทย" },
  { code: "uk", name: "Ukrainian", native: "Українська" },
  { code: "vi", name: "Vietnamese", native: "Tiếng Việt" },
  { code: "ro", name: "Romanian", native: "Română" },
  { code: "bg", name: "Bulgarian", native: "Български" },
  { code: "hr", name: "Croatian", native: "Hrvatski" },
  { code: "fa", name: "Persian", native: "فارسی" },
  { code: "bn", name: "Bengali", native: "বাংলা" },
  { code: "ta", name: "Tamil", native: "தமிழ்" },
  { code: "te", name: "Telugu", native: "తెలుగు" },
  { code: "ml", name: "Malayalam", native: "മലയാളം" },
  { code: "kn", name: "Kannada", native: "ಕನ್ನಡ" },
  { code: "mr", name: "Marathi", native: "मराठी" },
  { code: "gu", name: "Gujarati", native: "ગુજરાતી" },
  { code: "pa", name: "Punjabi", native: "ਪੰਜਾਬੀ" },
  { code: "ur", name: "Urdu", native: "اردو" },
  { code: "ne", name: "Nepali", native: "नेपाली" },
  { code: "si", name: "Sinhala", native: "සිංහල" },
  { code: "ms", name: "Malay", native: "Bahasa Melayu" },
  { code: "tl", name: "Filipino", native: "Tagalog" },
  { code: "km", name: "Khmer", native: "ភាសាខ្មែរ" },
  { code: "my", name: "Burmese", native: "မြန်မာ" },
  { code: "ka", name: "Georgian", native: "ქართული" },
  { code: "hy", name: "Armenian", native: "Հայերեն" },
  { code: "az", name: "Azerbaijani", native: "Azərbaycan" },
  { code: "kk", name: "Kazakh", native: "Қазақша" },
  { code: "uz", name: "Uzbek", native: "Oʻzbekcha" },
  { code: "et", name: "Estonian", native: "Eesti" },
  { code: "lv", name: "Latvian", native: "Latviešu" },
  { code: "lt", name: "Lithuanian", native: "Lietuvių" },
  { code: "is", name: "Icelandic", native: "Íslenska" },
  { code: "mk", name: "Macedonian", native: "Македонски" },
  { code: "sq", name: "Albanian", native: "Shqip" },
  { code: "bs", name: "Bosnian", native: "Bosanski" },
  { code: "ca", name: "Catalan", native: "Català" },
  { code: "eu", name: "Basque", native: "Euskara" },
  { code: "gl", name: "Galician", native: "Galego" },
  { code: "af", name: "Afrikaans", native: "Afrikaans" },
  { code: "sw", name: "Swahili", native: "Kiswahili" },
  { code: "am", name: "Amharic", native: "አማርኛ" },
  // Task 285: the 12 repo languages this table lacked (same-to-same with
  // stremio-dual-subtitles languages.js — full country list parity; mirrors
  // the server's SUB_LANGUAGES in src/utils/subtitleProviders.js).
  { code: "be", name: "Belarusian", native: "Беларуская" },
  { code: "br", name: "Breton", native: "Brezhoneg" },
  { code: "eo", name: "Esperanto", native: "Esperanto" },
  { code: "ht", name: "Haitian Creole", native: "Kreyòl Ayisyen" },
  { code: "ga", name: "Irish", native: "Gaeilge" },
  { code: "ku", name: "Kurdish", native: "Kurdî" },
  { code: "lb", name: "Luxembourgish", native: "Lëtzebuergesch" },
  { code: "mt", name: "Maltese", native: "Malti" },
  { code: "mn", name: "Mongolian", native: "Монгол" },
  { code: "so", name: "Somali", native: "Soomaali" },
  { code: "cy", name: "Welsh", native: "Cymraeg" },
  { code: "zt", name: "Chinese (Traditional)", native: "繁體中文" },
];
const subLangLabel = (code) => {
  const l = SUB_LANG_TABLE.find((x) => x.code === code);
  return l ? l.name : code;
};
// Task 285: dual-subtitles live preview texts, vendored same-to-same from
// stremio-dual-subtitles landingTemplate.js previewTexts (the repo keys by
// "Name [code]" with a few interpolation-typo keys; we key by the SAME table's
// code so every language resolves — texts themselves verbatim). Languages
// without a repo sample fall back to the repo's default line.
const DUAL_PREVIEW_DEFAULT = "Hello, how are you today?";
const DUAL_PREVIEW_TEXTS = {
  en: "Hello, how are you today?", tr: "Merhaba, bugün nasılsın?",
  es: "¿Hola, cómo estás hoy?", "es-419": "¿Qué onda, cómo estás hoy?", fr: "Bonjour, comment allez-vous?",
  de: "Hallo, wie geht es dir heute?", it: "Ciao, come stai oggi?",
  pt: "Olá, como você está hoje?", "pt-br": "Olá, como você está hoje?",
  ru: "Привет, как дела сегодня?", ja: "こんにちは、今日の調子はどう？",
  ko: "안녕하세요, 오늘 기분이 어때요?", zh: "你好，今天怎么样？",
  zt: "你好，今天怎麼樣？", ar: "مرحبا، كيف حالك اليوم؟",
  hi: "नमस्ते, आज आप कैसे हैं?", pl: "Cześć, jak się dziś masz?",
  nl: "Hallo, hoe gaat het vandaag?", sv: "Hej, hur mår du idag?",
  no: "Hei, hvordan har du det i dag?", da: "Hej, hvordan har du det i dag?",
  fi: "Hei, mitä kuuluu tänään?", el: "Γεια σου, πώς είσαι σήμερα;",
  cs: "Ahoj, jak se dnes máš?", hu: "Szia, hogy vagy ma?",
  ro: "Bună, ce mai faci azi?", bg: "Здравей, как си днес?",
  uk: "Привіт, як справи сьогодні?", th: "สวัสดี วันนี้เป็นอย่างไรบ้าง?",
  vi: "Xin chào, hôm nay bạn thế nào?", id: "Halo, apa kabar hari ini?",
  ms: "Hai, apa khabar hari ini?", fa: "سلام، امروز حالت چطوره؟",
  hr: "Bok, kako si danas?", sr: "Здраво, како си данас?",
  sk: "Ahoj, ako sa máš dnes?", sl: "Živjo, kako si danes?",
  et: "Tere, kuidas sul täna läheb?", lv: "Sveiki, kā tev šodien klājas?",
  lt: "Sveiki, kaip sekasi šiandien?", ca: "Hola, com estàs avui?",
  eu: "Kaixo, zer moduz zaude gaur?", is: "Halló, hvernig hefur þú það í dag?",
  af: "Hallo, hoe gaan dit vandag?", sq: "Përshëndetje, si jeni sot?",
  hy: "Բարև, ինչպես եք այսօր?", az: "Salam, bu gün necəsiniz?",
  be: "Прывітанне, як справы сёння?", bn: "হ্যালো, আজ কেমন আছেন?",
  bs: "Zdravo, kako si danas?", br: "Demat, penaos emaan ar bed hiziv?",
  my: "မင်္ဂလာပါ, ဒီနေ့ကျန်းမာပါသလား?", eo: "Saluton, kiel vi fartas hodiau?",
  ka: "გამარჯობა, როგორ ხარ დღეს?", ga: "Dia duit, conas atá tú inniu?",
  kn: "ಹಲೋ, ಇಂದು ನೀವು ಹೇಗಿದ್ದೀರಿ?", kk: "Сәлем, бүгін қалдарыңыз?",
  km: "សួស្តី តើអ្នកសុខសប្បាយទេថ្ងៃនេះ?", ku: "Silav, îro tu çawa yî?",
  lb: "Moien, wéi geet et Iech haut?", mk: "Здраво, како сте денес?",
  ml: "ഹലോ, ഇന്ന് സുഖമാണോ?", mt: "Bongu, kif int illum?",
  mr: "नमस्कार, आज तुम्ही कसे आहात?", mn: "Сайн уу, өнөөдөр ямар байна?",
  ne: "नमस्ते, आज तपाईंलाई कस्तो छ?", si: "හෙලෝ, අද ඔබට කොහොමද?",
  so: "Salaan, sidee tahay maanta?", sw: "Habari, hali yako leo?",
  tl: "Kumusta, kamusta ka ngayon?", ta: "வணக்கம், இன்று எப்படி இருக்கிறீர்கள்?",
  te: "హలో, మీరు ఈ రోజు ఎలా ఉన్నారు?", ur: "ہیلو، آج آپ کیسے ہیں؟",
  uz: "Salom, bugun qandaysiz?", cy: "Helo, sut ydych chi heddiw?",
};
// ─── Task 427: the reference repo’s extended language list ──────────
// Ported from github.com/xtremexq/StremioSubMaker allLanguages.js (AGPL-3.0,
// credited; codes lowercased to ride this addon’s lowercase language
// pipeline). MERGED into SUB_LANG_TABLE right below, so the primary dropdown,
// the secondary dropdown AND the AI target dropdown all offer the full
// combined list (owner: “merge the primary and secondary languages from that
// repo to ours for ai translation also and for the subtitles provider”).
const TR_EXT_LANG_TABLE = [
  { code: 'ab', name: 'Abkhaz' },
  { code: 'ace', name: 'Acehnese' },
  { code: 'ach', name: 'Acholi' },
  { code: 'ak', name: 'Akan' },
  { code: 'alz', name: 'Alur' },
  { code: 'ar-dz', name: 'Arabic (Algeria)' },
  { code: 'ar-bh', name: 'Arabic (Bahrain)' },
  { code: 'ar-eg', name: 'Arabic (Egypt)' },
  { code: 'ar-iq', name: 'Arabic (Iraq)' },
  { code: 'ar-jo', name: 'Arabic (Jordan)' },
  { code: 'ar-kw', name: 'Arabic (Kuwait)' },
  { code: 'ar-lb', name: 'Arabic (Lebanon)' },
  { code: 'ar-ly', name: 'Arabic (Libya)' },
  { code: 'ar-ma', name: 'Arabic (Morocco)' },
  { code: 'ar-om', name: 'Arabic (Oman)' },
  { code: 'ar-qa', name: 'Arabic (Qatar)' },
  { code: 'ar-sa', name: 'Arabic (Saudi Arabia)' },
  { code: 'ar-sy', name: 'Arabic (Syria)' },
  { code: 'ar-tn', name: 'Arabic (Tunisia)' },
  { code: 'ar-ae', name: 'Arabic (UAE)' },
  { code: 'ar-ye', name: 'Arabic (Yemen)' },
  { code: 'as', name: 'Assamese' },
  { code: 'awa', name: 'Awadhi' },
  { code: 'ay', name: 'Aymara' },
  { code: 'ban', name: 'Balinese' },
  { code: 'bm', name: 'Bambara' },
  { code: 'ba', name: 'Bashkir' },
  { code: 'btx', name: 'Batak Karo' },
  { code: 'bts', name: 'Batak Simalungun' },
  { code: 'bbc', name: 'Batak Toba' },
  { code: 'bem', name: 'Bemba' },
  { code: 'bew', name: 'Betawi' },
  { code: 'bho', name: 'Bhojpuri' },
  { code: 'bik', name: 'Bikol' },
  { code: 'bs-cyrl', name: 'Bosnian (Cyrillic)' },
  { code: 'bua', name: 'Buryat' },
  { code: 'yue', name: 'Cantonese' },
  { code: 'ceb', name: 'Cebuano' },
  { code: 'chr', name: 'Cherokee' },
  { code: 'hne', name: 'Chhattisgarhi' },
  { code: 'zh-cn', name: 'Chinese (Simplified)' },
  { code: 'zh-tw', name: 'Chinese (Traditional)' },
  { code: 'zh-hk', name: 'Chinese (Hong Kong)' },
  { code: 'zh-sg', name: 'Chinese (Singapore)' },
  { code: 'ctg', name: 'Chittagonian' },
  { code: 'cv', name: 'Chuvash' },
  { code: 'co', name: 'Corsican' },
  { code: 'crh', name: 'Crimean Tatar' },
  { code: 'prs', name: 'Dari' },
  { code: 'dv', name: 'Dhivehi (Maldivian)' },
  { code: 'din', name: 'Dinka' },
  { code: 'doi', name: 'Dogri' },
  { code: 'dov', name: 'Dombe' },
  { code: 'nl-be', name: 'Dutch (Belgium)' },
  { code: 'nl-nl', name: 'Dutch (Netherlands)' },
  { code: 'dyu', name: 'Dyula' },
  { code: 'dz', name: 'Dzongkha' },
  { code: 'en-au', name: 'English (Australia)' },
  { code: 'en-ca', name: 'English (Canada)' },
  { code: 'en-in', name: 'English (India)' },
  { code: 'en-ie', name: 'English (Ireland)' },
  { code: 'en-nz', name: 'English (New Zealand)' },
  { code: 'en-ph', name: 'English (Philippines)' },
  { code: 'en-sg', name: 'English (Singapore)' },
  { code: 'en-za', name: 'English (South Africa)' },
  { code: 'en-gb', name: 'English (UK)' },
  { code: 'en-us', name: 'English (US)' },
  { code: 'ee', name: 'Ewe' },
  { code: 'fo', name: 'Faroese' },
  { code: 'fj', name: 'Fijian' },
  { code: 'fil', name: 'Filipino' },
  { code: 'fr-be', name: 'French (Belgium)' },
  { code: 'fr-ca', name: 'French (Canada)' },
  { code: 'fr-fr', name: 'French (France)' },
  { code: 'fr-ch', name: 'French (Switzerland)' },
  { code: 'fy', name: 'Frisian' },
  { code: 'ff', name: 'Fulani (Fula)' },
  { code: 'gaa', name: 'Ga' },
  { code: 'lg', name: 'Ganda (Luganda)' },
  { code: 'de-at', name: 'German (Austria)' },
  { code: 'de-de', name: 'German (Germany)' },
  { code: 'de-ch', name: 'German (Switzerland)' },
  { code: 'gn', name: 'Guarani' },
  { code: 'cnh', name: 'Hakha Chin' },
  { code: 'hak', name: 'Hakka' },
  { code: 'bgc', name: 'Haryanvi' },
  { code: 'ha', name: 'Hausa' },
  { code: 'haw', name: 'Hawaiian' },
  { code: 'hil', name: 'Hiligaynon' },
  { code: 'hmn', name: 'Hmong' },
  { code: 'hrx', name: 'Hunsrik' },
  { code: 'ig', name: 'Igbo' },
  { code: 'ilo', name: 'Ilocano' },
  { code: 'it-it', name: 'Italian (Italy)' },
  { code: 'it-ch', name: 'Italian (Switzerland)' },
  { code: 'jv', name: 'Javanese' },
  { code: 'pam', name: 'Kapampangan' },
  { code: 'cgg', name: 'Kiga' },
  { code: 'ki', name: 'Kikuyu' },
  { code: 'rw', name: 'Kinyarwanda' },
  { code: 'ktu', name: 'Kituba' },
  { code: 'gom', name: 'Konkani' },
  { code: 'ko-kr', name: 'Korean (South Korea)' },
  { code: 'ko-kp', name: 'Korean (North Korea)' },
  { code: 'kri', name: 'Krio' },
  { code: 'ckb', name: 'Kurdish (Sorani)' },
  { code: 'ky', name: 'Kyrgyz' },
  { code: 'lo', name: 'Lao' },
  { code: 'ltg', name: 'Latgalian' },
  { code: 'la', name: 'Latin' },
  { code: 'lij', name: 'Ligurian' },
  { code: 'li', name: 'Limburgish' },
  { code: 'ln', name: 'Lingala' },
  { code: 'lmo', name: 'Lombard' },
  { code: 'luo', name: 'Luo' },
  { code: 'mag', name: 'Magahi' },
  { code: 'mai', name: 'Maithili' },
  { code: 'mak', name: 'Makassar' },
  { code: 'mg', name: 'Malagasy' },
  { code: 'ms-arab', name: 'Malay (Jawi)' },
  { code: 'mi', name: 'Maori' },
  { code: 'chm', name: 'Meadow Mari' },
  { code: 'mni-mtei', name: 'Meitei (Manipuri)' },
  { code: 'cdo', name: 'Min Dong' },
  { code: 'nan', name: 'Min Nan (Hokkien)' },
  { code: 'min', name: 'Minang' },
  { code: 'lus', name: 'Mizo' },
  { code: 'nv', name: 'Navajo' },
  { code: 'new', name: 'Nepalbhasa (Newari)' },
  { code: 'nso', name: 'Northern Sotho (Sepedi)' },
  { code: 'nb', name: 'Norwegian (Bokmål)' },
  { code: 'nn', name: 'Norwegian (Nynorsk)' },
  { code: 'nus', name: 'Nuer' },
  { code: 'ny', name: 'Nyanja (Chichewa)' },
  { code: 'oc', name: 'Occitan' },
  { code: 'or', name: 'Odia (Oriya)' },
  { code: 'om', name: 'Oromo' },
  { code: 'os', name: 'Ossetian' },
  { code: 'pag', name: 'Pangasinan' },
  { code: 'pap', name: 'Papiamento' },
  { code: 'ps', name: 'Pashto' },
  { code: 'pa-arab', name: 'Punjabi (Shahmukhi)' },
  { code: 'qu', name: 'Quechua' },
  { code: 'raj', name: 'Rajasthani' },
  { code: 'rom', name: 'Romani' },
  { code: 'sm', name: 'Samoan' },
  { code: 'sg', name: 'Sango' },
  { code: 'sa', name: 'Sanskrit' },
  { code: 'gd', name: 'Scottish Gaelic' },
  { code: 'sr-cyrl', name: 'Serbian (Cyrillic)' },
  { code: 'sr-latn', name: 'Serbian (Latin)' },
  { code: 'st', name: 'Sesotho' },
  { code: 'crs', name: 'Seychellois Creole' },
  { code: 'shn', name: 'Shan' },
  { code: 'sn', name: 'Shona' },
  { code: 'scn', name: 'Sicilian' },
  { code: 'szl', name: 'Silesian' },
  { code: 'sd', name: 'Sindhi' },
  { code: 'nr', name: 'South Ndebele' },
  { code: 'es-ar', name: 'Spanish (Argentina)' },
  { code: 'es-bo', name: 'Spanish (Bolivia)' },
  { code: 'es-cl', name: 'Spanish (Chile)' },
  { code: 'es-co', name: 'Spanish (Colombia)' },
  { code: 'es-cr', name: 'Spanish (Costa Rica)' },
  { code: 'es-cu', name: 'Spanish (Cuba)' },
  { code: 'es-do', name: 'Spanish (Dominican Republic)' },
  { code: 'es-ec', name: 'Spanish (Ecuador)' },
  { code: 'es-sv', name: 'Spanish (El Salvador)' },
  { code: 'es-gt', name: 'Spanish (Guatemala)' },
  { code: 'es-hn', name: 'Spanish (Honduras)' },
  { code: 'es-mx', name: 'Spanish (Mexico)' },
  { code: 'es-ni', name: 'Spanish (Nicaragua)' },
  { code: 'es-pa', name: 'Spanish (Panama)' },
  { code: 'es-py', name: 'Spanish (Paraguay)' },
  { code: 'es-pe', name: 'Spanish (Peru)' },
  { code: 'es-pr', name: 'Spanish (Puerto Rico)' },
  { code: 'es-es', name: 'Spanish (Spain)' },
  { code: 'es-uy', name: 'Spanish (Uruguay)' },
  { code: 'es-ve', name: 'Spanish (Venezuela)' },
  { code: 'suk', name: 'Sukuma' },
  { code: 'su', name: 'Sundanese' },
  { code: 'ss', name: 'Swati' },
  { code: 'sv-fi', name: 'Swedish (Finland)' },
  { code: 'sv-se', name: 'Swedish (Sweden)' },
  { code: 'syl', name: 'Sylheti' },
  { code: 'tg', name: 'Tajik' },
  { code: 'zgh', name: 'Tamazight (Tifinagh)' },
  { code: 'tt', name: 'Tatar' },
  { code: 'tet', name: 'Tetum' },
  { code: 'bo', name: 'Tibetan' },
  { code: 'ti', name: 'Tigrinya' },
  { code: 'ts', name: 'Tsonga' },
  { code: 'tn', name: 'Tswana' },
  { code: 'tk', name: 'Turkmen' },
  { code: 'tw', name: 'Twi' },
  { code: 'ug', name: 'Uyghur' },
  { code: 've', name: 'Venda' },
  { code: 'wo', name: 'Wolof' },
  { code: 'wuu', name: 'Wu (Shanghainese)' },
  { code: 'xh', name: 'Xhosa' },
  { code: 'yi', name: 'Yiddish' },
  { code: 'yo', name: 'Yoruba' },
  { code: 'yua', name: 'Yucatec Maya' },
  { code: 'zu', name: 'Zulu' },
];
for (const e of TR_EXT_LANG_TABLE) {
  if (!SUB_LANG_TABLE.some((l) => l.code === e.code)) SUB_LANG_TABLE.push({ code: e.code, name: e.name, native: "" });
}
// Task 267: the dropdown lists every country language ALPHABETICALLY.
const SUB_LANGS_ALPHA = [...SUB_LANG_TABLE].sort((a, b) => a.name.localeCompare(b.name));

// Community formatter templates — written for the fields this addon's
// resolver actually provides (see /api/formatter-preview for live truth).
// Authentic AIOStreams community formatter templates (the reference
// implementation's built-in definitions; usenet-release scenarios removed).
// Rendered by the same engine the resolver runs — see /api/formatter-preview
// for live truth on this addon's fields.
// Authentic AIOStreams community formatter templates (the reference
// implementation's built-in definitions; usenet-release scenarios removed).
// Rendered by the same engine the resolver runs — see /api/formatter-preview
// for live truth on this addon's fields.
// Task 382: SAME-TO-SAME with the reference — these are the REAL AIOStreams
// BUILTIN_FORMATTER_DEFINITIONS bytes (packages/core/src/utils/formatter-
// definitions.ts), verified byte-identical by scripts/task382_preset_sync_probe.mjs.
// The engine that renders them (src/utils/aioformatter) is the same-to-same
// port, so every chip previews/produces exactly what AIOStreams produces.
const FORMATTER_PRESETS = {
  "torrentio": {
    label: "Torrentio",
    name: "{stream.proxied[\"🕵️‍♂️ \"||\"\"]}{stream.private[\"🔑 \"||\"\"]}{stream.type::=p2p[\"[P2P] \"||\"\"]}{service.id::exists[\"[{service.shortName}\"||\"\"]}{service.cached[\"+] \"||\" download] \"]}{addon.name} {stream.resolution::exists[\"{stream.resolution}\"||\"Unknown\"]}\n{?{stream.visualTags::join(' | ')}?}",
    description: "{?ℹ️{stream.message}?}\n{?{stream.folderName}?}\n{?{stream.filename}?}\n{stream.size::>0[\"💾{stream.size::bytes2} \"||\"\"]}{stream.folderSize::>0[\"/ 💾{stream.folderSize::bytes2}\"||\"\"]}{stream.seeders::>=0[\"👤{stream.seeders} \"||\"\"]}{?📅{stream.age} ?}{?⚙️{stream.indexer}?}\n{?{stream.languageEmojis::join(' / ')}?}{stream.subtitles::exists::and::stream.languageEmojis::exists[\" \"||\"\"]}{stream.subtitles::exists[\"Subs / {stream.subtitleEmojis::join(' / ')}\"||\"\"]}\n",
  },
  "torbox": {
    label: "TorBox",
    name: "{stream.proxied[\"🕵️‍♂️ \"||\"\"]}{stream.private[\"🔑 \"||\"\"]}{stream.type::=p2p[\"[P2P] \"||\"\"]}{addon.name}{stream.library[\" (Your Media) \"||\"\"]}{service.cached[\" (Instant \"||\" (\"]}{service.id::exists[\"{service.shortName})\"||\"\"]}{? ({stream.resolution})?}",
    description: "Quality: {stream.quality::exists[\"{stream.quality}\"||\"Unknown\"]}\nName: {stream.filename::exists[\"{stream.filename}\"||\"Unknown\"]}\nSize: {stream.size::>0[\"{stream.size::bytes} \"||\"\"]}{stream.folderSize::>0[\"/ {stream.folderSize::bytes} \"||\"\"]}{?| Source: {stream.indexer} ?}{stream.duration::>0[\"| Duration: {stream.duration::time} \"||\"\"]}\nLanguages: {?{stream.languages::join(', ')}?}{stream.subtitles::exists::and::stream.languages::exists[\" | \"||\"\"]}{?Subtitles: {stream.subtitles::join(', ')}?}\n{?Message: {stream.message}?}",
  },
  "gdrive": {
    label: "Google Drive",
    name: "{stream.proxied[\"🕵️ \"||\"\"]}{stream.private[\"🔑 \"||\"\"]}{stream.type::=p2p[\"[P2P] \"||\"\"]}{?[{service.shortName}?}{service.cached[\"⚡] \"||\"⏳] \"]}{addon.name}{stream.library[\" (Your Media)\"||\"\"]} {?{stream.resolution}?}{stream.seadexBest[\" (Best)\"||\"\"]}{stream.seadex::and::stream.seadexBest::isfalse[\" (SeaDex Alt.)\"||\"\"]}{stream.rseMatched::exists::and::stream.seadex::isfalse::and::stream.rseMatched::string::~T1::or::stream.rseMatched::string::~T2::or::stream.rseMatched::string::~T3::or::stream.rseMatched::string::~T4::or::stream.rseMatched::string::~T5::or::stream.rseMatched::string::~T6::or::stream.rseMatched::string::~T7::or::stream.rseMatched::string::~T8[\" ({stream.rseMatched::first})\"||\"\"]}{stream.regexMatched::exists::and::stream.rseMatched::exists::isfalse::and::stream.seadex::isfalse[\" ({stream.regexMatched})\"||\"\"]}",
    description: "{?🎥 {stream.quality} ?}{?🎞️ {stream.encode} ?}{?🏷️ {stream.releaseGroup} ?}{?📡 {stream.network} ?}{stream.editions::exists[\"🏆 {stream.editions::join(' | ')} \"||\"\"]}\n{?📺 {stream.visualTags::join(' | ')} ?}{?🎧 {stream.audioTags::join(' | ')} ?}{?🔊 {stream.audioChannels::join(' | ')}?}\n{stream.size::>0[\"📦 {stream.size::sbytes} \"||\"\"]}{stream.folderSize::>0[\"/ {stream.folderSize::sbytes} \"||\"\"]}{stream.bitrate::>0[\"({stream.bitrate::sbitrate})\"||\"\"]}{stream.duration::>0[\"⏱️ {stream.duration::time} \"||\"\"]}{stream.seeders::>0[\"👥 {stream.seeders} \"||\"\"]}{?📅 {stream.age} ?}{?🔍 {stream.indexer}?}\n{?🌎 {stream.languages::join(' | ')}?}{?📝 {stream.subtitles::join(' | ')}?}\n{stream.filename::exists[\"📁\"||\"\"]} {?{stream.folderName}/?}{?{stream.filename}?}\n{?ℹ️ {stream.message}?}\n      ",
  },
  "lightgdrive": {
    label: "Light Google Drive",
    name: "{stream.proxied[\"🕵️ \"||\"\"]}{stream.private[\"🔑 \"||\"\"]}{stream.type::=p2p[\"[P2P] \"||\"\"]}{?[{service.shortName}?}{stream.library[\"☁️\"||\"\"]}{service.cached[\"⚡] \"||\"⏳] \"]}{addon.name}{? {stream.resolution}?}{stream.seadexBest[\" (Best)\"||\"\"]}{stream.seadex::and::stream.seadexBest::isfalse[\" (SeaDex Alt.)\"||\"\"]}{stream.rseMatched::exists::and::stream.seadex::isfalse::and::stream.rseMatched::string::~T1::or::stream.rseMatched::string::~T2::or::stream.rseMatched::string::~T3::or::stream.rseMatched::string::~T4::or::stream.rseMatched::string::~T5::or::stream.rseMatched::string::~T6::or::stream.rseMatched::string::~T7::or::stream.rseMatched::string::~T8[\" ({stream.rseMatched::first})\"||\"\"]}{stream.regexMatched::exists::and::stream.rseMatched::exists::isfalse::and::stream.seadex::isfalse[\" ({stream.regexMatched})\"||\"\"]}",
    description: "{?📁 {stream.title::title}?}{? ({stream.year})?}{? {stream.seasonEpisode::join(' • ')}?}\n{?🎥 {stream.quality} ?}{?🎞️ {stream.encode} ?}{?🏷️ {stream.releaseGroup}?}{?📡 {stream.network} ?}{stream.editions::exists[\" 🏆 {stream.editions::join(' • ')}\"||\"\"]}\n{?📺 {stream.visualTags::join(' • ')} ?}{?🎧 {stream.audioTags::join(' • ')} ?}{?🔊 {stream.audioChannels::join(' • ')}?}\n{stream.size::>0[\"📦 {stream.size::sbytes} \"||\"\"]}{stream.folderSize::>0[\"/ {stream.folderSize::sbytes} \"||\"\"]}{stream.duration::>0[\"⏱️ {stream.duration::time} \"||\"\"]}{?📅 {stream.age} ?}{?🔍 {stream.indexer}?}\n{?🌐 {stream.languageEmojis::join(' / ')}?}{stream.subtitles::exists[\"📝 {stream.subtitleEmojis::join(' / ')}\"||\"\"]}\n{?ℹ️ {stream.message}?}",
  },
  "minimalisticgdrive": {
    label: "Minimalistic",
    name: "{stream.resolution::exists[\"{stream.resolution::replace('2160p','✨ 4K')::replace('1440p','📀 2K')::replace('1080p','🧿1080p')::replace('720p','💿720p')}\"||\"N/A\"]}{service.cached[\" 🎫 \"||\" 🎟️ \"]}\n{?{stream.quality::upper}?}\n",
    description: "{?🔆 {stream.visualTags::join(' • ')}  ?}{?🔊 {stream.audioTags::join(' • ')}?}\n{stream.size::>0[\"📦 {stream.size::sbytes} \"||\"\"]}\n{?🌎 {stream.languages::join(' • ')}?}{?📝 {stream.subtitles::join(' • ')}?}\n",
  },
  "prism": {
    label: "Prism",
    name: "{stream.resolution::exists[\"{stream.resolution::replace('2160p', '🔥4K UHD')::replace('1440p','✨ QHD')::replace('1080p','🚀 FHD')::replace('720p','💿 HD')::replace('576p','💩 Low Quality')::replace('480p','💩 Low Quality')::replace('360p','💩 Low Quality')::replace('240p','💩 Low Quality')::replace('144p','💩 Low Quality')}\"||\"💩 Unknown\"]}",
    description: "{?🎬 {stream.title::title} ?}{?({stream.year}) ?}{?🍂 {stream.formattedSeasons} ?}{?🎞️ {stream.formattedEpisodes}?}{stream.seadexBest[\"🎚️ Best \"||\"\"]}{stream.seadex::and::stream.seadexBest::isfalse[\"🎚️ Alternative\"||\"\"]}{stream.rseMatched::exists::and::stream.seadex::isfalse::and::stream.rseMatched::string::~T1::or::stream.rseMatched::string::~T2::or::stream.rseMatched::string::~T3::or::stream.rseMatched::string::~T4::or::stream.rseMatched::string::~T5::or::stream.rseMatched::string::~T6::or::stream.rseMatched::string::~T7::or::stream.rseMatched::string::~T8[\" 🎚️ {stream.rseMatched::first}\"||\"\"]}{stream.regexMatched::exists::and::stream.rseMatched::exists::isfalse::and::stream.seadex::isfalse[\"🎚️ {stream.regexMatched} \"||\"\"]}\n{?🎥 {stream.quality} ?}{?📺 {stream.visualTags::join(' | ')} ?}{?🎞️ {stream.encode} ?}{stream.duration::>0[\"⏱️ {stream.duration::time} \"||\"\"]}{stream.editions::exists[\"🏆 {stream.editions::join(' | ')} \"||\"\"]}\n{?🎧 {stream.audioTags::join(' | ')} ?}{?🔊 {stream.audioChannels::join(' | ')} ?}{stream.languages::exists[\"🗣️ {stream.languageEmojis::join(' / ')}\"||\"\"]}{stream.subtitles::exists[\"📝 {stream.subtitleEmojis::join(' / ')}\"||\"\"]}\n{stream.size::>0[\"📦 {stream.size::sbytes} \"||\"\"]}{stream.folderSize::>0[\"/ {stream.folderSize::sbytes} \"||\"\"]}{stream.bitrate::>0[\"📊 {stream.bitrate::sbitrate} \"||\"\"]}{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0[\"🌱 {stream.seeders} \"||\"\"]}{stream.type::=usenet::and::stream.age::exists[\"📅 {stream.age} \"||\"\"]}\n{?🏷️ {stream.releaseGroup} ?}{?📡 {stream.indexer} ?}{?🎭 {stream.network}?}\n{service.cached[\"⚡Ready \"||\"❌ Not Ready \"]}{service.id::exists[\"({service.shortName}) \"||\"\"]}{stream.library[\"📌 Library \"||\"\"]}{stream.type::=Usenet[\"📰 Usenet \"||\"\"]}{stream.type::=p2p[\"⚠️ P2P \"||\"\"]}{stream.type::=http[\"💻 Web Link \"||\"\"]}{stream.type::=youtube[\"▶️ Youtube \"||\"\"]}{stream.type::=live[\"📺 Live \"||\"\"]}{stream.proxied[\"🔒 Proxied \"||\"\"]}{stream.private[\"🔑 Private \"||\"\"]}🔍{addon.name} \n{?ℹ️ {stream.message}?}\n",
  },
  "tamtaro": {
    label: "TamTaro",
    name: "{stream.resolution::exists[\"{stream.resolution::replace('2160p','   4K ')::replace('1440p','    2K ')::replace('p','P')}‍\"||\"‍     \"]}{?‍{stream.type::replace('debrid','    ')::replace('p2p','⁽ᵖ²ᵖ⁾')::replace('live','⁽ˡᶦᵛᵉ⁾')::replace('http','⁽ʷᵉᵇ⁾')::replace('usenet','‍⁽ⁿᶻᵇ⁾‍')::replace('stremio-usenet','‏⁽ⁿᶻᵇ⁾')::replace('info','⁽ᶦⁿᶠᵒ⁾')::replace('statistic','⁽ˢᵗᵃᵗˢ⁾')::replace('external','⁽ᵉˣᵗ⁾')::replace('error','⁽ᵉʳʳᵒʳ⁾')::replace('youtube','⁽ʸᵗ⁾')}‍‍‍?}{service.cached[\"⚡\"||\"‍⏳‍​\"||\"\"]}{?‍‍\n  〈{stream.quality::title::replace('Bluray Remux','Remux')::replace('Web-dl','Web‍-‍dl')::replace('Hc Hd-rip','HC HDRip')::replace('Hdrip','HDRip')}〉‍     ?}{stream.message::~Download[\"{tools.removeLine}\n​\"||\"\"]}{?‍\n  {stream.nSeScore::star::replace('⯪','☆')}            ?}{stream.message::~Download[\"{tools.removeLine}\n​\"||\"\"]}",
    description: "{stream.title::exists[\"{stream.library::istrue[\"☁︎\"||\"{stream.preloading::istrue[\"➤\"||\"✎\"]}\"]}  {stream.date::exists[\"{stream.title::title::truncate(25)}\"||\"{stream.title::title::truncate(20)}\"]}\"||\"\"]}{? · {stream.country} ?}{metadata.queryType::~series[\"{stream.date::exists[\"\n▦  {stream.date::date('%-d %b %Y')}\"||\"\"]}\"||\"{stream.date::exists[\"▦  {stream.date::date('%-d %b %Y')} \"||\"{? ({stream.year::replace('-20', '-')::replace('-19', '-')}) ?}\"]}\"]}{?  {stream.seasonEpisode::join('·')::replace('E','ᴇ')::replace('S','s')::translate('0123456789','₀₁₂₃₄₅₆₇₈₉')}?}\n{?▣  {stream.encode} ?}{stream.visualTags::exists[\"{stream.visualTags::in('DV','HLG','HDR','HDR10','HDR10+')[\"✦ \"||\"✧ \"]}{stream.visualTags::sort::join(' · ')::replace('HDR · HDR','HDR')::replace('HDR10 · HDR10','HDR10')}  \"||\"\"]}{stream.visualTags::sort::join(' · ')::replace('HDR · HDR','HDR')::replace('HDR10 · HDR10','HDR10')::length::<=6::and::stream.audioTags::lsort::join(' · ')::replace('DD · DD','DD')::replace('DTS · DTS','DTS')::length::<=10::and::stream.audioChannels::length::<=2[\"{?♬ {stream.audioTags::lsort::join(' · ')::replace('DD · DD','DD')::replace('DTS · DTS','DTS')}?}{?  ♯ {stream.audioChannels::rsort::join(' · ')}?}\"||\"\"]}\n{stream.visualTags::sort::join(' · ')::replace('HDR · HDR','HDR')::replace('HDR10 · HDR10','HDR10')::length::>6::or::stream.audioTags::lsort::join(' · ')::replace('DD · DD','DD')::replace('DTS · DTS','DTS')::length::>10::or::stream.audioTags::lsort::join(' · ')::replace('DD · DD','DD')::replace('DTS · DTS','DTS')::length::>10::or::stream.audioChannels::length::>2[\"{?♬  {stream.audioTags::lsort::join(' · ')::replace('DD · DD','DD')::replace('DTS · DTS','DTS')}?}{?  ♯ {stream.audioChannels::rsort::join(' · ')}?}\"||\"\"]}\n{stream.size::>0[\"{stream.seasonPack[\"❖ \"||\"◈ \"||\"\"]}{stream.size::>0::and::stream.folderSize::>0::and::stream.size::sbytes::~GB::and::stream.folderSize::sbytes::~GB[\"{stream.size::sbytes::replace(' GB','')}\"||\"{stream.size::sbytes}\"]}\"||\"\"]}{stream.folderSize::>0[\" / {stream.folderSize::sbytes}\"||\"\"]}{? · {stream.bitrate::sbitrate::replace('Mbps','ᴹᵇᵖˢ')::replace('Kbps','ᴷᵇᵖˢ')}?}{stream.message::~Download[\"{tools.removeLine}\"||\"\"]}{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0[\"⇄ {stream.seeders}❦\"||\"\"]}{? · {stream.age}?}\n{stream.proxied[\"⛊ \"||\"⛉ \"]}{?[{service.shortName}] ?}{addon.name}{stream.private[\" ⚿ ᴘʀɪᴠᴀᴛᴇ \"||\"\"]}{? · {stream.releaseGroup::truncate(13)}?}{stream.indexer::exists[\" · {stream.indexer::truncate(13)}\"||\"\"]}{stream.message::~Download[\"{tools.removeLine}\n\"||\"\"]}\n{?{stream.audioTracks::where('lang={user.languages}')::exists::or::stream.uSmallLanguageCodes::exists::or::stream.subbed::or::stream.subtitleTracks::where('lang={user.subtitles}')::exists::or::stream.uSmallSubtitleCodes::exists[\"{stream.mediaInfoQuality::exists[\"✓\"||\"⛿\"]}\"||\"\"]}{stream.audioTracks::where('lang={user.languages}')::exists[\" {stream.audioTracks::where('lang={user.languages}')::each(\"{track.lang::languageCode::smallcaps::replace('ꜱ','s')}{track.title::~descriptive::or::track.visualImpaired[\"ᵈᵉˢᶜʳⁱᵇᵉᵈ\"||\"\"]}{track.commentary[\"ᶜᵒᵐᵐ\"||\"\"]}\")::unique::join(' · ')}\"||\"{stream.uSmallLanguageCodes::exists[\" {stream.uSmallLanguageCodes::join(' · ')::replace('ꜱ','s')::replace('ᴅᴜᴀʟ ᴀᴜᴅɪᴏ','ᴅᴜᴏ')::replace('ᴅᴜʙʙᴇᴅ','ᴅᴜʙ')}\"||\"\"]}\"]}{stream.subbed[\"{stream.uLanguages::exists[\" · sᴜʙ \"||\" sᴜʙ \"]}\"||\"\"]}{stream.subtitleTracks::where('lang={user.subtitles}')::exists[\"({stream.subtitleTracks::where('lang={user.subtitles}')::each(\"{track.lang::languageCode::smallcaps::replace('ꜱ','s')}{track.title::~dubtitle::or::track.title::~cc[\"{metadata.queryType::~anime[\"ᵈᵘᵇ\"||\"\"]}\"||\"\"]}{track.title::~sign::or::track.forced::or::track.title::~forced[\"ᶠᵒʳᶜᵉᵈ\"||\"\"]}{track.title::~cc::or::track.hearingImpaired::or::track.title::~sdh[\"{metadata.queryType::~anime::isfalse[\"ᶜᶜ\"||\"\"]}\"||\"\"]}\")::unique::join(' · ')})\"||\"{stream.uSmallSubtitleCodes::exists[\"({stream.uSmallSubtitleCodes::join(' · ')::replace('ꜱ','s')})\"||\"\"]}\"]} ?}\n{stream.message::length::>0::or::stream.rseMatched::length::>0::or::stream.editions::exists::or::stream.network::exists::or::stream.seScore::>0::or::stream.seScore::<0[\" » \"||\"\"]}{stream.seadex[\"{stream.seadexBest[\" ʙᴇsᴛ ʀᴇʟᴇᴀsᴇ \"||\" ᴀʟᴛ ʙᴇsᴛ ʀᴇʟᴇᴀsᴇ \"]}\"||\"\"]}{stream.rseMatched::length::>0[\"{stream.rseMatched::remove('TrueHD ATMOS','DD+ ATMOS','ATMOS','TrueHD','DTS-HD MA','FLAC','DTS-HD HRA','DD+','DD','DTS-ES','DTS X','DTS','AAC','Opus','DV (Disk)','DV','HDR10+ Boost','HDR','IMAX Enhanced','IMAX','INTERNAL','No-RlsGroup','FHD','HD','4K','126811','Season Pack')::join(' ')::replace('UHD ','')::replace('HD ','')::replace('Movies Anywhere','MA')::replace('Streaming Boost','')::translate('0123456789','₀₁₂₃₄₅₆₇₈₉')::smallcaps::replace('ꜱ','s')} \"||\"\"]}{stream.rseMatched::length::>0::isfalse::and::stream.network::exists[\"{stream.network::smallcaps::replace('ꜱ','s')} \"||\"\"]}{stream.rseMatched::length::>0::isfalse::and::stream.network::exists::isfalse::and::stream.editions::exists[\"{stream.editions::join('  ')::remove('Edition')::smallcaps::replace('ꜱ','s')} \"||\"\"]}{stream.message::length::>0[\"{stream.message::replace('NZB Health: ✅','✅ ɴᴢʙ')::replace('NZB Health: 🧝','🧝 ɴᴢʙ')::replace('AvailNZB 💚','💚 ɴᴢʙ')::replace('NZB Health: ⚠️','ᴜɴᴠᴇʀɪғɪᴇᴅ ɴᴢʙ')::replace('NZB Health: 🚫','✘ɴᴢʙ')::smallcaps::replace('ꜱ','s')} \"||\"\"]}{stream.seScore::>0::or::stream.seScore::<0[\"{stream.seScore::string::translate('0123456789','₀₁₂₃₄₅₆₇₈₉')}\"||\"\"]}{stream.message::~Download[\"{tools.removeLine}\"||\"\"]}{service.cached::istrue::and::stream.message::~Download::istrue[\"\n➥ DL Stream\"||\"\"]}",
  },
};

// Task 103: the Default preset's template text. Task 382: under the REAL
// AIOStreams engine (src/utils/aioformatter — the
// only formatter this addon ships), "Default" means NO custom templates: the
// resolver skips the engine and the native card builders own the pair, and
// both preview paths render the native cards (the Task 102 law). The old
// pass-through pair used PhoeniX-only tokens the reference registry has
// never heard of — the REAL engine renders those as {invalid_expression(...)}
// markers (the same-to-same error law the user ordered), so the old pair is
// now a MIGRATED alias: every load path folds it back to the empty Default.
const DEFAULT_FORMATTER_TEMPLATES = { name: "", description: "" };
const LEGACY_DEFAULT_FORMATTER_PAIR = { name: "{stream.provider}", description: "{stream.fullTitle}" };
const isLegacyDefaultPair = (n, d) =>
  String(n || "") === LEGACY_DEFAULT_FORMATTER_PAIR.name && String(d || "") === LEGACY_DEFAULT_FORMATTER_PAIR.description;
// Fold an incoming pair to its canonical editor state: empty-or-legacy → the
// empty Default; anything else stays verbatim (user templates are never
// rewritten — the same-to-same law).
function normaliseFormatterPair(name, description) {
  const n = String(name || "");
  const d = String(description || "");
  if ((!n.trim() && !d.trim()) || isLegacyDefaultPair(n, d)) return { name: "", description: "" };
  // P3-hunt note: ONE-SIDED legacy fragments ({stream.provider} alone with an
  // empty description) deliberately do NOT migrate — the old Default flow only
  // ever shipped the full pair, so a one-sided state is hand-crafted user
  // content, and the user's same-to-same error law applies (the REAL engine
  // renders {invalid_expression(stream.provider)}, exactly like AIOStreams).
  return { name: n, description: d };
}

function detectFormatterPreset(name, description) {
  // Default = the empty pair (native cards) or the legacy pass-through pair
  // (migrated — it rendered exactly those native cards through the old
  // engine's pass-through tokens).
  const n = String(name || "");
  const d = String(description || "");
  if (!n.trim() && !d.trim()) return "default";
  if (isLegacyDefaultPair(n, d)) return "default";
  for (const [presetKey, preset] of Object.entries(FORMATTER_PRESETS)) {
    if (preset.name === n && preset.description === d) return presetKey;
  }
  // Task 125: presets switched {addon.name} → {source.name}; configs saved
  // before the switch still recognise as their preset (cosmetic label only —
  // both render identically through the engine).
  for (const [presetKey, preset] of Object.entries(FORMATTER_PRESETS)) {
    if (preset.name.replaceAll("{source.name}", "{addon.name}") === n && preset.description.replaceAll("{source.name}", "{addon.name}") === d) return presetKey;
  }
  return null;
}

// Reference formatter descriptions — surfaced as the preset chips' tooltips,
// same-to-same with the reference page's formatter list.
const FORMATTER_PRESET_DETAILS = {
  gdrive: "Uses the formatting from the Stremio GDrive addon",
  prism: "An aesthetic formatter with every detail within 5 lines.",
  tamtaro: "From Tamtaro's setup. Smartly detects status for cached (⚡/⏳), proxied (⛊/⛉), library (☁︎/✎), season packs (❖/◈) and HDR/DV (✦/✧). The last line in sᴍᴀʟʟ ᴄᴀᴘs displays your preferred language options, Usenet's health (☑ ɴᴢʙ), SeaDex (ᴀʟᴛ/ʙᴇsᴛ ʀᴇʟᴇᴀsᴇ), networks, special editions and attributes via ranked stream expressions.",
  lightgdrive: "A lighter version of the GDrive formatter, focused on asthetics",
  minimalisticgdrive: "A minimalistic formatter which shows only the bare minimum",
  torrentio: "Uses the formatting from the Torrentio addon",
  torbox: "Uses the formatting from the TorBox Stremio addon",
};

// ── Task 103: scenario configuration — same-to-same with the reference page ──
// Four starting points (no usenet scenario: this addon serves direct/HTTP
// streams only). Values mirror the reference defaults so community templates
// preview exactly the way they do there.
const PREVIEW_METADATA_DEFAULTS = {
  type: "movie", isAnime: false, title: "Sample Movie",
  titles: "Sample Movie, Sample Movie Alt Title", year: 2024, yearEnd: "",
  season: "", episode: "", episodeTitles: "", genres: "Action, Thriller",
  runtime: 120, episodeRuntime: "", absoluteEpisode: "", relativeAbsoluteEpisode: "",
  originalLanguage: "English", country: "US", latestSeason: "",
  daysSinceRelease: 30, daysSinceFirstAired: "", daysSinceLastAired: "",
  hasNextEpisode: false, daysUntilNextEpisode: "", anilistId: "", malId: "",
  hasSeaDex: false,
};
// The parser layer (what this addon's sources derive per stream — the
// reference's parsed-file equivalent, directly editable here).
const PREVIEW_PARSED_DEFAULTS = {
  title: "Sample Movie", year: "2024", quality: "BluRay", codec: "HEVC",
  // Task 177 value forms mirror enrichMeta's REAL outputs ({stream.quality}
  // reads meta.sourceType: 'WebDL' one-word; {stream.visualTags} splits
  // meta.hdr: 'Dolby Vision'/'HDR10+'; {stream.audioTags} = meta.audioCodec:
  // 'TrueHD'/'Atmos'/'DD+') — the old sample forms ('Web-DL', 'DV',
  // 'TrueHD Atmos') never occur on real cards, so conditionals that looked
  // right in preview silently missed in production.
  audioCodec: "TrueHD", audioChannels: "7.1", hdr: "Dolby Vision",
  releaseGroup: "GROUP", network: "", format: "mkv", languages: "en,it",
  subtitles: "",
};
const DEFAULT_PREVIEW_INPUT = {
  scenario: "movie",
  filename: "Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv",
  folderName: "Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP",
  type: "debrid", serviceId: "none", cached: true,
  addonName: "Torrentio", presetId: "custom", manifestUrl: "http://localhost:2000/manifest.json",
  // Task 385 (updated Task 387): the provider that returned the sample
  // stream — the adapter maps it to parsedStream.addon.name, which is what
  // {addon.name} renders in previews (the real source: 4KHDHub, UHDMovies,
  // HDHub4u…). Task 408: the sample sourceLabels were de-NxSHA'd — that
  // source was REMOVED Task 360, so the preview cards rendered a dead name;
  // live 4K-capable sources took their place.
  sourceLabel: "4KHDHub",
  indexer: "RARBG", seeders: 125, age: "10d", duration: 9120000,
  size: 62500000000, folderSize: 125000000000, bitrate: "",
  // Task 138: the Task 137 real-metadata tokens are scenario-editable too —
  // blank by default (absence is the honest state) and the Movie scenario
  // fills them with sample facts so the tokens render out of the box.
  bitDepth: "", specialTags: "", resolutionLabel: "", subSource: "",
  infoHash: "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c",
  message: "This is a message", library: false, proxied: false, private: false,
  freeleech: false, preloading: false,
  parsed: PREVIEW_PARSED_DEFAULTS, metadata: PREVIEW_METADATA_DEFAULTS,
  regexMatched: "", regexScore: 25, maxRegexScore: 50, rankedRegexMatched: "",
  seMatched: "", seScore: 150, maxSeScore: 100, rseMatched: "",
  seadex: false, seadexBest: false,
  // Task 143: docs track[] + {user.*} scenario surface. Compact CSV inputs
  // parsed by parseTrackInput below; user lists ride listFromCsv. The audio
  // set matches the official docs' ::each example output
  // ("EN TrueHD 7.1 | EN DD 2.0 | FR DD+ 5.1"); user.languages mirrors the
  // docs' ::in({user.languages}) example ("English").
  audioTracks: "en:TrueHD:7.1:default, en:DD:2.0:commentary, fr:DD+:5.1:dub",
  subtitleTracks: "en:SDH:hearingImpaired, en:Forced:forced, ja",
  userLanguages: "English", userSubtitles: "", userResolutions: "",
  userQualities: "", userVisualTags: "", userAudioTags: "Atmos",
  userAudioChannels: "", userEncodes: "", userStreamTypes: "",
  userReleaseGroups: "", userKeywords: "",
  // Task 143: Release-tab scenario surface (docs Release + Season/Episode
  // variables). date defaults to the docs' date-pattern example value.
  site: "", country: "", date: "2023-07-04", episodeTitle: "", editions: "",
  proper: false, repack: false, remastered: false, regraded: false,
  uncensored: false, unrated: false, upscaled: false, hasChapters: false,
  idMatched: false, seasonPack: false,
  seasons: "", formattedSeasons: "", folderSeasons: "", formattedFolderSeasons: "",
  episodes: "", formattedEpisodes: "", folderEpisodes: "", formattedFolderEpisodes: "",
  seasonEpisode: "",
};
// Task 143: compact track inputs for the docs' track[] surface —
//   audio "lang:tag:channels[:flags]"  flags: default|commentary|dub|original|visualImpaired
//   subs  "lang[:title[:flags]]"       flags: forced|hearingImpaired|default|commentary
// Entries are comma separated; flags are '+' joined. Values pass through as
// typed (codes or names — matched case-insensitively, like the docs say).
function parseTrackInput(value, kind) {
  const flags = kind === "audio"
    ? ["default", "commentary", "dub", "original", "visualImpaired"]
    : ["forced", "hearingImpaired", "default", "commentary"];
  return String(value || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 16).map((entry) => {
    const parts = entry.split(":").map((p) => p.trim());
    const t = {};
    if (parts[0]) t.lang = parts[0];
    if (kind === "audio") {
      if (parts[1]) t.tag = parts[1];
      if (parts[2]) t.channels = parts[2];
      String(parts[3] || "").split("+").map((f) => f.trim()).filter(Boolean).forEach((f) => { if (flags.includes(f)) t[f] = true; });
      return t.lang ? t : null;
    }
    if (parts[1]) t.title = parts[1];
    String(parts[2] || "").split("+").map((f) => f.trim()).filter(Boolean).forEach((f) => { if (flags.includes(f)) t[f] = true; });
    return t.lang || t.title ? t : null;
  }).filter(Boolean);
}
const PREVIEW_SCENARIOS = [
  {
    id: "movie", label: "Movie",
    // Task 138: the movie sample carries real-metadata facts (10-bit, PROPER,
    // UHD, HubCloud host, 20 Mb/s manifest bandwidth) so templates using the
    // Task 137 tokens ({stream.bitDepth} / {stream.specialTags} /
    // {stream.resolutionLabel} / {stream.subSource} / {stream.bitrateMbps})
    // render actual values instead of empty strings.
    input: {
      sourceLabel: "4KHDHub", bitrate: 20000000,
      bitDepth: "10-bit", specialTags: "PROPER, IMAX Enhanced", resolutionLabel: "UHD",
      /* Task 591: the dead `badges`/`badgeList` keys are GONE — the Task-549
         removal already retired the badge channel end-to-end; these two keys
         only persisted through formatter_preview saves (parsePreviewInputConfig
         drops keys absent from the template, so old saved configs shed them
         cleanly on their next restore — nothing validates against them). */
      subSource: "HubCloud",
    },
  },
  {
    id: "series", label: "Series episode",
    input: {
      sourceLabel: "HDHub4u", // Task 408: was "NxSHA" (source REMOVED Task 360) — live series source
      filename: "Series.Title.S02E05.The.Episode.Name.1080p.WEB-DL.DDP5.1.H.264-GROUP.mkv",
      folderName: "Series.Title.S02.1080p.WEB-DL.DDP5.1.H.264-GROUP",
      size: 3500000000, folderSize: 35000000000, duration: 2700000,
      parsed: {
        title: "Series Title", year: "2019-2024", quality: "WebDL",
        codec: "H.264", audioCodec: "DD+", audioChannels: "5.1", hdr: "",
        releaseGroup: "GROUP", network: "", format: "mkv", languages: "en",
        subtitles: "",
      },
      metadata: {
        type: "series", title: "Series Title", titles: "Series Title, Series Title (US)",
        year: 2019, yearEnd: 2024, season: 2, episode: 5,
        episodeTitles: "The Episode Name", genres: "Drama, Mystery",
        runtime: 3000, episodeRuntime: 45, latestSeason: 4,
        daysSinceRelease: 2, daysSinceFirstAired: 1830, daysSinceLastAired: 2,
        hasNextEpisode: true, daysUntilNextEpisode: 5,
      },
    },
  },
  {
    id: "anime", label: "Anime episode",
    input: {
      sourceLabel: "AniSnatch",
      filename: "[SubsPlease] Anime Title - 13 (1080p) [A1B2C3D4].mkv",
      folderName: "[SubsPlease] Anime Title (01-24) (1080p)",
      size: 1400000000, folderSize: 33600000000, duration: 1440000,
      seadex: true,
      parsed: {
        title: "Anime Title", year: "2024", quality: "WebDL", codec: "HEVC",
        audioCodec: "AAC", audioChannels: "2.0", hdr: "",
        releaseGroup: "SubsPlease", network: "", format: "mkv",
        languages: "ja,en", subtitles: "en",
      },
      metadata: {
        type: "series", isAnime: true, title: "Anime Title",
        titles: "Anime Title, アニメタイトル", year: 2024, season: 2, episode: 1,
        absoluteEpisode: 13, relativeAbsoluteEpisode: 1,
        episodeTitles: "The Episode Name", genres: "Action, Fantasy",
        originalLanguage: "Japanese", country: "JP", runtime: 576,
        episodeRuntime: 24, anilistId: 21, malId: 21, hasSeaDex: true,
        daysSinceRelease: 1, hasNextEpisode: true, daysUntilNextEpisode: 7,
      },
    },
  },
  {
    id: "season-pack", label: "Season pack",
    input: {
      sourceLabel: "UHDMovies", // Task 408: was "NxSHA" (REMOVED Task 360) — the 4K season-pack class
      filename: "Series.Title.S02.COMPLETE.2160p.WEB-DL.DV.HDR10.DDP5.1.H.265-GROUP",
      // Task 107: season packs get their OWN folder name — the base (movie)
      // input's folderName used to leak into this scenario, so a season-pack
      // card would show a MOVIE release folder under {stream.folderName}.
      folderName: "Series.Title.S02.2160p.WEB-DL.DV.HDR10.DDP5.1.H.265-GROUP",
      size: 84000000000, folderSize: 84000000000, duration: "", type: "p2p",
      seeders: 42,
      parsed: {
        title: "Series Title", year: "2019", quality: "WebDL", codec: "H.265",
        audioCodec: "DD+", audioChannels: "5.1", hdr: "Dolby Vision,HDR10+",
        releaseGroup: "GROUP", network: "", format: "mkv", languages: "en",
        subtitles: "",
      },
      metadata: {
        type: "series", title: "Series Title", titles: "Series Title",
        year: 2019, season: 2, genres: "Drama, Mystery", latestSeason: 4,
        daysSinceRelease: 400,
      },
    },
  },
];
// Task 377: the Preview dropdown's option vdom is built ONCE (lazily, on
// first render) and reused as a module constant — React reconciliation sees
// the same element objects on every render of the Formatter component and
// bails out of the child diff entirely, so commits near a picker presentation
// touch as little of the select as possible. (Lazy on purpose: the task374
// fixture extracts this span and evals it outside the module, so `h` must not
// be referenced at declaration-eval time.)
let PREVIEW_SCENARIO_OPTIONS = null;
function getPreviewScenarioOptions() {
  if (!PREVIEW_SCENARIO_OPTIONS) PREVIEW_SCENARIO_OPTIONS = PREVIEW_SCENARIOS.map((scenario) => h("option", { key: scenario.id, value: scenario.id }, scenario.label));
  return PREVIEW_SCENARIO_OPTIONS;
}
// A scenario replaces the whole input, so switching never leaves stale fields.
// The scenario id itself is stamped onto the merged input — without this the
// select (bound to previewInput.scenario) snapped back to "movie" on every
// switch, which is exactly the stuck-dropdown bug the preview shipped with.
function applyScenarioInput(id) {
  const base = { ...DEFAULT_PREVIEW_INPUT, parsed: { ...PREVIEW_PARSED_DEFAULTS }, metadata: { ...PREVIEW_METADATA_DEFAULTS } };
  const scenario = PREVIEW_SCENARIOS.find((s) => s.id === id);
  if (!scenario) return base;
  const merged = { ...base, ...scenario.input, scenario: scenario.id };
  merged.parsed = { ...PREVIEW_PARSED_DEFAULTS, ...(scenario.input.parsed || {}) };
  merged.metadata = { ...PREVIEW_METADATA_DEFAULTS, ...(scenario.input.metadata || {}) };
  return merged;
}
// "Used only" support — which template fields each tab can drive. metadata is
// matched by prefix; every other entry lists its canonical token names.
const PREVIEW_TAB_FIELDS = {
  source: [["stream.filename"], ["stream.folderName"]],
  stream: [
    ["stream.type"], ["service.id", "service.name", "service.shortName"],
    ["addon.name"], ["stream.indexer"], ["stream.seeders"],
    ["stream.age", "stream.ageHours"], ["stream.duration"], ["stream.size"],
    ["stream.folderSize"], ["stream.message"], ["service.cached"],
    ["stream.library"], ["stream.private"], ["stream.freeleech"],
    ["stream.proxied"], ["stream.preloading"], ["stream.infoHash"],
    ["stream.bitrate", "stream.bitrateMbps"], ["addon.presetId"], ["addon.manifestUrl"],
    // Task 138: the real-metadata tokens are driven by these Stream-tab rows
    ["stream.bitDepth"], ["stream.specialTags"], ["stream.resolutionLabel"], ["stream.subSource"],
    // Task 549: the badge channel ("stream.badges"/"stream.badgeList", Task 460)
    // is GONE — the owner removed the {stream.badge} formatter token; badges
    // render in the user's Nuvio app from their own imported pack.
  ],
  parsed: [
    ["stream.title"], ["stream.releaseName"], ["stream.year"], ["stream.quality"], ["stream.encode"],
    ["stream.audioTags"], ["stream.audioChannels"], ["stream.visualTags"],
    ["stream.releaseGroup"], ["stream.container"], ["stream.network"],
    ["stream.languages"], ["stream.subtitles"],
  ],
  scoring: [
    ["stream.regexMatched"], ["stream.regexScore"], ["stream.nRegexScore"],
    ["stream.seMatched"], ["stream.seScore"], ["stream.nSeScore"],
    ["stream.seadex"], ["stream.seadexBest"], ["stream.rankedRegexMatched"],
    ["stream.rseMatched"],
  ],
  // Task 143: docs track[] + user-list scenario tabs
  tracks: [["stream.audioTracks"], ["stream.subtitleTracks"]],
  release: [
    ["stream.site"], ["stream.country"], ["stream.date"], ["stream.episodeTitle"],
    ["stream.editions"], ["stream.proper"], ["stream.repack"], ["stream.remastered"],
    ["stream.regraded"], ["stream.uncensored"], ["stream.unrated"], ["stream.upscaled"],
    ["stream.hasChapters"], ["stream.idMatched"], ["stream.seasonPack"],
    ["stream.seasons"], ["stream.formattedSeasons"], ["stream.folderSeasons"],
    ["stream.formattedFolderSeasons"], ["stream.episodes"], ["stream.formattedEpisodes"],
    ["stream.folderEpisodes"], ["stream.formattedFolderEpisodes"], ["stream.seasonEpisode"],
  ],
  user: [
    ["user.languages"], ["user.subtitles"], ["user.resolutions"], ["user.qualities"],
    ["user.visualTags"], ["user.audioTags"], ["user.audioChannels"], ["user.encodes"],
    ["user.streamTypes"], ["user.releaseGroups"], ["user.keywords"],
  ],
  metadata: null, // every metadata.* field, matched by prefix
};
function collectUsedFields(nameTemplate, descriptionTemplate) {
  const used = new Set();
  const re = /\{(?:stream|metadata|service|addon|config|user|debug|track)\.([a-zA-Z0-9_]+)/g;
  for (const tpl of [String(nameTemplate || ""), String(descriptionTemplate || "")]) {
    let m;
    while ((m = re.exec(tpl))) used.add(m[0].slice(1));
  }
  return used;
}
function tabHasUsedField(tabId, used) {
  const fields = PREVIEW_TAB_FIELDS[tabId];
  if (fields === null) return [...used].some((f) => f.startsWith("metadata."));
  return fields.some((names) => names.some((n) => used.has(n)));
}
// Preview stream types + services (reference sets — preview inputs only; real
// cards always serve type http with no service).
const PREVIEW_STREAM_TYPES = [
  "p2p", "live", "stremio-usenet", "archive", "usenet", "debrid", "http",
  "external", "youtube", "error", "statistic", "info",
];
const PREVIEW_SERVICES = [
  ["realdebrid", "Real-Debrid", "RD"], ["alldebrid", "AllDebrid", "AD"],
  ["premiumize", "Premiumize", "PM"], ["debridlink", "Debrid-Link", "DL"],
  ["torbox", "TorBox", "TB"], ["easynews", "Easynews", "EN"],
  ["offcloud", "OffCloud", "OC"], ["easydebrid", "EasyDebrid", "ED"],
];
const numOrNull = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const listFromCsv = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8);
// Task 143: "1,2,5" → [1, 2, 5] for the docs' number[] fields
const numbersFromCsv = (v) => listFromCsv(v).map((s) => Number(s)).filter((n) => Number.isFinite(n));
const codesFromCsv = (v) => listFromCsv(v).filter((c) => /^[a-z][a-z-]{1,11}$/i.test(c)).map((c) => c.toLowerCase());
// Wire shape for /api/formatter-preview — mirrors exactly what the resolver
// passes into fieldsForStream for a real card. stream.name/title stay empty:
// the endpoint fills them through the REAL native builders, so the Default
// pass-through pair renders the same look in previews as on real cards.
function buildScenarioSample(input, scenarioLabel) {
  const meta = input.metadata || {};
  const parsed = input.parsed || {};
  const height = (String(input.filename || "").match(/(2160|1440|1080|720|576|480|360|240|144)p/i) || [])[1];
  const isSeries = meta.type === "series";
  const seasonPart = meta.season === "" || meta.season == null ? "" : String(Number(meta.season));
  const episodePart = meta.episode === "" || meta.episode == null ? "" : String(Number(meta.episode));
  const base = "https://cdn.example.com/" + (input.filename || "stream.mkv");
  const url = input.proxied ? "https://addon.example/proxy?url=" + encodeURIComponent(base) : base;
  return {
    label: scenarioLabel || "Preview",
    meta: {
      sourceLabel: input.sourceLabel || "4KHDHub",
      height: Number(height) || 0,
      bytes: numOrNull(input.size) || 0,
      folderSize: numOrNull(input.folderSize) || 0,
      bandwidth: numOrNull(input.bitrate) || 0,
      duration: numOrNull(input.duration) || 0,
      title: parsed.title || "",
      sourceType: parsed.quality || "",
      codec: parsed.codec || "",
      audioCodec: parsed.audioCodec || "",
      audioChannels: parsed.audioChannels || "",
      hdr: parsed.hdr || "",
      releaseGroup: parsed.releaseGroup || "",
      streamingPlatform: parsed.network || "",
      format: parsed.format || "",
      countryCodes: codesFromCsv(parsed.languages),
      subtitles: codesFromCsv(parsed.subtitles).map((lang) => ({ lang })),
      filename: input.filename || "",
      folderName: input.folderName || "",
      // Task 138: real-metadata token passthrough — the normaliser on the
      // server already accepts these keys (Task 137); the client sample just
      // never sent them, which is why the tokens previewed empty.
      bitDepth: input.bitDepth || "",
      specialTags: input.specialTags || "",
      resolutionLabel: input.resolutionLabel || "",
      subSource: input.subSource || "",
      year: parsed.year || "",
      indexer: input.indexer || "",
      seeders: numOrNull(input.seeders) ?? 0,
      age: input.age || "",
      message: input.message || "",
      infoHash: input.type === "p2p" ? (input.infoHash || "") : "",
      streamType: input.type || "http",
      proxied: !!input.proxied,
      library: !!input.library,
      private: !!input.private,
      freeleech: !!input.freeleech,
      preloading: !!input.preloading,
      regexMatched: input.regexMatched || "",
      regexScore: numOrNull(input.regexScore),
      maxRegexScore: numOrNull(input.maxRegexScore),
      seMatched: input.seMatched || "",
      seScore: numOrNull(input.seScore),
      maxSeScore: numOrNull(input.maxSeScore),
      rankedRegexMatched: listFromCsv(input.rankedRegexMatched),
      rseMatched: listFromCsv(input.rseMatched),
      seadex: !!input.seadex,
      seadexBest: !!input.seadexBest,
      // Task 143: track[] scenario values — structured here so the server
      // normaliser's previewTrackList accepts them untouched.
      audioTracks: parseTrackInput(input.audioTracks, "audio"),
      subtitleTracks: parseTrackInput(input.subtitleTracks, "sub"),
      // Task 143: Release / Season-Episode scenario values
      site: input.site || "", country: input.country || "", date: input.date || "",
      episodeTitle: input.episodeTitle || "", editions: listFromCsv(input.editions),
      proper: !!input.proper, repack: !!input.repack, remastered: !!input.remastered,
      regraded: !!input.regraded, uncensored: !!input.uncensored, unrated: !!input.unrated,
      upscaled: !!input.upscaled, hasChapters: !!input.hasChapters,
      idMatched: !!input.idMatched, seasonPack: !!input.seasonPack,
      seasons: numbersFromCsv(input.seasons),
      formattedSeasons: input.formattedSeasons || "",
      folderSeasons: numbersFromCsv(input.folderSeasons),
      formattedFolderSeasons: input.formattedFolderSeasons || "",
      episodes: numbersFromCsv(input.episodes),
      formattedEpisodes: input.formattedEpisodes || "",
      folderEpisodes: numbersFromCsv(input.folderEpisodes),
      formattedFolderEpisodes: input.formattedFolderEpisodes || "",
      seasonEpisode: listFromCsv(input.seasonEpisode),
    },
    stream: { name: "", title: "" },
    url,
    requestType: isSeries ? "series" : "movie",
    requestId: isSeries ? `tt0000001:${seasonPart}:${episodePart}` : "tt0000001",
    addonName: input.addonName || "",
    service: input.serviceId && input.serviceId !== "none" ? { id: input.serviceId, cached: !!input.cached } : null,
    addon: { presetId: input.presetId || "", manifestUrl: input.manifestUrl || "" },
    // Task 143: docs {user.*} lists — the configured-lists surface the
    // reference templates compare against (::in({user.languages}),
    // ::keep({user.audioTags}), ::where('lang={user.languages}')).
    user: {
      languages: listFromCsv(input.userLanguages),
      subtitles: listFromCsv(input.userSubtitles),
      resolutions: listFromCsv(input.userResolutions),
      qualities: listFromCsv(input.userQualities),
      visualTags: listFromCsv(input.userVisualTags),
      audioTags: listFromCsv(input.userAudioTags),
      audioChannels: listFromCsv(input.userAudioChannels),
      encodes: listFromCsv(input.userEncodes),
      streamTypes: listFromCsv(input.userStreamTypes),
      releaseGroups: listFromCsv(input.userReleaseGroups),
      keywords: listFromCsv(input.userKeywords),
    },
    metadata: {
      type: meta.type || "",
      isAnime: !!meta.isAnime,
      title: meta.title || "",
      titles: listFromCsv(meta.titles),
      year: numOrNull(meta.year),
      yearEnd: numOrNull(meta.yearEnd),
      season: numOrNull(meta.season),
      episode: numOrNull(meta.episode),
      episodeTitles: listFromCsv(meta.episodeTitles),
      genres: listFromCsv(meta.genres),
      runtime: numOrNull(meta.runtime),
      episodeRuntime: numOrNull(meta.episodeRuntime),
      absoluteEpisode: numOrNull(meta.absoluteEpisode),
      relativeAbsoluteEpisode: numOrNull(meta.relativeAbsoluteEpisode),
      originalLanguage: meta.originalLanguage || "",
      country: meta.country || "",
      latestSeason: numOrNull(meta.latestSeason),
      daysSinceRelease: numOrNull(meta.daysSinceRelease),
      daysSinceFirstAired: numOrNull(meta.daysSinceFirstAired),
      daysSinceLastAired: numOrNull(meta.daysSinceLastAired),
      hasNextEpisode: !!meta.hasNextEpisode,
      daysUntilNextEpisode: numOrNull(meta.daysUntilNextEpisode),
      anilistId: numOrNull(meta.anilistId),
      malId: numOrNull(meta.malId),
      hasSeaDex: !!meta.hasSeaDex,
    },
  };
}

const initialSelectedQualities = Object.fromEntries(qualities.map(({ key }) => [key, true]));
// Task 609: the new filter ladders default to ALL options selected — the
// same "all selected = everything passes" posture as the resolution grid's
// initial state (a fresh install filters nothing until the user unchecks).
const initialSelectedSourceTypes = Object.fromEntries(sourceTypeOptions.map(({ key }) => [key, true]));
const initialSelectedCodecs = Object.fromEntries(codecOptions.map(({ key }) => [key, true]));
const initialSelectedHdr = Object.fromEntries(hdrOptions.map(({ key }) => [key, true]));

// ── clipboard helpers ──
// Task 124: GESTURE-SAFE COPY. The old chain awaited the URL build before
// touching the clipboard — iOS Safari and in-app webviews revoke clipboard
// permission the instant the click gesture's call-stack unwinds, so EVERY
// await-then-copy failed silently ("copy addon url is not working"). Now:
//   • the URL is precomputed on every config change (state), so the click
//     handler copies SYNCHRONOUSLY from the gesture's call-stack;
//   • execCommand runs first inside the gesture (works in strict webviews),
//     the async Clipboard API fires as a backup for permission-gated
//     desktop browsers; success is reported once either path proves it.
function copyTextSync(text) {
  let legacyOk = false;
  try {
    // iOS-hardened textarea: 1px but INSIDE the viewport (off-screen elements
    // break iOS programmatic selection), no `readonly` on iOS (iOS refuses a
    // selection on readonly inputs — clipboard.js recipe), font-size 16px.
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent || "")
      || (/Mac/.test(navigator.platform || "") && "ontouchend" in document);
    const input = document.createElement("textarea");
    input.value = text;
    if (isIOS) { input.contentEditable = "true"; input.readOnly = false; }
    else input.setAttribute("readonly", "");
    input.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.01;border:none;padding:0;font-size:16px;";
    document.body.appendChild(input);
    if (input.focus) { try { input.focus({ preventScroll: true }); } catch { input.focus(); } }
    input.select();
    try { input.setSelectionRange(0, text.length); } catch {}
    legacyOk = document.execCommand("copy");
    input.remove();
  } catch { legacyOk = false; }
  let asyncOk = null;
  try {
    asyncOk = navigator.clipboard?.writeText
      ? navigator.clipboard.writeText(text).then(() => true, () => false)
      : Promise.resolve(false);
  } catch { asyncOk = Promise.resolve(false); }
  return { legacyOk, asyncOk };
}

// ── config → URL segment // Task 537: legacyCopy + copyUrlWhenReady removed — zero callers (superseded by the Task-124 copyTextSync chain) (identical scheme to the reference page) ──
async function compactConfigSegment(json) {
  if (typeof CompressionStream !== "function") return null;
  try {
    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    // Task 117: hex ("h") segments are the DEFAULT — base64url ("z") is
    // case-sensitive, and anything between this page and the player that
    // normalizes URL case (iOS paste flows, link previews, messaging apps,
    // client URL normalization) silently corrupted the payload: the addon
    // still installed but with NO config at all — native cards for every
    // source, exactly the "applied formats never show" report. Hex digits
    // survive lower/upper-casing, and the server decodes them after
    // lowercasing, so the whole mangling class is neutralized. ("z" remains
    // accepted server-side for every existing install.)
    let hex = "";
    for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
    return `h${hex}`;
  } catch {
    return null;
  }
}

// r32: LOCAL INSTALL-SEGMENT DECODER — the mirror of the server's
// decodeSegment, for the Import card. The ANONYMOUS install URL embeds the
// whole configuration in its path segment (h<hex> deflate — the default,
// Task 117 · z<base64url> deflate · plain URL-encoded JSON), so pasting that
// form into the Configuration URL box imports WITHOUT any server round-trip.
async function inflateJsonBytes(bytes) {
  if (typeof DecompressionStream !== "function") return null;
  try {
    // run-6 security-audit fix (confirmed low: decompression bomb): the
    // server mirror caps output at 1MB (addonConfig decodeSegment) — the
    // client port never happened, so a hostile h<hex> paste inflated
    // unbounded in the tab (130KB paste measured 64MB). Count the bytes and
    // bail past the same server cap; the catch converts it to the honest
    // decode-failure path.
    const INFLATE_OUTPUT_CAP = 1024 * 1024;
    let produced = 0;
    const counter = new TransformStream({
      transform(chunk, ctl) {
        produced += chunk.byteLength;
        if (produced > INFLATE_OUTPUT_CAP) ctl.error(new Error("inflate output cap"));
        else ctl.enqueue(chunk);
      },
    });
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).pipeThrough(counter);
    const text = await new Response(stream).text();
    if (text.length > INFLATE_OUTPUT_CAP) return null;
    return JSON.parse(text);
  } catch { return null; }
}
async function decodeInstallSegmentJson(seg) {
  const s = String(seg || "");
  try {
    if (/^h[0-9a-f]+$/i.test(s)) {
      const hex = s.slice(1);
      if (hex.length % 2) return null;
      const bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
      return await inflateJsonBytes(bytes);
    }
    if (/^z[A-Za-z0-9_-]+$/.test(s)) {
      let b64 = s.slice(1).replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return await inflateJsonBytes(bytes);
    }
    const dec = decodeURIComponent(s);
    if (dec.startsWith("{")) return JSON.parse(dec);
  } catch { /* fall through */ }
  return null;
}

// R14-27 (run-14, low — user ordered implementation): PROTECTED-shaped config
// values must never ride the decodable install-URL segment. The signed-in
// flow is already clean (the account URL carries no segment); the anonymous
// embedded segment previously carried febbox_ui_token and every *_api_key /
// *_token VALUE in plain (decodable) URL text — browser history, screenshots
// and share chats leaked working credentials. Every segment emitter funnels
// through manifestPath, so the strip here covers the anonymous install URL,
// the version-row copy/install links and the follow-arm links in one place.
// Vocabulary mirrors the server's PROTECTED_KEY_NAMES + PROTECTED_KEY_FIELD_RE
// (isApiKeyField's export vocabulary + the bare key/password/secret/jwt/token
// names). The addon resolves the missing keys honestly (sources honest-skip;
// the FEBBOX_* env rung still powers the febbox family — Task 350) and the
// dashboard note under the install box says so plainly.
const PROTECTED_BARE_NAMES = new Set(['key', 'password', 'passphrase', 'secret', 'credential', 'jwt', 'token', 'authtoken', 'accesstoken', 'refreshtoken', 'febbox_ui_token']);
function isProtectedConfigField(key) {
  const k = String(key || '').toLowerCase();
  if (PROTECTED_BARE_NAMES.has(k)) return true;
  return /(_api_?key$)|(_token(_id)?$)|(^(auth|access|refresh)token$)/i.test(k);
}

async function manifestPath(config) {
  // Task 198: install URLs embed the config segment — strip the LIBRARY
  // fields first or a saved-versions list would balloon the URL past
  // browser/server limits. Libraries sync through /api/config/{save,update}
  // payloads only, never through URLs.
  // R14-27: PROTECTED-shaped credential fields are stripped from the segment
  // too — a decodable install URL must never carry credential VALUES.
  const base = stripLibraries(config);
  const json = JSON.stringify(base, (key, value) => (key && isProtectedConfigField(key) ? undefined : value));
  const plain = encodeURIComponent(json);
  const compact = await compactConfigSegment(json);
  const segment = compact && compact.length < plain.length ? compact : plain;
  return `/${segment}/manifest.json`;
}

// ── Task 230: version install URLs are the ACCOUNT URL ──
// The per-version slug URL machinery is gone: every config version's Copy
// link / Install hands out the account's canonical /stremio/<uuid>/manifest
// (one live addon, main uuid + password login). Versions live on as named
// snapshots inside the dashboard (Activate / Save this change). The server
// additionally treats ANY legacy <uuid>-<slug> URL as a live alias of the
// account URL, so links and installs copied before this change keep working.

// ── shared components ──
function IconButton({ children, label, onClick, disabled, spinning }) {
  return h("button", { className: `icon-button${spinning ? " is-spinning" : ""}`, type: "button", onClick, disabled, "aria-label": label, title: label }, children);
}

function StatusDot({ status, name }) {
  const kind = status === "up" || status === "down" ? status : "unknown";
  const label = kind === "up" ? "Working" : kind === "down" ? "Down" : "Not checked yet";
  return h("span", { className: `provider-status-dot is-${kind}`, title: `${name}: ${label}`, "aria-label": label });
}

// Pick one lead tag (quality preferred, then speed); the rest collapse.
function providerTagLead(provider) {
  if (!provider.tags || !provider.tags.length) return { lead: null, rest: "" };
  const qualityTag = provider.tags.find((t) => /^[0-9]+K$|^[0-9]+p$/.test(t));
  const speedTag = provider.tags.find((t) => t === "Very Fast" || t === "Fast" || t === "Slow");
  const lead = qualityTag || speedTag || null;
  const restList = provider.tags.filter((t) => t !== lead);
  const rest = restList.join(" · ");
  return { lead, rest };
}

function ProviderCard({ provider, selected, status, onToggle }) {
  const { lead, rest } = providerTagLead(provider);
  return h(
    "button",
    { type: "button", className: `provider-card${selected ? " is-selected" : ""}`, onClick: onToggle, "aria-pressed": selected },
    h(
      "span",
      { className: "provider-card-top" },
      h("span", { className: "provider-name" }, provider.name),
      h("span", { className: "provider-card-top-right", style: { display: "flex", alignItems: "center", gap: "6px" } },
        h(StatusDot, { status, name: provider.name }),
        h("span", { className: "check-dot" }, h(Check, { size: 12, strokeWidth: 3 })),
      ),
    ),
    (lead || rest)
      ? h(
          "span",
          { className: "provider-tags" },
          lead ? h("span", { className: `provider-tag-lead${lead === "4K" ? " provider-tag-best" : ""}` }, lead) : null, // Task 408: the 4K lead rides the (previously dormant) .provider-tag-best accent — 4K-capable cards are scannable at a glance
          (lead && rest) ? h("span", { "aria-hidden": "true" }, " · ") : null,
          h("span", { className: "provider-tag-rest" }, rest),
        )
      : null,
  );
}

function QualityOption({ quality, selected, onToggle }) {
  return h(
    "button",
    { className: `quality-pill${selected ? " is-selected" : ""}`, onClick: onToggle, "aria-pressed": selected, style: { alignItems: "center", justifyContent: "space-between" } },
    h("span", { className: "provider-name" }, quality.label),
    h("span", { className: "check-dot", "aria-hidden": "true" }, h(Check, { size: 12, strokeWidth: 3 })),
  );
}

// Task 522 (owner: "add search option for sources in per source cap … same like
// search in sources sections but without showing results for 4k,1080 resolution
// tags in search results, and when pressing per source cap its opening too slow,
// fix it to open faster"): the drawer mounts one row per selected source × quality
// tier (82 sources × 10 tiers ≈ 820 rows on the default everything-selected wall —
// every one of these rows was re-created on EVERY parent render). memo() bails a
// row out of re-render unless one of its five props changed (quality/providerId/
// providerName are stable module data, mode is a primitive, onChange is a stable
// useCallback below) — typing in the drawer search or toggling anything elsewhere
// in the app now reconciles the drawer without touching a single row.
const QualityLimitRow = React.memo(function QualityLimitRow({ quality, providerId, providerName, mode, onChange }) {
  // Undefined/absent = included, no cap. 0 = explicit block. >0 = cap.
  const enabled = mode !== 0;
  const currentLimit = enabled ? (mode || "") : "";
  return h(
    "div",
    { className: "quality-limit-item" },
    h("span", { className: "cap-label" }, quality.label),
    h(
      "span",
      { className: "quality-limit-field" },
      h("input", {
        type: "number", min: "1", max: "20", step: "1", inputMode: "numeric",
        value: currentLimit, placeholder: "", disabled: !enabled,
        "aria-label": `Max ${quality.label} streams from ${providerName}`,
        onChange: (e) => {
          const digits = e.target.value.replace(/[^0-9]/g, "");
          if (digits === "") { onChange(`${providerId}_${quality.rank}`, ""); return; }
          let n = parseInt(digits, 10);
          if (n > 20) n = 20;
          onChange(`${providerId}_${quality.rank}`, n > 0 ? n : "");
        },
      }),
      h("span", { className: "inf-badge", "aria-hidden": "true" }, "∞"),
    ),
    h("button", {
      type: "button", role: "switch", "aria-checked": enabled,
      "aria-label": `${enabled ? "Block" : "Allow"} ${quality.label} from ${providerName}`,
      className: `toggle-switch${enabled ? " is-on" : ""}`,
      onClick: () => onChange(`${providerId}_${quality.rank}`, enabled ? 0 : ""),
    }),
  );
});

// Task 522 (owner: "when pressing per source cap its opening too slow, fix it to
// open faster" + "add search option for sources in per source cap … same like
// search in sources sections but without showing results for 4k,1080 resolution
// tags in search results"). Three laws:
//   1. KEEP-MOUNTED AFTER THE FIRST OPEN — the old drawer returned null whenever it
//      was closed, so EVERY open synchronously mounted ~820 rows (82 selected
//      sources × 10 tiers, each row an input + an ∞ badge + a toggle) in one
//      render — the "pressing per source cap is too slow". The drawer now mounts
//      ONCE (first open) and afterwards just flips `hidden` (display:none via
//      configure.css — the class's display:grid would beat the UA [hidden] rule):
//      every subsequent open is a visibility flip, zero mounting.
//   2. PROGRESSIVE FIRST MOUNT — even the first open paints instantly: the shell
//      (search row + hint + box) plus the first chunk of source sections mounts
//      with the open, and the rest fills in through requestIdleCallback chunks
//      (setTimeout fallback) until every selected source is in. The user sees the
//      top of the drawer immediately; by the time they scroll, the tail exists.
//      Once fully ramped the limiter is Infinity, so sources selected later always
//      appear immediately.
//   3. THE DRAWER SEARCH — same rankProviders law as the Sources wall (prefix →
//      contains → tag buckets, multi-token, accent-folded, deterministic), with ONE
//      deliberate difference: a token that IS a resolution tag ("4k", "1080",
//      "1080p", "1440", … — RESOLUTION_TAG_TOKENS below) can never tag-match, so
//      searching "4k" here does NOT return the 30 tag-only 4K sources; sources
//      named like 4KHDHub still lead through the name buckets. Non-resolution
//      tags (Anime, HLS, Regional, …) keep the wall's full three-bucket behavior.
//      The query state is LOCAL to this component, so typing re-renders only the
//      drawer subtree (and the memo'd rows make even that near-free).
const QUALITY_DRAWER_FIRST_CHUNK = 6;
const QUALITY_DRAWER_RAMP_CHUNK = 12;
function QualityDrawer({ open, providers: selectedProviders, qualityLimits, onChange }) {
  const [everOpened, setEverOpened] = useState(false);
  // Task 523 (owner: "the search is too slow typing even i have finished typing its
  // too slow to type, fix this latency error for per source cap in source sections"):
  // the old search input was CONTROLLED — every keystroke scheduled a synchronous
  // React re-render of the whole drawer subtree (82 sections × 10 tiers ≈ 820 row
  // elements rebuilt + rankProviders over all providers) BEFORE the typed character
  // could even appear, so on slower devices characters landed seconds late. Now:
  //   ① the input is UNCONTROLLED (defaultValue + ref) — the browser owns the echo,
  //     a keystroke paints instantly with ZERO React work, whatever the device;
  //   ② the APPLIED query (the state that drives the list) rides a 140ms debounce,
  //     so the filtered list settles once after the typing pause instead of once per
  //     keystroke; Clear commits immediately (no debounce);
  //   ③ the rank is memoized on the applied query + the selected-provider id set
  //     (the providers ARRAY identity changes every parent render — a filter() — so
  //     keying on it would re-rank every render); toggling a cap, a ramp step or any
  //     unrelated parent render no longer re-ranks or rebuilds the list.
  // The search LAW is untouched: same rankProviders + tagDeny, same limiter rules
  // (a filtered result always mounts whole), same Clear/empty state/aria/hint text.
  const [capSearch, setCapSearch] = useState("");
  const searchRef = useRef(null);
  const searchTimer = useRef(0);
  useEffect(() => () => clearTimeout(searchTimer.current), []);
  const applySearch = useCallback(() => {
    clearTimeout(searchTimer.current);
    searchTimer.current = 0;
    setCapSearch(searchRef.current ? searchRef.current.value : "");
  }, []);
  const scheduleSearch = useCallback(() => {
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(applySearch, 140);
  }, [applySearch]);
  // The first-mount limiter: starts at FIRST_CHUNK so the very first open render
  // is small, ramps up chunk by chunk, and ends at Infinity (unlimited).
  const [renderLimit, setRenderLimit] = useState(QUALITY_DRAWER_FIRST_CHUNK);
  const rampRef = useRef(false);
  const providersRef = useRef(null);
  providersRef.current = selectedProviders;
  useEffect(() => { if (open) setEverOpened(true); }, [open]);
  useEffect(() => {
    if (!everOpened || rampRef.current) return;
    rampRef.current = true;
    let n = QUALITY_DRAWER_FIRST_CHUNK;
    const idle = typeof window.requestIdleCallback === "function"
      ? (fn) => window.requestIdleCallback(fn, { timeout: 400 })
      : (fn) => setTimeout(fn, 40);
    const step = () => {
      n += QUALITY_DRAWER_RAMP_CHUNK;
      const total = (providersRef.current || []).length;
      if (n >= total) setRenderLimit(Infinity);
      else { setRenderLimit(n); idle(step); }
    };
    idle(step);
  }, [everOpened]);
  const q = capSearch.trim();
  // Task 523: memoized rank — runs on the APPLIED query only, keyed on the query and
  // the id set (identity of selectedProviders changes every parent render). All hooks
  // stay ABOVE the early return (Rules of Hooks).
  const providersSig = selectedProviders.map((p) => p.id).join("\n");
  const matched = useMemo(
    () => (q ? rankProviders(providersRef.current, q, { tagDeny: RESOLUTION_TAG_TOKENS }) : providersRef.current),
    [q, providersSig],
  );
  if (!everOpened || !selectedProviders.length) return null;
  // The progressive limiter applies ONLY to the unsearched wall; a filtered
  // result set is exactly what the user asked to see, so it always mounts whole.
  const shown = q ? matched : matched.slice(0, renderLimit);
  return h(
    "div",
    { className: "quality-drawer", hidden: !open },
    h("div", { className: "quality-drawer-search" },
      h("input", {
        type: "search", ref: searchRef, defaultValue: "", onChange: scheduleSearch,
        placeholder: "Search providers (name or tag)…",
        "aria-label": "Search providers in per-source caps",
      }),
      q ? h("button", { className: "clear-button", type: "button", "aria-label": "Clear per-source caps search", onClick: () => { if (searchRef.current) searchRef.current.value = ""; applySearch(); } }, "Clear") : null,
    ),
    h("p", { className: "quality-drawer-hint" }, "Same search as the Sources wall — except resolution tags (4K, 1080p, …) never match here; search by name."),
    shown.length
      ? shown.map((provider) =>
          h(
            "div",
            { key: provider.id, className: "quality-drawer-section" },
            h("div", { className: "quality-drawer-heading" }, provider.name),
            h(
              "div",
              { className: "quality-limits-grid" },
              qualities.map((quality) =>
                h(QualityLimitRow, {
                  key: quality.rank, quality,
                  providerId: provider.id, providerName: provider.name,
                  mode: qualityLimits[`${provider.id}_${quality.rank}`],
                  onChange,
                }),
              ),
            ),
          ),
        )
      : h("p", { className: "quality-drawer-empty" }, `No providers match "${q}" — resolution tags don't match here; clear the search to see all ${selectedProviders.length} selected.`),
  );
}

// ═══════════════════════════ r24 THEMES PANE ═══════════════════════════
// The reference page's Look section, renamed Themes, ported same-to-same in
// structure and order — header (Random + Reset) → Looks presets → Theme →
// Accent colour (hue wheel + fine tune + presets) → Background (+ aurora) →
// Typography → Style → Motion (page animation + speed + hover glow; the 3D
// tilt controls were removed by Task 472 — user order). Deliberate user
// deltas: NO Snow card, NO Cursor card (and no goal-
// bar style — nothing in this app renders a goal bar, and every option we
// ship must actually work). NO cursor option box.
// r26 (user order: "Remove completely Accent colour"): the HueWheel component
// and the whole Accent colour section (wheel + fine tune + exact colour +
// presets) are REMOVED from the Themes pane. The accent still exists — the
// Looks presets / Random / Reset set its HSL — it just has no hand-tuning UI
// anymore.
function LookRange({ label, value, min, max, step, unit, onChange }) {
  // r31 (user, img_5207: "our sliding bars are not smooth, its laggy"): the
  // old control was a CONTROLLED input firing onChange (→ setLook → full
  // ThemesPane re-render + applyLookToDom) on EVERY input event — high-rate
  // touch digitizers emit several events per frame, so React re-rendered
  // multiple times per frame and the thumb visibly lagged. The input is
  // UNCONTROLLED now (the browser owns the thumb — native smoothness, the
  // reference behaves exactly this way), the <output> label updates directly
  // in the DOM, and setLook commits are rAF-COALESSED (max one render per
  // frame). External value changes (preset/Random/Reset/save-load/version
  // activation) still sync the thumb whenever the user is not dragging.
  const inRef = useRef(null), outRef = useRef(null);
  const draggingRef = useRef(false), rafRef = useRef(0);
  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);
  // r33: the track's accent fill up to the thumb is painted by CSS from the
  // --rg-fill percentage (custom thumb skin — see configure.css). A plain
  // style write per input event: no render, no layout, no jank.
  const paintFill = (el, v) => {
    if (!el) return;
    const lo = Number(min), hi = Number(max);
    const pct = hi > lo ? ((Number(v) - lo) / (hi - lo)) * 100 : 0;
    el.style.setProperty("--rg-fill", `${Math.max(0, Math.min(100, pct))}%`);
  };
  useEffect(() => {
    if (draggingRef.current) return;
    const el = inRef.current;
    if (el && Number(el.value) !== Number(value)) el.value = String(value);
    paintFill(el, value);
    if (outRef.current) outRef.current.textContent = `${value}${unit || ""}`;
  }, [value, unit]);
  const commit = () => {
    rafRef.current = 0;
    const el = inRef.current;
    if (el) onChange(Number(el.value));
  };
  const onInput = () => {
    draggingRef.current = true;
    const el = inRef.current;
    if (el) paintFill(el, el.value);
    if (outRef.current && el) outRef.current.textContent = `${el.value}${unit || ""}`;
    if (!rafRef.current) rafRef.current = requestAnimationFrame(commit);
  };
  const endDrag = () => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); commit(); }
    draggingRef.current = false;
  };
  return h("div", { className: "lk-rg-wrap" },
    h("span", { className: "lab" }, label),
    h("div", { className: "lk-rg" },
      h("input", { type: "range", min, max, step: step || 1, defaultValue: value, "aria-label": label,
        ref: inRef, onInput,
        onPointerDown: () => { draggingRef.current = true; }, onPointerUp: endDrag, onPointerCancel: endDrag,
        onBlur: endDrag, onKeyUp: endDrag }),
      h("output", { ref: outRef }, `${value}${unit || ""}`)));
}
function LookSeg({ options, value, onChange, labels }) {
  return h("div", { className: "look-seg" },
    options.map((o) => h("button", { key: o, type: "button", className: value === o ? "on" : "", onClick: () => onChange(o) },
      (labels && labels[o]) || (o === "none" ? "None" : o[0].toUpperCase() + o.slice(1)))));
}
function LookToggle({ label, desc, on, onChange }) {
  return h("div", { className: "look-sw" },
    h("div", { className: "l" }, h("b", null, label), desc ? h("small", null, desc) : null),
    h("button", { type: "button", className: `toggle-switch${on ? " is-on" : ""}`, role: "switch", "aria-checked": on, "aria-label": label, onClick: () => onChange(!on) }));
}

// Task 472 (user order: "Remove 3D tilt permanently and completely"): the
// r28 TiltStatusRow (the device-tilt permission/liveness status row) is
// REMOVED with the tilt engine — no tilt surface remains to report on.
function ThemesPane({ look, setLook, lookMsg, onReplay }) {
  const effThemeKey = look.theme === "auto" ? ((window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) ? "glacier" : "oled") : look.theme;
  const effTone = effThemeKey ? LOOK_THEMES[effThemeKey].tone : (document.documentElement.dataset.theme === "light" ? "light" : "dark");
  const effBg = effThemeKey ? LOOK_THEMES[effThemeKey].bg : PHOENIX_PALETTE[effTone === "light" ? "light" : "dark"].bg;
  const bgs = [
    ["theme", "Theme default", effBg],
    ...Object.entries(LOOK_BGS).map(([k, v]) => [k, v.n, v.img]),
    ["custom", "Custom gradient", `linear-gradient(${look.bgAng}deg,${look.bgA},${look.bgB})`],
  ];
  const themeEntries = [[null, { n: "PhoeniX", d: "Our own default" }], ...Object.entries(LOOK_THEMES), ["auto", { n: "Auto", d: "Follows your device" }]];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  // Task 485 (owner img_5434/5435: "i selected blizzard looks and its selected, it shows selected box and disappears — fix it to show the selected same box glow/line to those which user selects only this issue for looks section, other are showing"): the Looks cards never carried a selected state — className was hardcoded "lk", so only the CSS press-flash showed and the highlight vanished the moment the state settled. Mirror the Theme grid's `.on` highlight exactly: a preset card is ON when every field that preset sets matches the live look (tapping another preset, Random, Reset, or overriding the background honestly clears it).
  const looksPresetActive = (n) => { const p = LOOKS[n]; return !!p && Object.keys(p).every((k) => look[k] === p[k]); };
  return h("div", null,
    h("div", { className: "tab-head" },
      h("div", null, h("h2", null, "Themes"), h("p", null, "Make PhoeniX yours. Everything here changes the whole app instantly and syncs on Save.")),
      h("div", { className: "tab-actions" },
        h("button", { className: "button ghost", type: "button", onClick: () => {
          const theme = pick(Object.keys(LOOK_THEMES));
          const dark = LOOK_THEMES[theme].tone === "dark";
          setLook({
            theme, bg: "theme",
            hue: Math.floor(Math.random() * 360), sat: 70 + Math.floor(Math.random() * 30), shift: 30 + Math.floor(Math.random() * 100),
            font: pick(Object.keys(LOOK_FONTS).filter((k) => k !== "phoenix")), surf: pick(["glass", "solid", "outline", "liquid"]),
            rad: 12 + Math.floor(Math.random() * 22), dens: pick(["compact", "cozy", "roomy"]), aur: 20 + Math.floor(Math.random() * 65),
            anim: pick(["breathe", "slide", "pop", "blur"]), glow: Math.random() > 0.3,
            lit: dark ? 62 + Math.floor(Math.random() * 16) : 52 + Math.floor(Math.random() * 10),
          }, { ok: true, text: "Fresh random look" });
        } }, h(Dices, { size: 15 }), "Random"),
        h("button", { className: "button ghost", type: "button", onClick: () => setLook({ ...LOOK_DEFAULTS, uiTheme: look.uiTheme }, { ok: true, text: "Themes reset to the PhoeniX defaults" }) }, h(RotateCcw, { size: 15 }), "Reset themes"),
      ),
    ),
    lookMsg ? h("p", { role: "status", style: { margin: "0 0 10px", color: lookMsg.ok ? "var(--success)" : "var(--danger)", fontSize: "0.8rem", fontWeight: 600 } }, lookMsg.text) : null,

    // ── Looks presets (one tap sets theme, accent, font, surfaces together) ──
    h("section", { className: "section" },
      h("h3", { className: "lk-h3" }, "Looks"),
      h("p", { className: "lk-sub" }, "One tap sets theme, accent, font and surfaces together."),
      h("div", { className: "lk-grid lk-grid-3" },
        Object.entries(LOOKS).map(([n, l]) => h("button", { key: n, className: `lk${looksPresetActive(n) ? " on" : ""}`, "aria-pressed": looksPresetActive(n), type: "button", onClick: () => setLook({ ...LOOK_DEFAULTS, ...l }, { ok: true, text: n + " look applied" }) },
          h("div", { className: "sw3", style: { background: `linear-gradient(90deg,hsl(${l.hue} ${l.sat}% ${l.lit}%),hsl(${(l.hue + l.shift) % 360} ${l.sat}% ${l.lit}%))` } }),
          h("b", null, n),
          h("small", null, `${LOOK_THEMES[l.theme].n} · ${LOOK_FONTS[l.font].n}`))),
      ),
    ),

    // ── Theme grid ──
    h("section", { className: "section" },
      h("h3", { className: "lk-h3" }, "Theme"),
      h("p", { className: "lk-sub" }, look.bg !== "theme" ? "A background override is on. Picking a theme switches the background back to the theme." : "Dark, light, or animated."),
      h("div", { className: "lk-grid lk-grid-4" },
        themeEntries.map(([k, t]) => h("button", { key: k || "phoenix", className: `thm${look.theme === k ? " on" : ""}`, type: "button", onClick: () => setLook({ theme: k, bg: "theme" }) },
          h("div", { className: "pv2", style: { background: k === "auto" ? "linear-gradient(90deg,#000 50%,#e4f0fa 50%)" : (k ? t.bg : PHOENIX_PALETTE.dark.bg) } }),
          h("b", null, t.n),
          h("small", null, t.d))),
      ),
    ),

    // r26: the Accent colour section is REMOVED (user order). hue/sat/lit/
    // shift remain look state — presets/Random/Reset still drive them — but
    // there is no hand-tuning UI anymore.

    // ── Background ──
    h("section", { className: "section" },
      h("h3", { className: "lk-h3" }, "Background"),
      h("p", { className: "lk-sub" }, "Solid colours, gradients, or your own."),
      h("div", { className: "lk-grid lk-grid-4" },
        bgs.map(([k, n, img]) => {
          // r36 (user img_5277/5278: "Solid white"/"Ice" labels unreadable,
          // light custom gradients always white ink): the label ink follows
          // the SWATCH's own fill luminance, not the static LOOK_BGS tone
          // table — solid hexes, preset gradient stops and the custom
          // pair are all averaged (lookBgStops/lookLum); dark ink over
          // light swatches, light ink over dark, with a matching halo.
          // Every preset reproduces the tone-table result byte-identically;
          // only the custom swatch changes (that was the bug).
          let lums;
          if (k === "theme") lums = [lookLum(lookHex2rgb(effBg))];
          else if (k === "custom") lums = [lookLum(lookHex2rgb(look.bgA)), lookLum(lookHex2rgb(look.bgB))];
          else { const st = lookBgStops({ bg: k }); lums = st ? st.map((s) => lookLum(lookHex2rgb(s.hex))) : [0]; }
          const swL = lums.reduce((a, b) => a + b, 0) / (lums.length || 1);
          const swLight = swL > 0.45;
          return h("button", {
            key: k, type: "button", className: `bgo${look.bg === k ? " on" : ""}`,
            style: {
              background: img,
              color: swLight ? "#0b1a2e" : "#fff",
              textShadow: swLight ? "0 1px 3px rgba(255,255,255,.55)" : "0 1px 3px rgba(0,0,0,.55)",
            },
            onClick: () => setLook({ bg: k }),
          }, n);
        })),
      look.bg === "custom" ? h("div", { className: "row", style: { marginTop: 14 } },
        h("div", { className: "cr" }, h("input", { type: "color", value: look.bgA, "aria-label": "Gradient start", onChange: (e) => setLook({ bgA: e.target.value }) }), h("span", { className: "mut" }, "Start")),
        h("div", { className: "cr" }, h("input", { type: "color", value: look.bgB, "aria-label": "Gradient end", onChange: (e) => setLook({ bgB: e.target.value }) }), h("span", { className: "mut" }, "End")),
      ) : null,
      // r34 (user img_5215: "check its too narrow for angle, create its own
      // row above of aurora glow"): the Angle control shared one flex row
      // with the Start/End swatches — on a phone the slider compressed to
      // ~90px for a 0–360 range (≈3.3°/px, drags felt broken). It now owns a
      // FULL-WIDTH row directly above the Aurora glow slider (the user's
      // exact prescription), so the same-to-same reference behaviour stays
      // and the drag precision matches the reference's full-width sliders.
      look.bg === "custom" ? h("div", { style: { marginTop: 14 } },
        h(LookRange, { label: "Angle", value: look.bgAng, min: 0, max: 360, unit: "°", onChange: (v) => setLook({ bgAng: v }) }))
      : null,
      h(LookRange, { label: "Aurora glow", value: look.aur, min: 0, max: 100, unit: "%", onChange: (v) => setLook({ aur: v }) }),
    ),

    // ── Typography ──
    h("section", { className: "section" },
      h("h3", { className: "lk-h3" }, "Typography"),
      h("p", { className: "lk-sub" }, "Headings and body text."),
      h("div", { className: "lk-grid lk-grid-3" },
        Object.entries(LOOK_FONTS).map(([k, f]) => h("button", { key: k, type: "button", className: `fnt${look.font === k ? " on" : ""}`, onClick: () => setLook({ font: k }) },
          h("div", { className: "fh", style: { fontFamily: f.h + ",system-ui" } }, "Cold streams"),
          h("div", { className: "fbd", style: { fontFamily: f.b + ",system-ui" } }, "Warm playback for every screen."),
          h("div", { className: "nm" }, `${f.n} · ${f.d}`))),
      ),
      h(LookRange, { label: "Text size", value: look.fs, min: 88, max: 125, unit: "%", onChange: (v) => setLook({ fs: v }) }),
    ),

    // ── Style ──
    h("section", { className: "section" },
      h("h3", { className: "lk-h3" }, "Style"),
      h("span", { className: "lab" }, "Surfaces"),
      h(LookSeg, { options: ["glass", "solid", "outline", "liquid"], value: look.surf, onChange: (v) => setLook({ surf: v }) }),
      h(LookRange, { label: "Corner roundness", value: look.rad, min: 6, max: 38, unit: "px", onChange: (v) => setLook({ rad: v }) }),
      h("span", { className: "lab" }, "Spacing"),
      h(LookSeg, { options: ["compact", "cozy", "roomy"], value: look.dens, onChange: (v) => setLook({ dens: v }) }),
      // r26 (user order): "Remove completely ... navigate position, navigate
      // labels" — both controls are GONE. The nav is permanently stock.
    ),

    // ── Motion ──
    h("section", { className: "section" },
      h("h3", { className: "lk-h3" }, "Motion"),
      h("p", { className: "lk-sub" }, "How pages and cards arrive."),
      h("span", { className: "lab" }, "Page animation"),
      h("div", { className: "row" },
        LOOK_ANIMS.map((k) => h("button", { key: k, type: "button", className: `lk-chip${look.anim === k ? " on" : ""}`, onClick: () => setLook({ anim: k }) }, k === "none" ? "None" : k[0].toUpperCase() + k.slice(1))),
        h("button", { type: "button", className: "lk-chip", onClick: onReplay }, h(RotateCcw, { size: 13 }), " Replay"),
      ),
      h(LookRange, { label: "Animation speed", value: look.animSpd, min: 40, max: 220, step: 5, unit: "%", onChange: (v) => setLook({ animSpd: v }) }),
      h(LookToggle, { label: "Hover glow", desc: "A soft light follows your pointer over cards", on: look.glow, onChange: (v) => setLook({ glow: v }) }),
      // Task 472 (user order): the "3D tilt" toggle, the "Tilt degrees" dial
      // and the r28 TiltStatusRow are REMOVED with their engine — the Motion
      // section ships page animation + speed + hover glow, nothing else.
    ),
  );
}

// ═══════════════════════════ App ═══════════════════════════
// ═══ Task 365/366 (img_5274/5275 + img_5282): provider-search RANKING ═══
// The Task-347 filter matched name OR id OR tags as one flat list, so a
// "4k" search ranked every 4K-TAGGED source (CineWave, VidLink, …) above
// the one source whose TITLE is "4KHDHub". Task 365 split title vs tags;
// Task 366 (user: "show all sources that starts with H … as per
// alphabetically example: Ha, Hb. Don't show first UHDmovies … then only
// after those which has the same word in middle") splits the TITLE bucket
// again: prefix matches (name or id STARTS WITH the query) lead in
// alphabetical order, mid-title contains matches follow (also
// alphabetical), and tag-only matches (HLS, 4K, Mainstream, …) stay
// secondary in registry order. Empty query = the registry wall order.
// Task 373 (P0-3 search-ranking polish) closes three gaps WITHOUT moving a
// single pinned example: ① MULTI-WORD — "4k hub" used to match NOTHING (no
// name contains the literal "4k hub"), so the query now splits on
// whitespace and a source survives only when EVERY token matches by the
// same prefix→contains→tag law, landing in the WORST (lowest) tier any of
// its tokens earned — a tag-only token keeps a prefix token honest
// ("4k hub": 4KHDHub = prefix+contains → the contains lead; a tag+prefix
// source falls to the tag bucket). One token reproduces the Task-366
// buckets exactly. ② ACCENTS — names, ids, tags and the query all fold
// through NFD + strip combining marks, so "CinéCafé" answers to "cine".
// ③ DETERMINISM — equal names tie-break on id, so the order never depends
// on registry insertion order.
// Task 522 (owner: "add search option for sources in per source cap … same like
// search in sources sections but without showing results for 4k,1080 resolution
// tags in search results"): an optional opts.tagDeny (a Set of folded tokens)
// makes those tokens TAG-INERT — they still match through the name/id buckets,
// but they can never ride the tag bucket. The Sources wall passes no opts (the
// wall's law is byte-identical); the per-source caps drawer passes
// RESOLUTION_TAG_TOKENS so a "4k" search there lists the sources NAMED 4k-something
// instead of every one of the 30 sources carrying the 4K tag.
const RESOLUTION_TAG_TOKENS = new Set([
  "4k", "8k", "2160", "2160p", "1440", "1440p", "1080", "1080p", "720", "720p",
  "576", "576p", "480", "480p", "360", "360p", "240", "240p", "144", "144p",
  "uhd", "fhd", "qhd", "hd", "sd",
]);
function rankProviders(all, q, opts = {}) {
  const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const raw = String(q ?? "").trim();
  if (!raw) return all;
  const tokens = raw.split(/\s+/).map(fold).filter(Boolean);
  if (!tokens.length) return all;
  const tagDeny = opts.tagDeny || null;
  const prefixHit = [], containsHit = [], tagHit = [];
  for (const p of all) {
    const nm = fold(p.name), id = fold(p.id);
    const tags = fold(Array.isArray(p.tags) ? p.tags.join(" ") : String(p.tags || ""));
    let worst = -1, matched = true;
    for (const tok of tokens) {
      let t;
      if (nm.startsWith(tok) || id.startsWith(tok)) t = 0;
      else if (nm.includes(tok) || id.includes(tok)) t = 1;
      else if (tagDeny && tagDeny.has(tok)) { matched = false; break; }
      else if (tags.includes(tok)) t = 2;
      else { matched = false; break; }
      if (t > worst) worst = t;
    }
    if (!matched) continue;
    if (worst === 0) prefixHit.push(p);
    else if (worst === 1) containsHit.push(p);
    else tagHit.push(p);
  }
  const byName = (a, b) => fold(a.name || a.id).localeCompare(fold(b.name || b.id))
    || String(a.id ?? "").localeCompare(String(b.id ?? ""));
  return [...prefixHit.sort(byName), ...containsHit.sort(byName), ...tagHit];
}

// ── Task 392 (reworked Task 393; split notices Task 395): LEGAL DISCLAIMER
// consent gate + Privacy Policy ── User orders: Task 393: "Instead of i agree
// use I CONSENT / I DO NOT CONSENT … If user press and confirm i do not
// consent then show 404 landing page. Don't open our configuration ui page …
// Make sure every time ask this for all users … For privacy and policy show
// them we don't hold your any of the data related notice … with bold letter
// highlights." … Create its own notice for privacy and policy and disclaimer.
// First show the privacy and policy beside of that add disclaimer option at
// the bottom footer."
// Task 627 (owner: "remove the legal disclaimer from showing when user
// refresh or open configuration ui, and also remove I DONOT CONSENT option
// for legal disclaimer, don't remove legal disclaimer from the bottom
// footer"): the consent gate + its I DO NOT CONSENT option are GONE — the
// legal copy renders ONLY through the footer's two notices now.
// One body component per notice renders the EXACT legal copy in EVERY place
// (the footer's Disclaimer modal shares LegalDisclaimerBody; the footer's
// Privacy Policy modal renders PrivacyPolicyBody) so the surfaces can never
// drift. [Our Addon Name] → PhoeniX (the addon's real name, manifest +
// sidebar brand).
const LEGAL_ADDON_NAME = "PhoeniX";

function LegalDisclaimerBody() {
  const bullet = (text, key) => h("li", { key }, text);
  // Task 393: bold letter highlights on the load-bearing phrases (user:
  // "with bold letter highlights") — the copy stays verbatim.
  return h("div", { className: "legal-doc" },
    h("p", { className: "legal-doc-p" },
      h("strong", null, LEGAL_ADDON_NAME), " is a Stremio/Nuvio addon that programmatically retrieves metadata and streaming links from publicly available third-party websites. It ",
      h("strong", null, "does NOT host, store, upload, encode, or distribute any media files"), "."),
    h("h4", { className: "legal-doc-h" }, "How it works:"),
    h("ul", { className: "legal-doc-ul" },
      bullet("The addon sends requests to third-party sources to retrieve publicly available information (titles, metadata, stream URLs)."),
      bullet([
        "All media content is served ",
        h("strong", { key: "b" }, "directly from those third-party servers"),
        " to the user's device.",
      ]),
      bullet([
        LEGAL_ADDON_NAME + " has ",
        h("strong", { key: "b" }, "no control"),
        " over the content hosted by third parties.",
      ]),
    ),
    h("h4", { className: "legal-doc-h" }, "The developer of " + LEGAL_ADDON_NAME + ":"),
    h("ul", { className: "legal-doc-ul" },
      bullet([
        h("strong", { key: "b" }, "Does not own, host, or control"),
        " any media content.",
      ]),
      bullet([
        h("strong", { key: "b" }, "Does not upload, store, or process"),
        " video/audio files.",
      ]),
      bullet([
        "Is ",
        h("strong", { key: "b" }, "not responsible"),
        " for the legality or availability of content served by third-party sources.",
      ]),
    ),
    h("h4", { className: "legal-doc-h" }, "User Responsibility:"),
    h("ul", { className: "legal-doc-ul" },
      bullet([
        "Users are ",
        h("strong", { key: "b" }, "solely responsible"),
        " for ensuring their use of this addon complies with all applicable laws in their jurisdiction.",
      ]),
      bullet([
        "Access to or use of any content through this addon is at the user's ",
        h("strong", { key: "b" }, "own discretion and risk"),
        ".",
      ]),
    ),
    h("h4", { className: "legal-doc-h" }, "DMCA / Copyright Takedown:"),
    h("p", { className: "legal-doc-p" }, "If you believe that a link or metadata item retrieved by this addon infringes your copyright, please contact ",
      h("strong", null, "the hosting websites or file hosts rather than to this website"), "."),
    h("p", { className: "legal-doc-p" }, "We will promptly remove or disable access to any infringing link or metadata item that this addon serves upon receipt of a valid notice."),
    h("p", { className: "legal-doc-p" }, "This addon is provided ",
      h("strong", null, "\u201CAS IS\u201D"), " without warranty of any kind."),
  );
}

// ── Task 393: the plain-language PRIVACY POLICY ("we don't hold your data").
// User order: "For privacy and policy show them we don't hold your any of the
// data related notice, create a perfect understanding notice". Honest by
// construction: the ONE thing stored is the configuration the user types and
// saves under their own UUID + password (server-side, erasable via Danger
// Zone → Delete account) — everything else about the user does not exist.
function PrivacyPolicyBody() {
  const bullet = (text, key) => h("li", { key }, text);
  return h("div", { className: "legal-doc" },
    h("p", { className: "legal-doc-p legal-doc-lead" },
      h("strong", null, LEGAL_ADDON_NAME + " does not hold your personal data. "),
      "No sign-up, no email requirement, no tracking, no analytics, no advertising — and no media files on our servers."),
    h("h4", { className: "legal-doc-h" }, "What we never collect:"),
    h("ul", { className: "legal-doc-ul" },
      bullet([
        "Your identity — ",
        h("strong", { key: "b" }, "no name, no phone number, no payment details, no ID"),
        ". Ever.",
      ]),
      bullet([
        "Your behaviour — ",
        h("strong", { key: "b" }, "no analytics, no trackers, no fingerprinting, no advertising cookies"),
        ".",
      ]),
      bullet([
        "Your activity — ",
        h("strong", { key: "b" }, LEGAL_ADDON_NAME + " does not know what you stream"),
        " and keeps no watch history.",
      ]),
    ),
    h("h4", { className: "legal-doc-h" }, "The only data that exists — your own saved configuration:"),
    h("ul", { className: "legal-doc-ul" },
      bullet("When you press Save, the settings you chose (sources, filters, templates and anything you typed) are stored under the UUID + password you created, so you can restore them on any device."),
      bullet([
        "It is used for ",
        h("strong", { key: "b" }, "nothing except serving your own addon back to you"),
        " — never sold, never shared, never analyzed, never used for advertising.",
      ]),
      bullet([
        h("strong", { key: "b" }, "You hold the only key"),
        ": it is readable and restorable only with your UUID + password.",
      ]),
      bullet([
        "You can erase everything permanently at any time — ",
        h("strong", { key: "b" }, "Danger Zone → Delete account"),
        " removes your account, saved configuration and every version from the server instantly.",
      ]),
    ),
    h("h4", { className: "legal-doc-h" }, "Your browser (your device, not ours):"),
    h("ul", { className: "legal-doc-ul" },
      bullet("A harmless device setting (for example a motion-sensor permission decision) may live in your own browser's storage on your own device."),
      bullet([
        h("strong", { key: "b" }, "No configuration is ever kept in the browser"),
        " — after a reload the editor always boots clean until you sign in.",
      ]),
    ),
    h("h4", { className: "legal-doc-h" }, "Third-party content (never us):"),
    h("ul", { className: "legal-doc-ul" },
      bullet([
        LEGAL_ADDON_NAME + " hosts ",
        h("strong", { key: "b" }, "zero media"),
        ". When you stream, content flows directly from public third-party websites to your device — under their operators' policies, not ours.",
      ]),
      bullet("Those services are not ours to control; the Disclaimer notice in the footer has the full detail."),
    ),
    h("p", { className: "legal-doc-p" },
      h("strong", null, "In one sentence: "),
      "the only thing on our servers is the configuration you typed yourself, locked behind your own password — everything else about you simply does not exist on our side."),
  );
}

// ═══════════════ Task 576: Lantern sidebar navigation ═══════════════
// Owner order: "upgrade our slide tab with this same to same proper
// functioning and working … Make it same light glow and everything and the
// animation as well same to same" (reference: the codeboss.app lantern demo).
//
// The reference site ships its demo build with the banner "Code Boss store
// demo build. Not licensed for use; the licensed source comes with a
// purchase." — so NOTHING was copied from it. What follows is an original
// implementation of the same interaction, written from observing the live
// demo: a hanging lantern rides a metal rail beside the nav items on spring
// physics (travel → landing dip → settling → hooked), swings on a pendulum
// while moving, casts a warm radial light pool, flickers, dims the items it
// is far from, hooks onto the active item (glowing dot + label/icon glow),
// supports pointer drag with flick release, arrow-key focus movement, and
// reduced motion (prefers-reduced-motion or the Themes "None" page
// animation) via an honest cross-fade.
//
// React contract: React owns the nav DOM — the buttons, aria-current, and
// the per-item .nl-dot — plus the empty .nl-layer container. This module
// only fills that container (rail, wall hooks, pool, lamp) and reads
// geometry. Selection flows ONE way: pointer/keyboard → onSelect(i) →
// setActiveTab → re-render → effect → select(i) (idempotent). The module
// never writes attributes/classes React manages; its only writes are the
// --nl-lit/--nl-lit-dot custom properties on the buttons (not in the vdom's
// style prop, so reconciliation never touches them) and nodes inside the
// React-owned layer container.

function nlEl(markup) {
  const t = document.createElement("template");
  t.innerHTML = markup.trim();
  return t.content.firstElementChild;
}

const NL_EASE = "cubic-bezier(.23,1,.32,1)";
const nlClamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Dragging past the first/last item resists like a stretched cord instead of
// hard-stopping: overshoot is compressed by a soft saturation curve.
const nlSoftStop = (over, span) => (over * span * .55) / (span + .55 * Math.abs(over));

// The lamp — the hanging-lantern drawing, coordinates measured OFF the
// reference demo build (Task 578: owner "do copy exactly for all logo sizes,
// lamb sizes, lamb flames/glass and the everything"). 28×44 viewBox: metal
// cap and base bands, glowing glass, flickering flame with a bright core,
// and an ambient halo. The pivot (the ring the lantern hangs from) is
// viewBox (14, 5) and the glass box (7,18.7)-(21,35.7) — its center is
// (14, 27.2), i.e. 22.2 units below the pivot; that 22.2 is the demo's
// hang distance and everything downstream is derived from it. Colors ride
// the --nl-* custom properties so the light/dark theme switch just works.
function nlLampSvg() {
  return nlEl(`
<svg class="nl-lamp" viewBox="0 0 28 44" aria-hidden="true">
  <defs>
    <linearGradient id="nl-metal" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" style="stop-color:var(--nl-metal-lo)"/>
      <stop offset=".28" style="stop-color:var(--nl-metal-hi)"/>
      <stop offset=".5" style="stop-color:var(--nl-metal)"/>
      <stop offset=".84" style="stop-color:var(--nl-metal-lo)"/>
      <stop offset="1" style="stop-color:var(--nl-metal)"/>
    </linearGradient>
    <linearGradient id="nl-warm-dn" x1="0" x2="0" y1="0" y2="1">
      <stop offset=".45" style="stop-color:var(--nl-flame)" stop-opacity="0"/>
      <stop offset="1" style="stop-color:var(--nl-flame)" stop-opacity=".5"/>
    </linearGradient>
    <linearGradient id="nl-warm-up" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" style="stop-color:var(--nl-flame)" stop-opacity=".55"/>
      <stop offset=".42" style="stop-color:var(--nl-flame)" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="nl-glass" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#fff" stop-opacity=".34"/>
      <stop offset=".18" stop-color="#fff" stop-opacity=".06"/>
      <stop offset=".7" stop-color="#fff" stop-opacity="0"/>
      <stop offset=".93" stop-color="#fff" stop-opacity=".2"/>
      <stop offset="1" stop-color="#fff" stop-opacity=".05"/>
    </linearGradient>
    <linearGradient id="nl-shade" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stop-color="#000" stop-opacity=".5"/>
      <stop offset=".26" stop-color="#000" stop-opacity="0"/>
      <stop offset=".82" stop-color="#000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity=".34"/>
    </linearGradient>
    <radialGradient id="nl-glow" cx=".5" cy=".5" r=".72">
      <stop offset="0" style="stop-color:var(--nl-flame-core)" stop-opacity=".95"/>
      <stop offset=".3" style="stop-color:var(--nl-flame)" stop-opacity=".72"/>
      <stop offset=".75" style="stop-color:var(--nl-flame-edge)" stop-opacity=".34"/>
      <stop offset="1" style="stop-color:var(--nl-flame-edge)" stop-opacity=".16"/>
    </radialGradient>
    <radialGradient id="nl-halo-g" cx=".5" cy=".5" r=".5">
      <stop offset="0" style="stop-color:var(--nl-flame)" stop-opacity=".6"/>
      <stop offset=".45" style="stop-color:var(--nl-flame)" stop-opacity=".2"/>
      <stop offset="1" style="stop-color:var(--nl-flame-edge)" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nl-bloom" cx=".5" cy=".5" r=".5">
      <stop offset="0" style="stop-color:var(--nl-flame-core)" stop-opacity=".9"/>
      <stop offset=".4" style="stop-color:var(--nl-flame)" stop-opacity=".45"/>
      <stop offset="1" style="stop-color:var(--nl-flame)" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nl-flame-g" cx=".5" cy=".78" r=".62">
      <stop offset="0" style="stop-color:var(--nl-flame-core)"/>
      <stop offset=".5" style="stop-color:var(--nl-flame)"/>
      <stop offset="1" style="stop-color:var(--nl-flame-edge)" stop-opacity=".6"/>
    </radialGradient>
    <radialGradient id="nl-dome" cx=".34" cy=".2" r=".8">
      <stop offset="0" stop-color="#fff" stop-opacity=".5"/>
      <stop offset=".35" stop-color="#fff" stop-opacity=".08"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <filter id="nl-soft" x="-60%" y="-40%" width="220%" height="180%"><feGaussianBlur stdDeviation=".42"/></filter>
    <filter id="nl-core" x="-60%" y="-40%" width="220%" height="180%"><feGaussianBlur stdDeviation=".22"/></filter>
  </defs>
  <circle class="nl-halo" cx="14" cy="27" r="20" fill="url(#nl-halo-g)"/>
  <circle cx="14" cy="5" r="2.6" fill="none" stroke="url(#nl-metal)" stroke-width="1.4"/>
  <path d="M11.8 4.2a2.4 2.4 0 0 1 2-1.7" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width=".45" stroke-linecap="round"/>
  <path d="M8.6 12.6C8.6 8.2 11 6.4 14 6.4s5.4 1.8 5.4 6.2" fill="none" stroke="url(#nl-metal)" stroke-width="1.3" stroke-linecap="round"/>
  <rect x="11.4" y="8.6" width="5.2" height="3.4" rx=".9" fill="url(#nl-metal)"/>
  <path d="M12.6 10.3h2.8" style="stroke:var(--nl-metal-lo)" stroke-width=".6" stroke-linecap="round" stroke-dasharray=".6 .5"/>
  <path d="M6.4 16.4c0-3.1 3.4-5.4 7.6-5.4s7.6 2.3 7.6 5.4Z" fill="url(#nl-metal)"/>
  <path d="M6.4 16.4c0-3.1 3.4-5.4 7.6-5.4s7.6 2.3 7.6 5.4Z" fill="url(#nl-dome)"/>
  <path d="M7.4 15.6c1.6-.5 3.8-.7 6.6-.7s5 .2 6.6.7" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width=".5" stroke-linecap="round"/>
  <rect x="5.4" y="16" width="17.2" height="2.7" rx="1" fill="url(#nl-metal)"/>
  <rect class="nl-warm" x="5.4" y="16" width="17.2" height="2.7" rx="1" fill="url(#nl-warm-dn)"/>
  <rect x="7" y="18.7" width="14" height="17" rx="3" fill="url(#nl-glow)"/>
  <g class="nl-flame">
    <circle class="nl-bloom" cx="14" cy="27.4" r="7" fill="url(#nl-bloom)"/>
    <path class="nl-flame-outer" d="M14 20.2c2.5 2.8 3.6 5 3.6 7.1a3.6 3.6 0 0 1-7.2 0c0-2.1 1.1-4.3 3.6-7.1Z" fill="url(#nl-flame-g)" filter="url(#nl-soft)"/>
    <path class="nl-flame-inner" d="M14 24.4c1.1 1.5 1.6 2.5 1.6 3.4a1.6 1.6 0 0 1-3.2 0c0-.9.5-1.9 1.6-3.4Z" style="fill:var(--nl-flame-core)" filter="url(#nl-core)"/>
  </g>
  <path d="M14 30.4v1.8" stroke="#3a2210" stroke-width=".9" stroke-linecap="round"/>
  <rect x="11.6" y="32" width="4.8" height="1.5" rx=".6" fill="url(#nl-metal)"/>
  <rect x="7" y="18.7" width="14" height="17" rx="3" fill="url(#nl-shade)"/>
  <rect x="7" y="18.7" width="14" height="17" rx="3" fill="url(#nl-glass)"/>
  <rect x="7.9" y="19.6" width="3.2" height="15.2" rx="1.6" fill="#fff" fill-opacity=".07"/>
  <path d="M9.4 18.7v17M18.6 18.7v17" style="stroke:var(--nl-metal-lo)" stroke-opacity=".8" stroke-width="1"/>
  <path class="nl-warm" d="M9.95 19.4v15.6M18.05 19.4v15.6" style="stroke:var(--nl-flame)" stroke-opacity=".7" stroke-width=".32"/>
  <path d="M10.4 21.2v10.8" stroke="#fff" stroke-opacity=".55" stroke-width=".8" stroke-linecap="round"/>
  <path d="M20.2 21.6v8" stroke="#fff" stroke-opacity=".22" stroke-width=".45" stroke-linecap="round"/>
  <rect x="5.4" y="35.4" width="17.2" height="3.6" rx="1.2" fill="url(#nl-metal)"/>
  <rect class="nl-warm" x="5.4" y="35.4" width="17.2" height="3.6" rx="1.2" fill="url(#nl-warm-up)"/>
  <path d="M6.6 38.6h14.8" stroke="#000" stroke-opacity=".3" stroke-width=".5" stroke-linecap="round"/>
  <rect x="8" y="38.8" width="12" height="3.2" rx="1.3" fill="url(#nl-metal)"/>
  <rect x="8" y="38.8" width="12" height="3.2" rx="1.3" fill="#000" fill-opacity=".3"/>
  <ellipse cx="14" cy="42.4" rx="4.6" ry="1.1" style="fill:var(--nl-metal-lo)"/>
</svg>`);
}

// The per-item wall hook (20×60 viewBox, geometry measured off the reference
// demo — Task 578): a metal bracket mounted on the rail, its arm rising and
// curling over so the tip ball (viewBox 17.2, 7.5) sits INSIDE the lamp's
// hanging ring — the lantern hangs ON its hook, same side as the arm, the
// demo relationship. Opacity floor raised to .42 (owner: "make that hooks
// little more visible"); brightens with the light falloff like the rail.
function nlHookSvg() {
  return nlEl(`
<svg viewBox="0 0 20 60" aria-hidden="true">
  <path d="M2.2 54.4H6.4C9.4 54.4 11 52.6 11 49.4V4.4a3.1 3.1 0 0 1 6.2 0v2.6" fill="none" stroke="url(#nl-metal)" stroke-width="1.05" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M2.4 49.6Q7.8 50 9.6 47" fill="none" style="stroke:var(--nl-metal)" stroke-width=".8" stroke-linecap="round"/>
  <circle cx="17.2" cy="7.5" r=".75" fill="url(#nl-metal)"/>
  <rect x="-.2" y="47.4" width="2.8" height="11" rx="1.3" fill="url(#nl-metal)"/>
  <circle cx="1.2" cy="49.6" r=".55" style="fill:var(--nl-metal-lo)"/>
  <circle cx="1.2" cy="56.2" r=".55" style="fill:var(--nl-metal-lo)"/>
  <path d="M.5 48.6v8.6" stroke="#fff" stroke-opacity=".35" stroke-width=".4" stroke-linecap="round"/>
</svg>`);
}

function createNavLantern(nav, layer, opts = {}) {
  const items = Array.from(nav.querySelectorAll(".nav-item"));
  if (!items.length) return null;
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  // ONLY the OS-level reduced-motion signal gates the springs — NOT the app's
  // Themes "Page animation" (look.anim "none" is the stock fresh-login
  // default and merely disables the content-entry animations; tying the
  // lantern to it would freeze the physics for most users — caught in the
  // Task-454 browser verification and decoupled).
  const reduced = () => media.matches;

  nav.classList.add("nl-on");

  // ── build the layer: rail, wall hooks, light pool, lamp (that paint order
  //    matters: rail/hooks/pool behind, lamp on top) ──
  const rail = nlEl('<div class="nl-rail" aria-hidden="true"></div>');
  const pool = nlEl('<div class="nl-pool" aria-hidden="true"><div class="nl-pool-light"></div></div>');
  const lamp = nlLampSvg();
  const hooks = items.map(() => {
    const s = nlHookSvg();
    s.classList.add("nl-hook");
    return s;
  });
  layer.append(rail, pool, ...hooks, lamp);
  const halo = lamp.querySelector(".nl-halo");
  const poolLight = pool.firstElementChild;

  // ── measured geometry (never assumed) ──
  let T = 1;            // lamp element px per viewBox unit
  let originX = 14;     // pivot (ring) point in element px — viewBox (14, 5)
  let originY = 5;
  let flameD = 22.2;    // pivot → glass(light)-center distance, element px
  let hookScale = .45;  // hook svg px per viewBox unit
  let hookX = 31;       // rail column x, nav-relative (CSS --nl-hook-x)
  let gateX = 0;        // presses LEFT of this never select (hook+wire+lamp strip)
  let railX = 0;        // pivot column x (ring center), nav-relative
  let pivots = [];      // per item: {x, y} of the hook point, nav-relative
  let iconYs = [];      // per item: icon center y, nav-relative
  let rowH = 62;
  let reach = 2.6;      // falloff span in rows
  let farV = .26;       // farthest dim floor
  let scrollable = false;
  let scrollY = 0;      // cached nav.scrollTop — the layer scrolls with the
                        // content, so every layer-space paint adds it back
                        // (never read inside the rAF loop)

  function measure() {
    const nb = nav.getBoundingClientRect();
    const cs = getComputedStyle(layer);
    // Task 581: the scroll offset is clamped BEFORE anything else reads it —
    // an iOS elastic-overscroll or mid-relayout scrollTop once fed a garbage
    // offset into every rail/hook/lamp paint (the owner's fly-away lantern).
    scrollable = nav.scrollHeight > nav.clientHeight + 1 && getComputedStyle(nav).overflowY !== "hidden";
    scrollY = scrollable ? nlClamp(nav.scrollTop, 0, nav.scrollHeight - nav.clientHeight) : 0;
    if (scrollable) nav.style.touchAction = "pan-x pan-y";
    else nav.style.removeProperty("touch-action");
    T = (parseFloat(getComputedStyle(lamp).width) || 28) / 28;
    hookScale = T * .45;
    originX = 14 * T; originY = 5 * T;
    // Task 578: demo-exact hang. The lamp svg's glass box is (7,18.7)-(21,35.7),
    // center (14, 27.2); the pivot/ring is (14, 5) → glass center sits exactly
    // 22.2*T below the pivot. pivot.y = iconY - 22.2*T therefore lands the
    // GLASS dead-center on the selected item's icon (the standing "lamp light
    // in the middle of the selected section" law) for any row height.
    flameD = 22.2 * T;
    lamp.style.transformOrigin = originX + "px " + originY + "px";
    const hx = parseFloat(cs.getPropertyValue("--nl-hook-x"));
    if (!Number.isNaN(hx)) hookX = hx;
    iconYs = items.map((it) => {
      const ic = it.querySelector(":scope > svg") || it;
      const r = ic.getBoundingClientRect();
      return r.top - nb.top + r.height / 2;
    });
    // Task 578: demo-exact hook relationship. The hook mounts on the rail at
    // hookX (left edge = hookX - 1.2*hookScale, matching the demo's
    // left: calc(var(--lantern-hook-x) - var(--lantern-inset) - 1.2px*hook))
    // and its tip ball (viewBox 17.2, 7.5) then sits at hookX + 16*hookScale —
    // while the ring (lamp pivot) hangs at hookX + 12.9*hookScale, i.e. the
    // tip is 3.1*hookScale right of ring center with ring radius
    // 2.6*T = 5.78*hookScale → the tip is INSIDE the ring: the lantern hangs
    // ON the hook, same side as the arm (the owner's "the lamb is on other
    // side of hook — fix it to show in same side" fix). Vertically the tip
    // sits 2.43*hookScale below ring center, still inside the ring.
    // The rail itself moves LEFT of the lantern (demo): rail left edge at
    // hookX - .5 (the demo's ::before geometry) instead of the old
    // pivot + 4.42*hookScale that put the wire on the lantern's right.
    pivots = items.map((it, i) => ({ x: hookX + 12.9 * hookScale, y: iconYs[i] - flameD }));
    railX = pivots[0].x;
    rail.style.left = (hookX - 0.5) + "px";
    rail.style.top = (4 + scrollY) + "px";
    // Task 581 (owner: same-to-same wire, "shrink wire is little more", the
    // IMG_5670 rail ran ~466px past the last icon): the demo rail is the
    // list's ::before — top 4 → bottom 10 OF THE CONTENT box. Ours is an abs
    // child of the flex-grown nav, so bottom:10 painted the rail through all
    // the empty column below the rows (measured: rail to 687 in a 697 nav
    // whose content ends at 536). Hug the content: the rail ends 2px below
    // the last row, right past the lamp tail — demo visual, any bar length.
    const contentBottom = items[items.length - 1].getBoundingClientRect().bottom - nb.top + scrollY;
    rail.style.bottom = Math.max(10, nb.height - contentBottom - 2) + "px";
    // gate: the wire + hook graphics column — pointer presses here must NOT
    // select a section (owner: "when user press hook and after hook make it
    // not to select ... only if user presses after the hook then only make it
    // open the section"). Task 639 fix (owner video 2026-11-28: the old
    // railX+14T+3 column also covered the lamp's whole glass column, which on
    // the mini bar (75px, icons at 46.5-64.5) dead-zoned every press left of
    // 39.8px — measured: a tap at the row center (37.5) never reached React's
    // onClick at all). The strip is the hook's own graphics (wire at hookX-.5,
    // arm to hookX+10*hookScale, tip ball at hookX+16*hookScale) +3px; the
    // lamp itself stays press-dead via lampHit in onDown/onClickCapture
    // (exact painted box, whichever row it hangs on).
    gateX = hookX + 16 * hookScale + 3;
    hooks.forEach((s, i) => {
      s.style.left = (hookX - 1.2 * hookScale) + "px";
      // row center == iconY (icons are vertically centered); tip y (viewBox
      // 7.5) must land at ring center + 2.43*hookScale → top = rowCenter -
      // 54.4*hookScale, the demo formula. +scrollY: layer children live in
      // scrolled-content space.
      s.style.top = (iconYs[i] - 54.4 * hookScale + scrollY) + "px";
    });
    rowH = items[0].getBoundingClientRect().height || 62;
    const r2 = parseFloat(cs.getPropertyValue("--nl-reach"));
    if (!Number.isNaN(r2)) reach = r2;
    const f2 = parseFloat(cs.getPropertyValue("--nl-far"));
    if (!Number.isNaN(f2) && f2 !== farV) { farV = f2; lit.fill(-1); }
  }

  // ── springs (semi-implicit Euler; dt clamped so tab-switch hitches never
  //    explode the integrator) ──
  const main = { x: 0, v: 0, t: 0 };  // vertical travel of the pivot
  const dip = { x: 0, v: 0, t: 0 };   // landing dip / drag lift
  const sq = { x: 1, v: 0, t: 1 };    // squash while held
  const pen = { a: 0, w: 0 };         // pendulum angle + angular velocity
  const flame = { x: 0, y: 0 };       // smoothed light-pool anchor
  let mode = "hooked";
  let raf = 0, last = 0;
  let active = Math.max(0, items.findIndex((it) => it.hasAttribute("aria-current")));
  let drag = null, dragT0 = 0, dragOff = 0, pointerY = 0, navTop = 0;
  let previewIdx = -1, pending = -1, liftTimer = 0, lastDir = 1, clickLock = 0;
  const lit = items.map(() => -1);    // last painted falloff quantile per item

  const springTo = (s, k, d, dt) => { s.v += (-k * (s.x - s.t) - d * s.v) * dt; s.x += s.v * dt; };
  const settled = (s, tol, vtol) => Math.abs(s.x - s.t) < tol && Math.abs(s.v) < vtol;
  const nearest = (y) => {
    let best = 0;
    for (let i = 1; i < iconYs.length; i++) if (Math.abs(iconYs[i] - y) < Math.abs(iconYs[best] - y)) best = i;
    return best;
  };

  function paint() {
    // +scrollY: the layer is an absolutely-positioned child of the scrollable
    // nav, so it scrolls WITH the content — visible-space coordinates need the
    // offset added back (cached; never a layout read inside the loop).
    // Task 581 HARD BOUNDS (owner video 2026-11-16: the lamp flew off-bar and
    // iOS re-rasterized the filtered layer GIANT+blurry). Every legal state —
    // hooked pivots, travel springs, drag soft-stop (±~rowH), dip −6..0 —
    // paints inside [first pivot − 1.5 rows, last pivot + 1.5 rows]; the
    // clamps can only fire on garbage (stale rects, viewport shifts), never
    // on the animation. sq 1..1.04 and pen ±8.5 are the legal ranges.
    const lastI = iconYs.length - 1;
    const pyLo = iconYs[0] - flameD - rowH * 1.5;
    const pyHi = iconYs[lastI] - flameD + rowH * 1.5;
    const py = nlClamp(main.x + dip.x, pyLo, pyHi);
    const px = nlClamp(railX, -6, hookX + 18 * T);
    const sc = nlClamp(sq.x, .85, 1.15);
    const rot = nlClamp(pen.a, -14, 14);
    lamp.style.transform = "translate3d(" + (px - originX) + "px," + (py - originY + scrollY) + "px,0) rotate(" + rot + "deg) scale(" + sc + ")";
    pool.style.transform = "translate3d(" + nlClamp(flame.x, -200, hookX + 290) + "px," + (nlClamp(flame.y, pyLo, pyHi + flameD) + scrollY) + "px,0)";
  }

  // Light falloff: 1 at the flame, easing to --nl-far at reach rows away.
  // Writes are quantized to 1/40 so idle frames do zero style work.
  // Task 582 bug (owner: hooks "not very visible" kept coming back): the
  // per-row --nl-lit-dot was set on the .nav-item while the .nl-hook lives in
  // the .nl-layer — a SIBLING, so the var never inherited and every hook sat
  // at the CSS fallback (.24 pre-578, .42 after) forever. The floor bump alone
  // could never brighten them. The var is now set on the hook itself.
  function dimAll(y) {
    const span = rowH * reach;
    for (let i = 0; i < items.length; i++) {
      const c = Math.round(nlClamp(1 - Math.pow(Math.abs(iconYs[i] - y) / span, 1.5), 0, 1) * 40) / 40;
      if (c === lit[i]) continue;
      // Task 639: settling/hooked boundary hysteresis — the decaying pendulum
      // micro-motion (±0.3px glass sway) can park the glass exactly ON a 1/40
      // falloff bucket edge and flip adjacent brightness steps for ~1.5s after
      // every landing (the owner's "flickering glitching" video 2026-11-28).
      // One step is 2.5% brightness — invisible; skipping a 1-step write while
      // parked freezes the boundary chatter without touching travel/drag
      // painting (settling/hooked modes only).
      if ((mode === "settling" || mode === "hooked") && Math.abs(c - lit[i]) <= 0.0251) continue;
      lit[i] = c;
      const it = items[i];
      it.style.setProperty("--nl-lit", String(farV + (1 - farV) * c));
      // Task 578: hook visibility floor raised .24 → .42 (owner: "make that
      // hooks little more visible"); near the flame a hook still reaches 1.
      // Task 582: owner asked again ("make the hook little more visible") —
      // floor .42 → .60, falloff .60+.40*c so a hook beside the flame still
      // saturates at 1.0, AND the var lands on the hook element that reads it.
      // Geometry untouched (same SVG, same column).
      hooks[i].style.setProperty("--nl-lit-dot", String(.6 + .4 * c));
    }
  }

  function snapTo(i) {
    const p = pivots[i];
    railX = p.x;
    rail.style.left = (hookX - 0.5) + "px";
    main.x = main.t = p.y; main.v = 0;
    dip.x = dip.t = 0; dip.v = 0;
    sq.x = sq.t = 1; sq.v = 0;
    pen.a = 0; pen.w = 0;
    flame.x = p.x; flame.y = p.y + flameD;
    paint();
    dimAll(flame.y);
  }

  function cancelPulses() {
    halo.getAnimations().forEach((a) => a.cancel());
    poolLight.getAnimations().forEach((a) => a.cancel());
  }

  function settlePulse() {
    if (reduced()) return;
    halo.animate([{ transform: "scale(1)" }, { transform: "scale(1.25)", offset: .3 }, { transform: "scale(1)" }], { duration: 360, easing: NL_EASE });
    poolLight.animate([{ transform: "scale(1)" }, { transform: "scale(1.22)", offset: .38 }, { transform: "scale(1)" }], { duration: 760, easing: NL_EASE });
  }

  function hookOn() {
    nav.dataset.nlHooked = "1";
    snapTo(active);
  }

  function step(now) {
    const dt = Math.min(.032, (now - last) / 1000 || .016);
    last = now;
    const red = reduced();
    if (mode === "drag") {
      const ramp = drag.ease ? nlClamp((now - dragT0) / 120, 0, 1) : 0;
      const prev = main.x;
      let target = pointerY - flameD + dragOff * Math.pow(1 - ramp, 3);
      // Bounds live in PIVOT space (target) so the GLASS — target + dip.x
      // + flameD — rubber-bands at the first/last icon's light position.
      const firstY = iconYs[0] - flameD, lastY = iconYs[iconYs.length - 1] - flameD;
      if (target < firstY) target = firstY - nlSoftStop(firstY - target, rowH * 2);
      else if (target > lastY) target = lastY + nlSoftStop(target - lastY, rowH * 2);
      main.x = main.t = target;
      main.v += ((main.x - prev) / dt - main.v) * .35;
      const near = nearest(main.x + dip.x + flameD); // the glass position
      if (near !== previewIdx) { previewIdx = near; if (opts.onPreview) opts.onPreview(near); }
    } else {
      springTo(main, 90, 18, dt);
    }
    springTo(dip, 600, dip.t < 0 ? 34 : 15, dt);
    springTo(sq, 700, 53, dt);
    // Task 581 belts: bounded velocities (a garbage sample can never wind a
    // spring up) and an isFinite reset (one NaN frame can never poison the
    // loop — it snaps home instead of painting garbage forever).
    main.v = nlClamp(main.v, -3000, 3000);
    dip.v = nlClamp(dip.v, -3000, 3000);
    sq.v = nlClamp(sq.v, -3000, 3000);
    if (!Number.isFinite(main.x + dip.x + sq.x + pen.a + flame.x + flame.y)) {
      mode = "hooked";
      hookOn();
      nav.classList.remove("nl-moving"); // Task 584: loop stopped → un-promote
      raf = 0;
      return;
    }
    if (red) {
      pen.a = 0; pen.w = 0; dip.x = dip.t = 0; sq.x = sq.t = 1;
    } else {
      const tau = nlClamp(main.v * (mode === "drag" ? .04 : .02), -8.5, 8.5);
      pen.w += (110 * (tau - pen.a) - 8.5 * pen.w) * dt;
      pen.a += pen.w * dt;
    }
    const rad = pen.a * Math.PI / 180;
    const fx = railX + Math.sin(rad) * flameD;
    const fy = main.x + dip.x + Math.cos(rad) * flameD;
    // Task 582 (owner video 2026-11-16 18:05: "still glitches"): during a
    // fast touch drag the light pool smoothed with the demo's τ=60ms trailed
    // the lamp (measured up to ~0.3 rows in the owner recording at ~300px/s
    // strokes, worse at flick speed) — the glow visibly swam behind the
    // lantern and rushed to catch up after release. The demo never faces
    // phone-flick speeds, so in DRAG mode only, the pool tightens to τ=10ms
    // (≈3px lag at 300px/s, ≤10px at a 1000px/s flick — imperceptible) and
    // stays glued to the glass; every other mode keeps the demo's τ=60ms
    // trailing (travel/landing/settle look unchanged).
    const s = 1 - Math.exp(-dt / (mode === "drag" ? .01 : .06));
    flame.x += (fx - flame.x) * s;
    flame.y += (fy - flame.y) * s;
    // Task 582 hard-follow cap: even the demo's τ=60ms lets a ~1000px/s travel
    // trail the lamp by 50px+ (the glow visibly swims and then rushes to catch
    // up — the owner's "still glitches"). The cap bounds the trail in EVERY
    // mode: the glow may lag a hair, never more than 9px, at any speed. Slow
    // motion never hits the cap (trail < 9px), so the demo feel is untouched;
    // settled positions are identical (cap only bites mid-motion).
    if (flame.x - fx > 9) flame.x = fx + 9; else if (fx - flame.x > 9) flame.x = fx - 9;
    if (flame.y - fy > 9) flame.y = fy + 9; else if (fy - flame.y > 9) flame.y = fy - 9;
    paint();
    dimAll(flame.y);
    if (mode === "travel" && settled(main, 3, 40)) { mode = "landing"; dip.t = 0; pen.w -= lastDir * 34; }
    // Task 585 (owner: "when the lantern finally fits then exact time to glow this
    // dot, it has latency when lantern fits after some time only it show glowing
    // dot ... glow immediatly not when lantern starts the animation or after long
    // time"): measured on the shipped 1.9.381 springs (task585_gate_timing_sim),
    // the FULL physics-rest gate below lights the dot ~830-880ms AFTER the
    // lantern visually fits — it keeps waiting on invisible pendulum micro-motion
    // (|pen.a| < .08deg, |pen.w| < .8deg/s decay at σ=4.25/s) long after the
    // glass has parked. The FIT moment is THIS line: the dip has landed (within
    // .6px), the lantern is on the item and stays — the settle light pulse below
    // is the demo's own fit signal. The lit state (data-nl-hooked, CSS: the
    // .nl-dot + label/svg glow) now fires HERE, in sync with settlePulse, so the
    // dot glows the instant the lantern fits. The gate below is UNCHANGED — it
    // still ends the loop + snaps (zero idle CPU); the lantern's springs,
    // thresholds and movement are byte-identical (owner: "dont touch the
    // lantern its working"). Only the CSS signal timing moved.
    else if (mode === "landing" && dip.x > -.6) { mode = "settling"; settlePulse(); nav.dataset.nlHooked = "1"; }
    else if (mode === "settling" && settled(main, .25, 4) && settled(dip, .25, 4) && settled(sq, .002, .05) && Math.abs(pen.a) < .08 && Math.abs(pen.w) < .8 && Math.abs(flame.y - fy) < .3) {
      mode = "hooked";
      hookOn();
      nav.classList.remove("nl-moving"); // Task 584: fully at rest — un-promote
      raf = 0;              // fully at rest — the loop stops (zero idle CPU)
      return;
    }
    raf = requestAnimationFrame(step);
  }

  function kick() {
    if (raf) return;
    // Task 584 (owner: "smoother movement … 120fps without triggering glitching"):
    // while the loop runs, the per-frame opacity writes (--nl-lit/--nl-lit-dot)
    // ride compositor layers instead of repainting the rows; the class is
    // dropped the instant the loop stops (both step() rest sites, fadeSwap,
    // destroy) so idle keeps zero extra layers. React never reconciles this
    // class (it diffs className against its own static "sidebar-nav"), same
    // mechanism that keeps nl-on/nl-drag alive since Task 576.
    nav.classList.add("nl-moving");
    last = performance.now();
    raf = requestAnimationFrame(step);
  }

  function travelTo(i) {
    main.t = pivots[i].y;
    dip.t = -6;
    sq.t = 1;
    lastDir = Math.sign(pivots[i].y - main.x) || 1;
    mode = "travel";
    kick();
  }

  // Reduced motion / instant: cross-fade the lamp out, reposition, fade back.
  function fadeSwap(i) {
    clearTimeout(liftTimer);
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    nav.classList.remove("nl-moving"); // Task 584: WAAPI-only path, loop is gone
    cancelPulses();
    mode = "hooked";
    const a1 = lamp.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: "forwards" });
    const a2 = pool.animate([{ opacity: 1 }, { opacity: .2 }], { duration: 100, fill: "forwards" });
    a1.onfinish = () => {
      cancelPulses();
      snapTo(i);
      lamp.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
      pool.animate([{ opacity: .2 }, { opacity: 1 }], { duration: 180 });
      a1.cancel(); a2.cancel();
    };
  }

  function select(i, instant) {
    i = nlClamp(i, 0, items.length - 1);
    const changed = i !== active;
    active = i;
    if (!changed && mode === "hooked") return;
    // Task 581: re-aim against the CURRENT rows before any travel target or
    // snap — the bar may have just resized (expand/shrink/drawer/viewport);
    // travelTo/fadeSwap/snapTo all read pivots below.
    measure();
    if (reduced() || instant) { fadeSwap(i); return; }
    if (mode === "hooked") {
      pending = i;
      mode = "lifting";
      delete nav.dataset.nlHooked;
      dip.t = -6;
      clearTimeout(liftTimer);
      liftTimer = setTimeout(() => { if (mode === "lifting") travelTo(pending); }, 70);
      kick();
    } else if (mode === "lifting") {
      pending = i;
    } else {
      // Task 585: mid-flight re-pick (a tap during settling, or the drag pick
      // route when mode is still "drag") — the previous touchdown's lit state
      // must die with the new travel, or the next item's dot would glow while
      // the lantern is still flying toward it (the owner's "not when lantern
      // starts the animation"). drag re-picks are covered by beginDrag too;
      // this delete makes the settling re-pick corner airtight.
      delete nav.dataset.nlHooked;
      travelTo(i);
    }
  }

  // ── pointer drag (with flick release) ──
  function pressSparkle(it) {
    const i = items.indexOf(it);
    if (i < 0 || reduced()) return;
    hooks[i].animate([{ filter: "brightness(1)" }, { filter: "brightness(2.4)", offset: .3 }, { filter: "brightness(1)" }], { duration: 240 });
  }

  function lampHit(e, nb) {
    const y = e.clientY - nb.top;
    const top = main.x + dip.x - originY;
    return y > top - 6 && y < top + 44 * T + 6 && Math.abs(e.clientX - nb.left - railX) < 18 * T;
  }

  function onDown(e) {
    if (drag || e.button > 0) return;
    const it = e.target.closest(".nav-item");
    if (it) pressSparkle(it);
    const nb = nav.getBoundingClientRect();
    navTop = nb.top;
    const onLamp = lampHit(e, nb);
    // Task 578 hook gate: presses on the wire/hook/hanging-lantern strip are
    // dead for dragging AND selecting — only a press AFTER the hook (right of
    // the gate, i.e. on the row content) starts the item drag/select path.
    // The lamp itself stays grabbable (onLamp).
    if (!onLamp && e.clientX - nb.left < gateX) return;
    if (scrollable && e.clientX - nb.left > railX + 16 * T && !onLamp) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), touch: e.pointerType !== "mouse", on: false, from: active, samples: [], ease: true, lamp: onLamp };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  function beginDrag(e) {
    drag.on = true;
    try { nav.setPointerCapture(drag.id); } catch (err) { /* capture is best-effort */ }
    // Task 581 (owner video: the glass parked one row OFF the picked section —
    // Formatter lit while Playback was selected): ResizeObserver can lag the
    // expand/shrink flip, so pivots captured at onDown may be a row stale by
    // drag time. Re-measure NOW, before dragOff/preview read any of it.
    measure();
    clearTimeout(liftTimer);
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    cancelPulses();
    const nb = nav.getBoundingClientRect();
    pointerY = e.clientY - nb.top;
    dragOff = main.x - (pointerY - flameD);
    dragT0 = performance.now();
    drag.ease = !lampHit(e, nb);
    previewIdx = active;
    mode = "drag";
    delete nav.dataset.nlHooked;
    nav.classList.add("nl-drag");
    if (!reduced()) { dip.t = -6; sq.t = 1.04; }
    kick();
  }

  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.on) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { detach(); return; } // horizontal intent → not ours
      if (Math.abs(dy) < (drag.touch ? 4 : 6) || Math.abs(dy) < Math.abs(dx)) return;
      beginDrag(e);
    }
    const now = performance.now();
    pointerY = e.clientY - navTop;
    drag.samples.push([now, pointerY]);
    while (drag.samples.length > 2 && now - drag.samples[0][0] > 100) drag.samples.shift();
    if (e.cancelable) e.preventDefault();
  }

  function detach() {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    const d = drag;
    drag = null;
    return d;
  }

  function onUp(e) {
    if (drag && e.pointerId === drag.id) { const d = detach(); if (d.on) finish(d, false); }
  }
  function onCancel(e) {
    if (drag && e.pointerId === drag.id) { const d = detach(); if (d.on) finish(d, true); }
  }

  function finish(d, cancel) {
    try { nav.releasePointerCapture(d.id); } catch (err) { /* already released */ }
    nav.classList.remove("nl-drag");
    const now = performance.now();
    clickLock = now + 400; // a real click right after a drag is the drag's ghost — swallow it
    const s = d.samples.filter(([t]) => now - t <= 80);
    let vel = 0;
    if (!cancel && s.length > 1) {
      const f = s[0], l = s[s.length - 1];
      if (l[0] > f[0]) vel = (l[1] - f[1]) / (l[0] - f[0]);
    }
    const dy = (s.length ? s[s.length - 1][1] : pointerY) - (d.y0 - navTop);
    const el = now - d.t0;
    const flick = !d.lamp && Math.abs(dy) > 24 && el < 320 && (Math.abs(vel) > .5 || Math.abs(dy) / el > .5);
    const target = flick ? d.from + Math.sign(dy) : nearest(main.x + dip.x + flameD + vel * 120);
    main.v = nlClamp(vel * 1000, -3000, 3000);
    sq.t = 1;
    select(target);
    // Route the drag pick into React (the ONLY path select() is called from
    // outside the bridge effect — clicks/keys reach React natively). The
    // subsequent re-render calls select(idx) again: same index while
    // traveling = idempotent re-target, no double animation.
    // Task 579 (owner: "after user selects the section then only move to
    // small mini slider bar, not when user is sliding/dragging the lantern
    // or scrolling down"): the second argument marks this pick as a DRAG so
    // the app changes the section WITHOUT the full→mini shrink law — only a
    // real click on a section moves the bar to mini.
    if (opts.onSelect) opts.onSelect(nlClamp(target, 0, items.length - 1), true);
  }

  function onClickCapture(e) {
    if (performance.now() < clickLock && e.detail > 0) { e.preventDefault(); e.stopPropagation(); return; }
    // Task 578 hook gate: a REAL pointer click (detail > 0) on the wire/hook/
    // lantern strip must not open the section — swallow it before React's
    // onClick. Keyboard activation (detail === 0, clientX 0) passes through.
    if (e.detail > 0) {
      const nb = nav.getBoundingClientRect();
      // Task 639: the gate narrowed to the hook graphics column — presses ON
      // the lamp itself (any row it hangs on) stay swallow-dead via lampHit.
      if (e.clientX - nb.left < gateX || lampHit(e, nb)) { e.preventDefault(); e.stopPropagation(); }
    }
  }

  function onKey(e) {
    const it = e.target.closest(".nav-item");
    if (!it) return;
    const i = items.indexOf(it);
    if (i < 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[nlClamp(i + (e.key === "ArrowDown" ? 1 : -1), 0, items.length - 1)].focus();
    } else if (e.key === "Home") {
      e.preventDefault(); items[0].focus();
    } else if (e.key === "End") {
      e.preventDefault(); items[items.length - 1].focus();
    }
  }

  // Task 639: RO/scroll re-measures ride ONE rAF-coalesced queue — the drawer
  // slide (the 280ms grid transition) and an iOS momentum scroll both fire
  // these per frame, and each synchronous measure() forced 10+
  // getBoundingClientRect reads + style writes inside the same frame (layout
  // thrash = the phone's visible lantern jitter/flicker; headless hides it,
  // the owner's iPhone video 2026-11-28 shows it). scrollY itself still
  // updates synchronously so paint never offsets by a stale scroll delta; the
  // geometry re-measure + re-snap runs once per frame on fresh rects.
  let measureQueued = false;
  let destroyed = false;
  function queueMeasure() {
    if (measureQueued || destroyed) return;
    measureQueued = true;
    requestAnimationFrame(() => {
      measureQueued = false;
      if (destroyed) return;
      measure();
      if (mode === "hooked") snapTo(active);
      else if (mode !== "drag") { railX = pivots[active].x; main.t = pivots[active].y; }
    });
  }
  const ro = new ResizeObserver(() => { queueMeasure(); });
  ro.observe(nav);
  const onScroll = () => { scrollY = Math.max(0, Math.min(nav.scrollHeight - nav.clientHeight, nav.scrollTop)); queueMeasure(); };
  nav.addEventListener("scroll", onScroll, { passive: true });
  nav.addEventListener("pointerdown", onDown);
  // Task 579 (owner: "when user is pressing the lantern its not sliding or
  // moving or dragging like earlier fix it"): a touch that starts ON the
  // lamp must never be claimed by the nav's native scroll. A scrollable nav
  // (the full bar on phones overflows a little) answers the same vertical
  // gesture with touch-action pan-y and kills the drag with a pointercancel
  // mid-flight — the lamp freezes and the rows slide under it. Cancelling
  // the default for lamp-originated touches hands the whole gesture to the
  // drag; presses anywhere else (the rows) keep scrolling normally. The
  // lamp strip is click-dead by the Task-578 gate, so swallowing the
  // synthesized mouse events here costs nothing.
  const onTouchStart = (e) => {
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    if (lampHit(t, nav.getBoundingClientRect())) e.preventDefault();
  };
  nav.addEventListener("touchstart", onTouchStart, { passive: false });
  nav.addEventListener("click", onClickCapture, true);
  nav.addEventListener("keydown", onKey);

  measure();
  snapTo(active);
  nav.dataset.nlHooked = "1";

  return {
    select,
    get index() { return active; },
    destroy() {
      destroyed = true;
      if (drag) detach();
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(liftTimer);
      ro.disconnect();
      nav.removeEventListener("scroll", onScroll);
      nav.removeEventListener("pointerdown", onDown);
      nav.removeEventListener("touchstart", onTouchStart);
      nav.removeEventListener("click", onClickCapture, true);
      nav.removeEventListener("keydown", onKey);
      rail.remove(); pool.remove(); lamp.remove();
      hooks.forEach((s) => s.remove());
      items.forEach((it) => {
        it.style.removeProperty("--nl-lit");
        it.style.removeProperty("--nl-lit-dot");
      });
      delete nav.dataset.nlHooked;
      nav.classList.remove("nl-on", "nl-drag", "nl-moving");
      nav.style.removeProperty("touch-action");
    },
  };
}

// React bridge: mounts the lantern once per sidebar mount, keeps it synced
// with activeTab, and routes drag/keyboard picks back into React state.
// holdRef (Task 578): when the bar shrinks full→mini on a section change, the
// owner wants the bar to finish its shrink first and the lantern to play its
// full travel/landing/settle animation IN the mini bar — the app sets
// holdRef.current = 1 and this bridge delays select() by ~340ms (the grid
// transition is 280ms).
function NavLanternBridge({ navRef, layerRef, activeIndex, onSelectRef, holdRef }) {
  const apiRef = useRef(null);
  const holdTimer = useRef(0);
  useEffect(() => {
    const nav = navRef.current, layer = layerRef.current;
    if (!nav || !layer) return undefined;
    const api = createNavLantern(nav, layer, { onSelect: (i, viaDrag) => { if (onSelectRef.current) onSelectRef.current(i, viaDrag); } });
    apiRef.current = api;
    return () => { if (apiRef.current) { apiRef.current.destroy(); apiRef.current = null; } };
  }, []);
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return undefined;
    if (holdRef && holdRef.current) {
      holdRef.current = 0;
      // Task 585: the pick is in flight — aria-current already moved to the new
      // item, but data-nl-hooked still lingers from the old hook, so during the
      // whole 340ms hold the NEW item's dot + label/svg glow flashed BEFORE the
      // lantern even lifted (the owner's "not when lantern starts the
      // animation"). Drop the lit state now: the lantern stays visually parked
      // on the old item (nothing else keys off the flag), and the dot lights at
      // the real fit moment — touchdown, per the step() law.
      const heldNav = navRef.current;
      if (heldNav) delete heldNav.dataset.nlHooked;
      clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => { if (apiRef.current) apiRef.current.select(activeIndex); }, 340);
      return () => clearTimeout(holdTimer.current);
    }
    api.select(activeIndex);
    return undefined;
  }, [activeIndex]);
  return null;
}

function App() {
  // r30: the base light/dark theme boots to the dark default EVERY load —
  // memory-only, no localStorage write. A saved configuration's theme
  // choice returns only through its saved look JSON (config.look.uiTheme)
  // on login; unsaved theme changes die on reload like every other setting.
  const [theme, setTheme] = useState("dark");
  // r24 THEMES: the look state. r30 (user: "don't keep any caches for new
  // users and new configuration, don't cache or don't keep anything after
  // user reload or closes the browser and re open again until users saves
  // anything in the uuid account"): the localStorage MIRROR IS GONE — every
  // load boots the stock PhoeniX defaults, the DURABLE copy rides the saved
  // config (config.look JSON): login restores it (applyServerConfig), Save
  // persists it (buildConfig), and config-version activations/installs
  // carry their own snapshot's look. Unsaved theme changes now die on
  // reload exactly like every other unsaved setting.
  const [look, setLookState] = useState(() => parseLookConfig(null));
  const [lookMsg, setLookMsg] = useState(null); // { ok, text } — Themes-tab status line
  const [animNonce, setAnimNonce] = useState(0); // Motion "Replay" bumps this to re-run the page animation
  // Task 477 (owner: "Revert back for the only bulb on and off not to show
  // unsaved changes fixed to before of that fix. Without reverting anything
  // else, only for the recent bulb fixes. It broke the bulb on and off"):
  // Task 475's volatile quickTone override is REVERTED — the bulb writes the
  // REAL look/theme states again (the pre-475 law). The override mechanism
  // itself was the break: ANY Themes-pane edit cleared it, so the painted
  // canvas fell back to the REAL theme — moving the roundness slider (or even
  // opening the Themes tab) yanked a light canvas back to dark; and the
  // override look replaced the paint while the sliders still showed the real
  // values (light canvas at default roundness under a 38px slider). The
  // accepted trade: a bulb flip lands in config.look → the Overview Sync card
  // lights "! Unsaved changes" until Save (the pre-475 behavior the owner
  // chose back). The geometry law the owner added with the revert — "make all
  // themes and options follow the Themes-section settings for every tone" —
  // lives in quickThemeNext() below (the opposite-tone look now carries the
  // LIVE pane settings instead of defaults/old snapshots).
  // r29: the mirror exists for the DEVICE-FLIP listener below (it re-runs
  // applyLookToDom on prefers-color-scheme flips without being torn down).
  // (It also used to serve the tilt engine's live dial reads — that engine
  // was removed by Task 472; only the theme flip reads it now.)
  const lookDynRef = useRef(look);
  lookDynRef.current = look;
  // Task 366: the device-flip listener reads the base theme through a ref so
  // it can re-run the applier without being torn down/rebuilt on every toggle.
  const themeDynRef = useRef(theme);
  themeDynRef.current = theme;
  // Task 463: quickTheme memory — the LAST light/dark looks of this session
  // (the r24 reference behavior: "switches between the last dark/light").
  // Memory-only like every other unsaved setting (r30): dies on reload.
  const quickThemeMemRef = useRef(quickThemeMemEmpty());
  const setLook = useCallback((next, msg) => {
    setLookState((prev) => {
      const v = typeof next === "function" ? next(prev) : { ...prev, ...next };
      return parseLookConfig(JSON.stringify(v));
    });
    if (msg !== undefined) setLookMsg(msg);
  }, []);
  const [sourcesReady, setSourcesReady] = useState(false);
  // Task 388 (P3 hunt): terminal registry-fetch failure — an honest error card
  // with a Retry button replaces the old eternal "Loading sources…" spinner
  // (one failed fetch used to wedge the whole dashboard until a manual reload).
  const [sourcesError, setSourcesError] = useState(false);
  const [sourcesRetryTick, setSourcesRetryTick] = useState(0);

  // Task 196: the live configuration ALWAYS boots to the addon's DEFAULTS —
  // the browser is not a config store anymore (see the module-top purge).
  // A saved configuration re-enters the page ONLY through an explicit
  // UUID+password login, which applies the server copy via
  // applyServerConfig. This kills the reported cross-contamination class:
  // a browser that once configured Prism (or anything else) under some UUID
  // now opens every NEW configuration on clean defaults — new user, old
  // user, signed out, or fresh page — until that UUID's credentials are
  // actually entered. selectedSources boots null; the registry-load effect
  // below turns it into the fail-open all-on default once /sources.json
  // arrives (first-visit semantics preserved exactly).
  const [selectedSources, setSelectedSources] = useState(null);
  const [selectedQualities, setSelectedQualities] = useState(initialSelectedQualities);
  // Task 609: quality-metadata filter states (Filtering tab) — Source types /
  // Codecs / HDR formats ladders (all-selected default, the same "everything
  // passes" posture as initialSelectedQualities) + the bitrate range pair
  // ("" = unset, exactly like minSizeGb/maxSizeGb).
  const [selectedSourceTypes, setSelectedSourceTypes] = useState(initialSelectedSourceTypes);
  const [selectedCodecs, setSelectedCodecs] = useState(initialSelectedCodecs);
  const [selectedHdr, setSelectedHdr] = useState(initialSelectedHdr);
  const [minBitrateMbps, setMinBitrateMbps] = useState("");
  const [maxBitrateMbps, setMaxBitrateMbps] = useState("");
  // Task 610 (owner: "add this option keep streams with unknown bitrates
  // together with bitrate option" — pengu parity): the explicit Unknown tier
  // for the bitrate range. Default ON = the historical fail-open law (cards
  // with no bitrate channel always passed); OFF drops them even when the
  // range itself is unset. Emitted on/off explicitly like the res_*/stype_*
  // ladders; absent key (legacy) restores as ON.
  const [keepUnknownBitrate, setKeepUnknownBitrate] = useState(true);
  // Task 285 r14 (user order: "When users create new configuration ui page
  // keep subtitles toggle off by default"): the master switch starts OFF.
  // Saved configurations are unaffected — applyServerConfig restores each
  // row's own subtitles_disabled value on login/activation.
  const [subtitlesDisabled, setSubtitlesDisabled] = useState(true);
  // Task 266: official subtitle provider settings (Subtitles tab). The
  // master switch (subtitlesDisabled inverted) lives at the TOP of the
  // Subtitles tab ONLY (Task 268 removed the Sources-tab copy);
  // every setting below is only configurable while it is ON.
  const [subKeys, setSubKeys] = useState({ subsource: "", subdl: "", wyzie: "", jimaku: "", subsro: "" });
  // Task 318: the febbox ui cookie — the deployment-level credential that
  // powers the Aether / 2Peckle / cinecat-FEB source class. Rides the saved
  // config as febbox_ui_token exactly like the subtitle provider keys.
  const [febboxToken, setFebboxToken] = useState("");
  const [subTest, setSubTest] = useState(null); // { <providerId>: {valid, message, latencyMs} }
  const [subTesting, setSubTesting] = useState(false);
  // Task 268: per-provider key auto-test — the Valid/Invalid chip beside
  // each Get key updates as the user types (debounced) and on load.
  /* Task 537: a Set — the old single slot meant pasting into TWO key boxes inside one
     900ms window flipped the first provider's chip off "Testing…" while its request was
     still in flight (the verdict still landed; the indicator lied). Same shape as trTesting. */
  const [subTestingId, setSubTestingId] = useState(() => new Set());
  const [subPrimaryLangs, setSubPrimaryLangs] = useState(["en"]);
  const [subSecondaryLangs, setSubSecondaryLangs] = useState([]);
  const [subDual, setSubDual] = useState(false);
  // Task 285 r5: login-time subtitle rescue — when the SERVER row resolves
  // all-empty (keys=0/primary=0/secondary=0/dual=0, the img_5164/5165 state)
  // but this device held a configured subtitle draft, the dashboard offers a
  // one-click restore+save instead of silently overwriting the device draft
  // with the empty server copy.
  const [subRescue, setSubRescue] = useState(null);
  const subRescueSaveRef = useRef(false);
  // Task 423 wipe-guard: the divergence signature the user confirmed with
  // "Save anyway" — consuming it stops the SAME lossy save shape from
  // re-asking; any screen or saved-state change produces a new signature
  // and re-arms the guard. Also surfaces the armed confirm button.
  const subWipeConfirmRef = useRef(null);
  const [saveGateWipe, setSaveGateWipe] = useState(null);
  // Task 285 r5: client mirror of the server's account-level subtitle
  // inheritance — a pre-subtitle-era version snapshot (no sub_* fields, no
  // sub_era marker) keeps the CURRENT dashboard subtitle state so the editor
  // is WYSIWYG with what the addon will serve (the server bridge writes the
  // same inherited bytes into the version's store entry).
  function withInheritedSubsClient(cfg) {
    if (!cfg || typeof cfg !== "object") return cfg;
    if (cfg.sub_era === "account2") return cfg;
    const hasOwn = SUB_PROVIDERS_UI.some((p) => cfg[p.configKey] !== undefined)
      || cfg.sub_langs_primary !== undefined || cfg.sub_langs_secondary !== undefined
      || cfg.sub_dual !== undefined || cfg.sub_types !== undefined || cfg.sub_hi !== undefined
      || cfg.sub_platform !== undefined || cfg.subtitles_disabled !== undefined;
    if (hasOwn) return cfg;
    const live = {};
    for (const p of SUB_PROVIDERS_UI) {
      if (String(subKeys?.[p.id] || "").trim()) live[p.configKey] = subKeys[p.id];
    }
    if (Array.isArray(subPrimaryLangs) && subPrimaryLangs.length) live.sub_langs_primary = subPrimaryLangs.join(",");
    if (Array.isArray(subSecondaryLangs) && subSecondaryLangs.length) live.sub_langs_secondary = subSecondaryLangs.join(",");
    if (subDual) live.sub_dual = "on";
    // Task 318: the febbox credential joins the account-global inherit set.
    if (String(febboxToken || "").trim()) live.febbox_ui_token = String(febboxToken).trim();
    if (subtitlesDisabled) live.subtitles_disabled = "on";
    if (!Object.keys(live).length) return cfg;
    return { ...cfg, ...live };
  }
  const [subLangQueryP, setSubLangQueryP] = useState("");
  const [subLangQueryS, setSubLangQueryS] = useState("");
  // Task 267: subsource-reference preference trio + save-gate state.
  // subTypes mirrors the SubSource addon exactly (all four on by default);
  // subHi is include|exclude|only; subPlatform swaps the install deep-link
  // between the Stremio app (stremio://) and Stremio Web — same-to-same
  // with the reference addon's Platform control.
  const [subTypes, setSubTypes] = useState({ translated: true, retail: true, machine: true, forced: true });
  const [subHi, setSubHi] = useState("include");
  const [subPlatform, setSubPlatform] = useState("app");
  // ── Task 426: AI translation state (SubMaker port) ──
  // Task 428 (owner: "Remove these details completely … add a option for
  // tick box with multiple providers … merge this source language and target
  // language to our already primary and secondary languages"): the AI
  // settings are a clean stack — enable, provider selection (single, or
  // MULTI via the tick box), per-provider key boxes with live Tests. The
  // model override, the fallback-provider pair, the four-workflow selector,
  // the source/target language fields, Learn Mode and bypass cache are
  // REMOVED; the translation directions now DERIVE from the Primary /
  // Secondary language selections at the top of this tab (secondary = the
  // "Make {Language} (AI)" target, primary = the translate-from source while
  // a secondary exists).
  const [trEnabled, setTrEnabled] = useState(false);
  const [trProvider, setTrProvider] = useState("gemini");
  const [trKeys, setTrKeys] = useState({});
  const [trMulti, setTrMulti] = useState(false);
  const [trProviders, setTrProviders] = useState([]);
  const [trCustomUrl, setTrCustomUrl] = useState("");
  const [trCustomModel, setTrCustomModel] = useState("");
  // Task 429 (owner: "Add learn mode below of the secondary language, after
  // they enable ai translation then only show that settings to toggle on for
  // learn mode and show the language choose option"): Learn Mode state — the
  // toggle + its language chooser render in the Languages card directly
  // below the Secondary language block, and ONLY while AI translation is
  // enabled (trEnabled gates the row, trLearnEnabled gates the chooser).
  const [trLearnEnabled, setTrLearnEnabled] = useState(false);
  const [trLearnLangs, setTrLearnLangs] = useState([]);
  // Task 432: the explicit AI target-language picks (cap 3) — the Task-427
  // field back at the owner's order; shown only while AI translation is
  // enabled; overrides the primary/secondary derivation when non-empty.
  const [trTargets, setTrTargets] = useState([]);
  const [subLangQueryL, setSubLangQueryL] = useState("");
  // Task 432: the AI target picker's own filter query (the 't' panel).
  const [subLangQueryT, setSubLangQueryT] = useState("");
  const [trTest, setTrTest] = useState({});   // per-provider verdict map { [providerId]: {valid,message,latencyMs} }
  const [trTesting, setTrTesting] = useState(null); // Task 453: SET of provider ids currently testing { [id]: true } (null when idle) — the parallel Test button runs several at once
  // Task 466 (owner: "integrate the ai model selections for all the ai
  // providers"): per-provider model picks + their LIVE catalogs. trModels
  // rides the saved config as tr_model_<id> (server: addonConfig
  // subTranslation.models — the engine's effectiveProvider resolves the pick
  // ahead of the registry default). trModelLists holds what
  // /api/subtitles/tr-models loaded through the user's own key; the select
  // merges curated defaults + the live list.
  const [trModels, setTrModels] = useState({});
  const [trModelLists, setTrModelLists] = useState({});
  const [trModelLoading, setTrModelLoading] = useState({});
  // Task 466: the keyless-layer live check (The Subtitle Database + Stremio
  // Community Subtitles + the other built-in layers) — one probe per layer
  // through its REAL searcher, status chips beside each card.
  const [keylessCheck, setKeylessCheck] = useState(null);
  const [keylessChecking, setKeylessChecking] = useState(false);
  // Task 445 (owner): the ONE unified "Test API key" button — true while it
  // walks the whole selected chain provider by provider.
  const [trBatchTesting, setTrBatchTesting] = useState(false);
  // Save gating (user contract): Subtitles ON requires ≥1 provider key that
  // the live Test API key verdict marks VALID — otherwise Save is refused
  // for signed-in users and the create-password dialog never opens for new
  // ones until a valid key exists or Subtitles is toggled off.
  const [subTestSig, setSubTestSig] = useState("");
  const [subGateChecking, setSubGateChecking] = useState(false);
  // Task 268 per-key auto-test machinery: pending debounce timers, a
  // response sequence guard (an older reply never overwrites a newer
  // verdict) and the last-tested id:key signatures.
  const subAutoTimersRef = useRef({});
  const subAutoSeqRef = useRef({});
  const subTestedSigsRef = useRef({});
  // Task 285 r4: the subtitle state of the last config that came from (or
  // landed on) the SERVER — set at login restore (opts.libraries), after a
  // successful save, and after account creation. The Subtitle section reads
  // it every render to fire the unmissable "changed — press Save" banner
  // when the on-screen subtitle settings differ from what the addon's stored
  // copy actually carries (the exact keys-typed-but-never-saved class from
  // img_5164/5165: screen showed 4 valid keys, the account row had zero).
  const serverSubStateRef = useRef(null);
  // Task 285 r6 (user: "after saving also its showing this warning … remove
  // this warning, if not uptodate and not yet saved then only show. For all
  // main version and config versions"): the banner above used ONE baseline —
  // the MAIN account's saved subtitle state — even while a config VERSION was
  // the active edit target. Activating a version restored the version's
  // snapshot to the screen but kept comparing against the main row, so a
  // version whose subtitles differ from main showed "NOT saved yet"
  // forever — INCLUDING right after "Saved into <version>". This map holds
  // each version's last-known SAVED subtitle state (keyed by version id),
  // scoped at activation and refreshed by every path that publishes into a
  // version (Save Configuration follow, Save-this-change). The banner reads
  // the ACTIVE TARGET's baseline via activeSubBaseline(); main mode is
  // unchanged (serverSubStateRef).
  const versionSubBaselineRef = useRef({});
  const [saveGateMsg, setSaveGateMsg] = useState(null);
  const [subDdOpen, setSubDdOpen] = useState({ p: false, s: false, l: false, t: false });
  const [disableDirect, setDisableDirect] = useState(false);
  const [qualityLimits, setQualityLimits] = useState({});
  const [groupBy, setGroupBy] = useState("none");
  const [sortBy, setSortBy] = useState("quality");
  const [providerOrder, setProviderOrder] = useState([]);
  const [maxTimeout, setMaxTimeout] = useState(15);
  const [minSizeGb, setMinSizeGb] = useState("");
  const [maxSizeGb, setMaxSizeGb] = useState("");
  // Task 103: the Default preset shows its template text in the editor — the
  // pass-through pair that renders the native pre-UI format byte-exact.
  // Task 196: the formatter boots to the DEFAULT pair as well — no local
  // committed-pair mirror, no draft restore. Unsaved editor text is now
  // session-ephemeral by design (an unsaved edit belongs to no
  // configuration, and a fresh page must show defaults "even formatter").
  // Templates the user SAVED to the library stay listed there (explicit
  // data) but nothing auto-applies; the real formatter returns with its
  // UUID's server copy on login.
  const [formatterName, setFormatterName] = useState(DEFAULT_FORMATTER_TEMPLATES.name);
  const [formatterDescription, setFormatterDescription] = useState(DEFAULT_FORMATTER_TEMPLATES.description);
  const [formatterPreset, setFormatterPreset] = useState(() => detectFormatterPreset(DEFAULT_FORMATTER_TEMPLATES.name, DEFAULT_FORMATTER_TEMPLATES.description));
  const [formatterPreview, setFormatterPreview] = useState(null);
  const formatterPreviewTimerRef = useRef(null);
  // Monotonic sequence guards — whichever preview request the user triggered
  // LAST owns the card. Without this, slow/out-of-order responses (cold
  // Render boot, rapid preset clicking) could let an EARLIER request's
  // response overwrite the newer one, freezing the preview on a stale format.
  const formatterPreviewSeqRef = useRef(0);
  // Task 387 (P3 hunt): the honest-validation verdicts are fire-and-forget —
  // a STALE verdict (export A still in flight, then export B) must never
  // clobber the newer action's message (it would read as a false INVALID
  // claim about B — the exact class the Task-386 truth law outlawed). Every
  // verdict site captures ++seq and drops its commit when a newer one fired.
  const formatterVerdictSeqRef = useRef(0);
  // Task 230: identical-input guard — the preview effect re-fires whenever
  // the name/description states change, but preset chips, saved-template
  // applies and unrelated re-renders can schedule the SAME pair repeatedly.
  // Skip the network round trip when that exact input already rendered (the
  // card keeps its result — no loading flash, no server hit).
  const formatterPreviewKeyRef = useRef(null);
  const scenarioPreviewSeqRef = useRef(0);
  // Task 136: the Editor's Import button opens the DEVICE file picker (same
  // proven pattern as the Saved tab's Import file) — no paste box.
  const [formatterImportMsg, setFormatterImportMsg] = useState("");
  // Task 149: status-aware import feedback (success vs failure coloring).
  const [formatterImportOk, setFormatterImportOk] = useState(true);
  // Task 149: true while a debounced preview request is scheduled or in flight.
  const [formatterPreviewLoading, setFormatterPreviewLoading] = useState(false);
  // Task 149: the template pair the editor last had APPLIED (preset chip,
  // saved load, import, default reset, or save). Every apply path re-bases
  // it as the discipline record of "which pair the editor was handed".
  // Task 169b: the Modified pill NO LONGER READS it — it compares the editor
  // pair against the OWNED saved format's pair (reload-immune; see the
  // savedEditDirty comment). Retained for the apply-path model and any
  // future "discard changes" affordance.
  const [editorBaseline, setEditorBaseline] = useState(null);
  const formatterImportRef = useRef(null);
  // Task 100: saved-template library. Task 198: SERVER-SIDE ONLY — the
  // library boots EMPTY on every fresh page, exists in memory for the
  // session, rides the saved config (config.formatter_templates) on save,
  // and is restored ONLY by that UUID's login. The old localStorage mirror
  // is purged at module top — it was leaking a previous UUID's saved
  // formats into brand-new pages (user img 5051).
  const [savedTemplates, setSavedTemplates] = useState([]);
  const [templateLibraryMsg, setTemplateLibraryMsg] = useState("");
  const importFileRef = useRef(null);
  // Task 107: Save-beside-Export flow. Tapping Save in the Editor opens a
  // naming dialog; the confirmed entry lands in the Saved tab already
  // applied. activeTemplateId tracks WHICH saved format is currently applied
  // so the Saved list can show a real selected state (any hand edit,
  // preset chip, Default reset or JSON import clears it).
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveDialogName, setSaveDialogName] = useState("");
  const [saveDialogError, setSaveDialogError] = useState("");
  const [activeTemplateId, setActiveTemplateId] = useState(null);
  const saveDialogInputRef = useRef(null);
  // Task 170: the COMMITTED formatter pair — the template pair that is
  // actually APPLIED to the addon (buildConfig emits it, config versions
  // snapshot it, install URLs embed it). The editor state
  // (formatterName/formatterDescription) is the LIVE pair and may hold an
  // UNSAVED draft; drafts reach the config/versions ONLY when an
  // explicit apply/save press commits them. Every apply path (Default,
  // preset chip, saved load, import, save-new, Save modified, version
  // activation) re-commits its pair — keystrokes never do.
  // Task 196: boots to the DEFAULT pair (the browser keeps no committed
  // mirror anymore).
  const [committedFormatter, setCommittedFormatter] = useState(() => ({
    name: DEFAULT_FORMATTER_TEMPLATES.name,
    description: DEFAULT_FORMATTER_TEMPLATES.description,
  }));
  // Task 508: the COMMITTED formatter PREVIEW scenario — the same committed
  // mirror law as the template pair above. The live previewInput toggles are
  // a draft; they reach the saved config ONLY through an explicit save
  // gesture (applyLiveFormatterPair commits both on every save path), and
  // the saved value restores on boot/login/version activation. Boots null =
  // never-committed (pre-508 configs keep the r30 memory-only default).
  const [committedPreviewInput, setCommittedPreviewInput] = useState(null);
  // Task 169: WHICH saved format the editor's template pair currently
  // belongs to (its provenance). Unlike activeTemplateId — which means
  // "applied: the pair matches exactly" and is cleared by any hand edit —
  // provenance SURVIVES edits, so an edited saved format can offer to save
  // the modification back into THAT actual saved format ("Save modified").
  // Every apply path re-points or clears it: saved load / import-apply /
  // save-new set it; preset chip / Default reset / version activation clear
  // it. Persisted so a reload restores "you were editing <format X>" — the
  // same persistence model as the activated config version marker.
  const [editingSavedId, setEditingSavedId] = useState(null);
  function rememberEditingSaved(id) {
    // Task 198: memory-only provenance (the localStorage mirror is gone —
    // it was config-derived data living in the browser).
    setEditingSavedId(id);
  }
  // Task 108: the SAME naming dialog doubles as Rename — when renameDialogId
  // is set, confirm renames that saved format instead of saving a new one.
  const [renameDialogId, setRenameDialogId] = useState(null);
  // Task 101: formatter sub-tabs + scenario-driven preview (AIOStreams-style).
  // Task 103: one previewInput object (reference PreviewInput shape) + the
  // "Used only" filter. r30: the localStorage draft restore is GONE (the
  // key is boot-purged, never written) — the preview starts at the default
  // movie input every load, like every other unsaved surface.
  const [formatterUiTab, setFormatterUiTab] = useState("editor");
  const [previewFieldTab, setPreviewFieldTab] = useState("source");
  const [previewInput, setPreviewInput] = useState(() => applyScenarioInput("movie"));
  const [onlyUsed, setOnlyUsed] = useState(false);
  const [scenarioPreview, setScenarioPreview] = useState(null);
  const scenarioPreviewTimerRef = useRef(null);
  // Task 377 (iOS one-press, round 2 — img_5295): the Task-376 uncontrolled
  // select stopped React WRITING the node, but the pick still had a TRAILING
  // commit — the 80ms-debounced scenarioPreview landed 200-400ms after the
  // picker dismissed, exactly where the next tap presents the iOS picker, and
  // a picker presentation that overlaps a layout mutation (the preview card
  // swap) gets eaten by WebKit: blue focus box, tap twice, or wait. Three
  // coordinated kills: (a) scenario switches/Reset render the card
  // SYNCHRONOUSLY inside the pick's own commit — nothing mutates after it;
  // (b) the live nodes are bound through STABLE useRef refs — inline arrow
  // refs are detached+reattached by React on EVERY commit of this component;
  // (c) the dropdown's option vdom is a module constant so child
  // reconciliation bails outright.
  const scenarioSyncSkipRef = useRef(false);
  const previewScenarioSelectRef = useRef(null);
  const scenarioGridSelectRefsRef = useRef(null);
  if (!scenarioGridSelectRefsRef.current) scenarioGridSelectRefsRef.current = new Map();
  // Delete confirmation — every saved-template deletion routes through this
  // dialog so a mistapped ✕ can never wipe a template.
  const [deleteConfirm, setDeleteConfirm] = useState(null);

  const [copyState, setCopyState] = useState("Copy Addon URL");
  const copyStateTimerRef = useRef(null); // Task 537: the feedback reset clears its predecessor
  const [qualityDrawerOpen, setQualityDrawerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("overview");
  // Task 578 (owner: the sidebar is a three-state SLIDE BAR, demo-faithful):
  //   "full"   — the extended bar (268px, demo --lantern-w; shrunken from 272:
  //              "shrink the large size of extended slide bar … too big")
  //   "mini"   — the small logo bar (76px, demo data-collapsed: logo + icons
  //              only, lantern at the demo's 1.45 scale)
  //   "hidden" — auto-hidden by ANY press on the display beside the bar
  //              ("when user presses the display not the slide bar then auto
  //              hide it"; the topbar three-dot reopens it at mini).
  // Memory-only like the old collapse pref — nothing persists unless saved.
  const [navBar, setNavBar] = useState(() => (typeof window !== "undefined" && window.innerWidth <= 980) ? "hidden" : "full");
  // Transient bar animation state — "expanding" plays the demo fade-open from
  // the logo leftward edge to the full width ("when user extend the slide bar
  // make it open like animation … from logo to until the full extended"),
  // "shrinking" plays the right-to-left wipe/fade down to the mini bar ("make
  // it shrink and faded animation from right to left until to same small mini
  // slide bar with logo"). Cleared by timer; class names ride .app-layout.
  const [navFx, setNavFx] = useState(null);
  const navFxTimer = useRef(0);
  // The lantern holds its travel while the full→mini shrink plays (the bridge
  // delays select() until the bar landed at mini — then the exact animation
  // shows in the mini bar).
  const nlHoldRef = useRef(0);
  const navBarRef = useRef(navBar); navBarRef.current = navBar;
  // One-shot section pick — every path (nav click, lantern drag pick) funnels
  // here so the full→mini shrink + lantern-hold law applies everywhere.
  const pickSection = useCallback((tabId) => {
    setActiveTab(tabId);
    if (navBarRef.current === "full") {
      setNavFx("shrinking");
      nlHoldRef.current = 1;
      setNavBar("mini");
      clearTimeout(navFxTimer.current);
      navFxTimer.current = setTimeout(() => setNavFx(null), 640);
    }
  }, []);
  // Task 576 (lantern nav): stable handles for the lantern bridge — the nav
  // element, the React-owned lantern layer container, and the latest
  // drag/keyboard→setActiveTab callback (ref-latest pattern so the mount-once
  // effect never captures a stale closure).
  const navRef = useRef(null);
  const nlLayerRef = useRef(null);
  const nlSelectRef = useRef(null);

  // Task 578: DISPLAY-PRESS AUTO-HIDE (desktop). Owner, three times over:
  // "when user presses the display not the slide bar then auto hide it" /
  // "when user presses to slide bar and presses the display beside of the
  // slide bar then make it auto close the slide bar". ANY pointer press that
  // lands outside the sidebar closes the bar entirely (it slides shut on the
  // existing 280ms grid transition); the topbar three-dot reopens it at mini.
  // Capture-phase so it runs ahead of the content's own handlers (the content
  // action still executes — hiding the bar never blocks a click). Mobile
  // (≤980px) keeps its drawer model: the backdrop tap IS the display press.
  useEffect(() => {
    const onDocPress = (e) => {
      if (window.innerWidth <= 980) return;
      if (navBarRef.current === "hidden") return;
      const t = e.target;
      if (!t || typeof t.closest !== "function") return;
      // The "display" is the column BESIDE the bar — presses on full-screen
      // overlays (legal gate, dialogs) are not display presses and must not
      // yank the bar away underneath them.
      if (!t.closest(".main-col")) return;
      setNavBar("hidden");
    };
    document.addEventListener("pointerdown", onDocPress, true);
    return () => document.removeEventListener("pointerdown", onDocPress, true);
  }, []);
  useEffect(() => () => clearTimeout(navFxTimer.current), []);

  // ── r25 RECENT CHANGES: the feed behind the Overview card ──
  // r30 (user: "don't keep any caches for new users and new configuration,
  // don't cache or don't keep anything after user reload or closes the
  // browser and re open again until users saves anything in the uuid
  // account"): the feed boots EMPTY and lives in MEMORY ONLY — a reload, a
  // tab close or a browser restart all start a clean feed, for fresh users
  // AND signed-in users alike. A signed-in account's durable history comes
  // from the SERVER ledger (pulled on login and by the visibility/poll
  // syncs), and this device's session entries reach that ledger ONLY after
  // a successful Save opens the one-shot push gate (activityPushGateRef).
  const [changeLog, setChangeLog] = useState([]);
  const changeLogRef = useRef([]);              // render-out-of-band mirror for the sync path
  const activityPushGateRef = useRef(false);    // r30: one-shot — opened by a successful Save, closed after its push lands
  const changeBaselineRef = useRef(null);   // last snapshot the diff compared against
  const changePendingRef = useRef(null);    // latest snapshot during a debounce window
  const changeTimerRef = useRef(null);      // the 700ms quiet-window timer
  const changeSuppRef = useRef(false);      // an explicit action swallowed the next diff
  const [agoTick, setAgoTick] = useState(0); // refreshes the relative times every 30s
  const logChange = useCallback((m) => {
    const msg = String(m || "").trim();
    if (!msg) return;
    setChangeLog((prev) => [{ m: msg, t: Date.now() }, ...prev].slice(0, CHANGE_LOG_CAP));
  }, []);
  // An explicit action (login restore, activation, preset, reset, sign-out…)
  // owns the change it makes — cancel any pending diff and swallow the next
  // comparison so the restore's bulk state writes never flood the feed.
  function suppressChangeLog() {
    changeSuppRef.current = true;
    if (changeTimerRef.current) { window.clearTimeout(changeTimerRef.current); changeTimerRef.current = null; }
  }
  // r30: the feed lives in MEMORY only — no localStorage write, no reload
  // survivor (the old writeChangeLogStore effect is gone). The ref mirrors
  // the state so the sync path can read it outside the render closure.
  useEffect(() => { changeLogRef.current = changeLog; }, [changeLog]);
  // 30s tick so "just now" ages into "5m ago" without user interaction.
  useEffect(() => {
    if (!changeLog.length) return undefined;
    const t = window.setInterval(() => setAgoTick((v) => v + 1), 30000);
    return () => window.clearInterval(t);
  }, [changeLog.length]);

  // ── r26 RECENT CHANGES: CROSS-DEVICE SYNC ─────────────────────────────
  // The card's entries now live on the SERVER (per-UUID feed + a shared
  // server-side ledger of stream-count / provider-health events), so every
  // device signed into the same UUID sees the same feed. Mechanics: any
  // local change (or a poll tick / tab re-focus) POSTs the local feed to
  // /api/activity/<uuid> { password, push } — the server stores the pushed
  // rows (UNIQUE-deduped, capped) and answers with the MERGED top-8 feed
  // (this device's entries + other devices' + the addon's own provider
  // events), which becomes the local feed. Signed-out visitors keep the
  // pre-r26 local-only behavior. Failures are silent — the scratch feed
  // never blocks or breaks on the sync path.
  const activityCredRef = useRef({ uuid: null, password: null }); // set by accountApplyAuth / accountSignOut
  const activitySyncRef = useRef({ timer: null, busy: false, rerun: false, lastAt: 0 });
  const activitySame = (a, b) => a.length === b.length && a.every((e, i) => e.t === b[i].t && e.m === b[i].m);
  const syncChangeLogNow = useCallback(async () => {
    const S = activitySyncRef.current;
    if (S.busy) { S.rerun = true; return; }
    const cred = activityCredRef.current;
    if (!cred?.uuid || !cred.password) return;
    S.busy = true;
    try {
      // r30: push ONLY through the one-shot save gate — a successful Save
      // opens it, this push drains it. Unsaved session entries never reach
      // the server ledger, so they can never re-appear on another device or
      // after a reload ("don't show any changes … until users saves").
      const push = activityPushGateRef.current ? changeLogRef.current.slice(0, CHANGE_LOG_CAP) : [];
      const res = await fetchResilient(`/api/activity/${encodeURIComponent(cred.uuid)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: cred.password, push }),
      }, { attempts: 2, timeoutMs: 15000 }); // sync is best-effort — never linger
      if (res.ok) {
        const j = await res.json().catch(() => null);
        const merged = Array.isArray(j?.entries)
          ? j.entries
            .filter((e) => e && typeof e.m === "string" && e.m.trim() && Number.isFinite(Number(e.t)))
            .map((e) => ({ m: String(e.m).trim().slice(0, 200), t: Number(e.t) }))
            .sort((a, b) => b.t - a.t)
            .slice(0, CHANGE_LOG_CAP)
          : null;
        if (merged) setChangeLog((prev) => (activitySame(prev, merged) ? prev : merged));
        S.lastAt = Date.now();
        // r30: the gate is ONE-SHOT — the save's entries are now on the
        // server (deduped by the UNIQUE store), so close it: later unsaved
        // edits stay local until the NEXT successful Save reopens it.
        activityPushGateRef.current = false;
      }
    } catch { /* offline — the local memory feed stays; the gate stays open for a retry */ }
    S.busy = false;
    if (S.rerun) { S.rerun = false; scheduleActivitySync(1200); }
  }, []);
  const scheduleActivitySync = useCallback((delay = 2500) => {
    const cred = activityCredRef.current;
    if (!cred?.uuid || !cred.password) return; // signed out — local-only feed
    const S = activitySyncRef.current;
    if (S.timer) return; // already scheduled (coalesces bursts)
    S.timer = window.setTimeout(() => { S.timer = null; void syncChangeLogNow(); }, delay);
  }, [syncChangeLogNow]);
  // r30: the save-gate drain. A successful Save opens activityPushGateRef
  // AND schedules this sync; the effect covers the same drain if any other
  // path re-fires first. Without the gate open, feed changes NEVER push —
  // pulls (server → device) still run on the visibility/poll schedule so
  // other devices' saved entries and the addon's provider events arrive.
  useEffect(() => {
    if (!changeLog.length || !activityPushGateRef.current) return;
    scheduleActivitySync(800);
  }, [changeLog, scheduleActivitySync]);
  // Poll while visible: other devices' entries + the addon's provider
  // events (stream-count shifts, health flips) arrive without local edits.
  useEffect(() => {
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        const cred = activityCredRef.current;
        if (cred?.uuid && cred.password) void syncChangeLogNow();
      }
    }, 90000);
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      const cred = activityCredRef.current;
      if (cred?.uuid && cred.password) void syncChangeLogNow();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => { window.clearInterval(tick); document.removeEventListener("visibilitychange", onVis); };
  }, [syncChangeLogNow]);


  // Real-time status for every source (monitor + passive telemetry), 30s poll
  const [statusData, setStatusData] = useState(null);
  const [statusRefreshing, setStatusRefreshing] = useState(false);
  // Task 130: true while a user-forced live re-check runs — the Zap button
  // spins for the whole sweep and statuses refresh as each probe lands.
  const [sweepRunning, setSweepRunning] = useState(false);
  const statusPollRef = useRef(null);
  // Task 297: flips true once the status embed's postMessage height channel
  // answers — the same-origin scrollHeight fallback nudge then stands down.
  // Task 471: the embed is now PERSISTENT (mounted once, kept across tab
  // switches, hidden with display:none) instead of recreated per switch, so
  // this resets once per session (when the embed first mounts), not per
  // tab-enter.
  const embedTalkedRef = useRef(false);
  // Task 471 (user: "don't show this white page first while opening the
  // status section, it always shows this white box and white page first
  // before loading the status section also make it instant and quick load
  // the page"): on 1.9.261 every Status-tab entry REMOUNTED the iframe and
  // /status is no-store, so every entry re-downloaded the page and iOS
  // painted the fresh frame's provisional canvas WHITE (the look radius
  // rounded it) until the framed document's first dark paint — the exact
  // white box of img_5397, on EVERY open. Now: statusMounted flips true on
  // the first Status open OR once the dashboard has been idle ~3s (prewarm),
  // and the iframe then stays mounted for the session — every subsequent
  // open renders the already-live embed instantly, zero fetch, zero white.
  const [statusMounted, setStatusMounted] = useState(false);
  // The embed's src FREEZES at first mount (a live ?theme= param in the src
  // would RE-NAVIGATE the frame on every theme flip — the pre-471 reload
  // behavior); later theme flips ride the re-armed phoenix-theme storage
  // channel (status.html listens; the dashboard writes it again since 471).
  const statusSrcRef = useRef(null);
  // Task 510: the Stream Badges embed follows the same persistent-mount law
  // (mount once on first open OR at the ~3s idle prewarm below — the chip
  // editor's boot payload is HTML+JS+catalog only (~200KB); its 53MB artwork
  // loads lazily per design) and its src freezes at first mount. Chip styles
  // itself (self-contained look), so no theme channel rides the src.
  const [badgesMounted, setBadgesMounted] = useState(false);
  // Task 555: the pack-sync tick — bumped whenever the UNSAVED pack changes (the chip's
  // phoenix-badge-state posts) or a Save commits it (phoenix-badge-pack-commit). The pack
  // bytes live outside React (window.__phoenixBadges), so this tick is what lets the
  // configDirty memo recompute on badge-only edits and light the Unsaved-changes banner
  // ("until user saves" — the same law every other section obeys).
  const [badgePackTick, setBadgePackTick] = useState(0);
  // Task 555: a Save press commits the pack (commitBadgePack — module scope) and announces
  // it here; the banner recomputes clean in the same commit the baseline is rebuilt from.
  useEffect(() => {
    const bump = () => setBadgePackTick((t) => t + 1);
    window.addEventListener("phoenix-badge-pack-commit", bump);
    return () => window.removeEventListener("phoenix-badge-pack-commit", bump);
  }, []);
  const badgesSrcRef = useRef(null);
  // Task 521: the SECOND persistent chip tool page — the regex builder. Both pages mount
  // hidden at the first tick (the Task-512 prewarm law) and the tool switch only flips
  // visibility, so badge↔regex is instant on EVERY switch including the first (the old
  // in-iframe navigation was a cold document load each way — the owner's "too slow and
  // freezing" report).
  const regexSrcRef = useRef(null);
  const [badgeTool, setBadgeTool] = useState("badges");
  const badgeToolRef = useRef("badges"); // Task 521: sync shadow for the message handler (no stale closure)
  const badgesTalkedRef = useRef(false); // Task 513: flips true on the embed's first phoenix-badge-height post
  // Task 549: the badge-pack URL state (Task 548) is GONE with the option —
  // the owner removed the "Your badge pack URL" row; the addon renders no
  // badges (the app matches its own imported pack on the wire candidates).

  // Local config versions (Account tab) — Task 198: SERVER-SIDE ONLY, same
  // model as the formatter library: boots EMPTY, rides the saved config
  // (config.local_versions), restored ONLY by that UUID's login. The old
  // localStorage boot leaked a previous UUID's version snapshots (each one
  // a FULL config) into brand-new pages.
  const [localVersions, setLocalVersions] = useState([]);
  const [copiedVersion, setCopiedVersion] = useState(null);
  const [versionError, setVersionError] = useState("");
  // Task 130: versions get the formatter section's save UX — a NAMING dialog
  // (same flow also doubles as Rename), a delete confirmation, and an
  // "Activated ✓" feedback on the Activate action.
  const [versionDialogOpen, setVersionDialogOpen] = useState(false);
  const [versionDialogName, setVersionDialogName] = useState("");
  const [versionDialogError, setVersionDialogError] = useState("");
  const [versionRenameId, setVersionRenameId] = useState(null);
  const versionDialogInputRef = useRef(null);
  const [versionDeleteConfirm, setVersionDeleteConfirm] = useState(null);
  // Task 131: the Activated marker is REAL state, not a 2.5s flash — it
  // stays on the version the user activated LAST. Task 198: memory-only
  // within the session (and restored from the saved config on login via
  // config.activated_version_id) — the localStorage mirror is gone.
  const [activatedVersionId, setActivatedVersionId] = useState(null);
  const [savedVersionFlash, setSavedVersionFlash] = useState(null);
  // Task 236: the Task-235 follow ("the activated version follows the saved
  // draft") may only publish when the version's settings were APPLIED to
  // this session's draft — a deep-link auto-activation, a manual Activate
  // press, or an explicit "Save this change". A login RESTORES the marker
  // (activated_version_id rides the saved config) but the restored draft is
  // the MAIN config, never the version's snapshot — repro'd (task236_repro
  // _clobber): plain login → marker = Test (4 anime) restored → edit the
  // main draft → Save → the follow pushed the MAIN config INTO Test (all
  // sources + default formatter — the user's exact "resets to default"
  // report). The marker alone no longer arms the follow; arming happens at
  // the three real activation gestures, disarming at sign-out and login.
  // STATE (not a ref) so the render gate can use it too — the "Save this
  // change" button must not light on a restored marker whose draft is the
  // MAIN config (pressing it would push the main draft into the version).
  const [versionFollowArmed, setVersionFollowArmed] = useState(false);
  function clearActivatedVersion() {
    setActivatedVersionId(null);
    setVersionFollowArmed(false);
  }
  // Keep the marker honest about EXISTENCE only: if the activated version is
  // gone from the list (deleted), the marker goes with it.
  useEffect(() => {
    if (!activatedVersionId) return;
    if (localVersions.length && !localVersions.some((v) => v.id === activatedVersionId)) clearActivatedVersion();
  }, [activatedVersionId, localVersions]);
  // ── Task 192: UUID credential account (AIOMetadata-parity, server-backed) ──
  // Memory-only auth, same as the reference page: the UUID + password live for
  // the page session; the CONFIG lives server-side (via /api/config/{save,
  // load,update} + the Task 124 store bridge). While signed in, buildConfig()
  // stamps the account's deterministic sync id, so every change auto-syncs to
  // every device installed with the account's /stremio/<uuid>/manifest.json.
  // Task 193 (placement): these hooks MUST live ABOVE the activatedVersionDirty
  // memo — that memo calls buildConfig() during render, and buildConfig() reads
  // accountRef.current?.sid. Declared below it, any user with an ACTIVATED
  // saved version hit a TDZ ReferenceError ("Cannot access 'accountRef' before
  // initialization") the moment the memo ran after the loading gate: React's
  // tree died mid-render and the page went permanently black. Fresh browsers
  // (no saved versions) never activated a version, which is why the crash was
  // invisible to clean-profile tests.
  const accountRef = useRef({ uuid: null, sid: null });
  const accountBaseRef = useRef(null);
  // Task 285 r7: the server row's durable configVersion as last SEEN by this
  // session (login/adopt/save echoes). Guards the pending-save recovery: a
  // stash written BEFORE the server's newest save is stale — publishing it
  // would re-zero a row another session just healed (the measured r6→r6b
  // flip-flop: rescue restored keys>0, an older tab's auto-flush reset them).
  const serverConfigVersionRef = useRef(0);
  const [account, setAccount] = useState({ uuid: "", password: "", authed: false });
  const [accountMsg, setAccountMsg] = useState(null);
  const [accountTick, setAccountTick] = useState(0);
  const [requiresAddonPassword, setRequiresAddonPassword] = useState(false);
  const [accountAddonPassword, setAccountAddonPassword] = useState("");
  // Task 457: the Task 404 Addon-access card (protect/unlock toggle, minted
  // protected URL box, trust revoke) is RETIRED — the owner's own gate:
  // protection must keep the main addon AND every config version syncing, and
  // protected mode dead-ended the version installs by design (production e2e
  // measured). Install URLs are open bearer forms again; the Task-211
  // authenticated form keeps working for /api/user accounts.
  // Task 196: canonical snapshot (stableConfigJson form) of the config as
  // last saved/loaded for the open session; null = nothing saved yet. Lives
  // here — ABOVE the render-phase memos — because the configDirty memo
  // reads it (Task 193 placement lesson).
  const [savedBaseline, setSavedBaseline] = useState(null);
  // Task 201 (img 5060): when the login path baselines a LOADED server
  // config, the raw server JSON is NOT the same shape buildConfig() emits
  // (schema drift: keys the current build always emits but an older save
  // lacked — max_timeout; per-source keys for sources added after the
  // config was saved; JSONB key-order noise). Comparing the rebuilt live
  // config against the RAW server JSON lit "Unsaved changes" the moment the
  // user logged in, before they touched anything. The pending flag schedules
  // ONE post-settle re-baseline below: after applyServerConfig's state
  // commits, the baseline is recomputed as stableConfigJson(buildConfig()) —
  // the IDENTICAL canonicalization on the IDENTICAL state — so a fresh
  // login always reads "All changes saved" and only a REAL settings edit
  // (which changes buildConfig() output) flips it to "Unsaved changes".
  const pendingBaselineRef = useRef(false);
  // Task 627 (user order: "remove the legal disclaimer from showing when
  // user refresh or open configuration ui, and also remove I DONOT CONSENT
  // option for legal disclaimer, don't remove legal disclaimer from the
  // bottom footer"): the EVERY-LOAD consent gate and its 404 landing page
  // are REMOVED — the dashboard renders directly on every load/refresh and
  // no consent state exists any more (the stale Task-392 flag is still
  // scrubbed at boot). The legal text lives ONLY in the footer's TWO
  // SEPARATE notices: noticeOpen (null | "privacy" | "disclaimer") opens the
  // Privacy Policy / Disclaimer modals via LegalDisclaimerBody and
  // PrivacyPolicyBody — reading is optional, nothing is gated on it.
  const [noticeOpen, setNoticeOpen] = useState(null);
  // ── Task 194: AIO-metadata-parity save/login flow (dialogs) ──
  // Same hook block as the account state ON PURPOSE (Task 193 lesson): every
  // hook lives ABOVE any render-phase consumer, and none of the new states is
  // read by a useMemo factory anyway.
  const [pwDialogOpen, setPwDialogOpen] = useState(false);   // Create Password
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pw1Show, setPw1Show] = useState(false);
  const [pw2Show, setPw2Show] = useState(false);
  // Task 285 r13: OPTIONAL security email (user order: "add box for Email
  // Address below of confirm password ... don't make it required add as
  // optional"). Empty is fine — but the dialog warns that without it a
  // forgotten password cannot be reset by the user.
  const [pwEmail, setPwEmail] = useState("");
  const [loginOpen, setLoginOpen] = useState(false);         // Load Saved Configuration
  const [loginUuid, setLoginUuid] = useState("");
  const [loginPw, setLoginPw] = useState("");
  const [loginPwShow, setLoginPwShow] = useState(false);
  // Task 285 r12: SAFE CREDENTIAL RESET — the login dialog's "Forgot
  // password?" flow. The old addon-URL sign-in (adopt) feature was REMOVED
  // entirely (user order); the reset replaces it as the recovery path:
  // r13 TWO-STAGE — verify the account's security email, then set a new
  // password + confirmation. (The owner's CREDENTIAL_RESET_KEY stays as the
  // server-side fallback for accounts without a security email.)
  const [resetOpen, setResetOpen] = useState(false);
  const [resetUuid, setResetUuid] = useState("");
  // Task 285 r13: the reset dialog is TWO-STAGE — stage 'verify' checks the
  // account's security email (no password needed, exactly the user's spec);
  // stage 'set' collects the new password + confirmation. The server ALSO
  // re-checks the email at the reset call, so stage state is never trusted.
  const [resetStage, setResetStage] = useState("verify");
  const [resetEmail, setResetEmail] = useState("");
  const [resetPw, setResetPw] = useState("");
  const [resetPw2, setResetPw2] = useState("");
  const [resetPwShow, setResetPwShow] = useState(false);
  const [resetPw2Show, setResetPw2Show] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetMsg, setResetMsg] = useState(null);        // { kind: 'err'|'warn', text }
  const [resetResult, setResetResult] = useState(null);  // { uuid, installUrl } on success
  const [resetUrlCopied, setResetUrlCopied] = useState(false);
  const resetUrlCopiedTimerRef = useRef(null); // Task 541: copyResetInstallUrl clears its predecessor (the Task-537 copy law)
  const [savingCfg, setSavingCfg] = useState(false);
  const [loadingCfg, setLoadingCfg] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  const copiedFieldTimerRef = useRef(null); // Task 537: same predecessor-clear law
  // ── Task 285 r14: ACCOUNT SETTINGS — Security Email field (user order:
  // "add a small Security Email field to the account settings area") ──
  // Current value as last seen from the server (login response echo), the
  // editable input draft, and the save/reveal flow state. Empty stored email
  // renders "Not set" honestly (the signup field is optional); saving an
  // empty input CLEARS the stored email (the field's label says so).
  const [securityEmail, setSecurityEmail] = useState("");
  const [securityEmailDraft, setSecurityEmailDraft] = useState("");
  const [securityEmailBusy, setSecurityEmailBusy] = useState(false);
  const [securityEmailMsg, setSecurityEmailMsg] = useState(null); // { ok, text }
  // Task 351: the Server-storage card state (storageMaintBusy/storageMaintResult)
  // was removed with the card — the maintenance pass itself still runs at boot
  // and on the 30-minute sweeps (internal, never a UI option).
  // Task 285 r14 — SESSION RESUME (user: "after i created uuid and password
  // and reloaded the page then it doesn't ask for password for that uuid. It
  // just start again fresh new configuration"): the create/login flow records
  // the uuid under LS.lastAccount, and a page load with NO active session and
  // NO gear deep link re-opens the login dialog pre-filled with that uuid and
  // asks for its password. No extra hint text — Task 285 r15 (user: "Remove
  // this welcome back texts, just do same like before no unwanted texts and
  // speeches"): the dialog reads exactly like the manual login one.
  // Dismissable — cancelling still lands on the default configuration.
  // Task 198: transient feedback for the sidebar chip's save action (img
  // 5052) — the chip is visible from every tab, while accountMsg only
  // renders inside Overview/Account cards. The in-flight "Saving…" state is
  // derived from savingCfg in the chip render (NOT a timer): the update
  // route runs bcrypt verify + re-hash and can take many seconds on the
  // free tier — a fixed auto-clear used to flip the chip back to idle while
  // the save was still in flight. Only the TERMINAL note auto-clears here.
  const [chipNote, setChipNote] = useState(null);
  useEffect(() => {
    if (!chipNote) return;
    const t = window.setTimeout(() => setChipNote((cur) => (cur === chipNote ? null : cur)), 3000);
    return () => window.clearTimeout(t);
  }, [chipNote]);
  // ── Task 195: Configure (gear) deep link from an INSTALLED account addon ──
  // Stremio opens <install-url minus manifest.json>/configure — for account
  // installs that is /stremio/<uuid>/configure (or /<uuid>/configure). Parse
  // the UUID out of the path; when present the page auto-opens the Load
  // Saved Configuration dialog with the UUID LOCKED (grayed, exactly like the
  // reference flow) so only the password is asked for the uuid that installed
  // the addon.
  // Task 226: per-VERSION installs deep-link /stremio/<uuid>-<slug>/configure
  // — the slug suffix is stripped so a version addon's gear button opens the
  // MAIN configuration UI with the main uuid locked (all versions live under
  // that one uuid and its password).
  const urlConfigUuid = (() => {
    try {
      const m = /^\/(?:stremio\/)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-[a-z0-9][a-z0-9-]*)?\/configure\/?$/i.exec(window.location.pathname);
      return m ? m[1].toLowerCase() : null;
    } catch { return null; }
  })();
  // Task 272 (user: "i use any if the config versions gear icon and logged in
  // then show activated"): the SLUG half of the same path —
  // /stremio/<uuid>-<slug>/configure is a VERSION addon's gear (the Task
  // 226-era configURL still carried by every addon installed before the Task
  // 232 ?version= stamp). The server rewrites this path INTERNALLY — it
  // appends ?version=<slug> to req.url only (index.js
  // versionInstallMiddleware) — so the browser URL keeps the slug form with
  // NO query, and this slug is the only client-visible version signal. The
  // Task 271 main-gear guard saw the slug STRIPPED out of urlConfigUuid and
  // no ?version=, so every old-form version gear was misread as the MAIN
  // addon's gear (marker stripped, nothing Activated). The slug makes the
  // identity explicit: its presence means "this gear belongs to a version
  // addon", never the main gear.
  const urlGearSlug = (() => {
    try {
      const m = /^\/(?:stremio\/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-([a-z0-9][a-z0-9-]*)\/configure\/?$/i.exec(window.location.pathname);
      return m ? m[1].toLowerCase() : null;
    } catch { return null; }
  })();
  // ── Task 232: the version gear deep link — /stremio/<uuid>/configure?version=<id>
  // (stamped onto every version manifest's configURL and onto the version
  // configure rewrite). After the main-UUID login restores the account, THIS
  // version's saved config is auto-activated (draft + Activated marker), so
  // the gear on the "Movies & Series" addon opens with the M&S settings, the
  // AIO gear with AIO, the Anime gear with Anime — each addon's gear opens
  // its own config, all under the one main uuid login. The pending ref is
  // consumed by the effect below (it must wait for the login's library
  // restore to commit); an unknown slug or wrong uuid silently degrades to
  // the plain login restore.
  const urlVersionParam = (() => {
    try { return new URLSearchParams(window.location.search).get("version") || null; } catch { return null; }
  })();
  // Task 238: version manifests stamp &label=<slug> next to ?version=<id> —
  // a version deleted and re-created under the same name gets a NEW stable
  // id, so an addon installed before the re-create carries a DEAD ?version=
  // id. The label slug lets the gear deep link still find the re-created
  // version instead of silently degrading to the plain login restore (the
  // "opened test, got aio" report class).
  const urlVersionLabel = (() => {
    try { return new URLSearchParams(window.location.search).get("label") || null; } catch { return null; }
  })();
  // Task 272: the deep link names its version EITHER as ?version=<id|slug>
  // (Task 232 stamp) OR as the path slug on the Task 226-era gear form —
  // both resolve through resolveAndActivateVersion (id first, then the
  // ?label= slug, then the bare slug).
  const pendingVersionActivateRef = useRef(urlVersionParam || urlGearSlug || null);
  // Task 240 (user: "Nothing has solved … all the config version are just using
  // main configured setting, even though i have configured different as per the
  // config version"): a login-restored Activated marker used to sit as a card
  // badge over the MAIN draft with the follow disarmed — the user edited
  // settings, pressed Save Changes, and the save landed in the MAIN config
  // only while the card still claimed the version was active. The marker now
  // REACTIVATES for real: the version's own snapshot is applied to the draft
  // and the follow arms, so Save Changes publishes into THAT version.
  const pendingMarkerReactivateRef = useRef(null);
  // Task 241: set on a PLAIN login (no gear deep link) — when the hints
  // arrive, the version the app JUST (re)installed (freshest manifest-gesture
  // stamp within the window, unambiguous) is activated over the durable
  // marker. This is the "added the test manifest, logged in, aio stayed
  // selected" fix: the add gesture names the version the user cares about.
  const pendingHintActivateRef = useRef(null);
  // The MAIN configuration bytes of this session (login copy / last main
  // save / pre-activation draft) — the Deactivate path restores them so the
  // user can always get back to editing main.
  const mainDraftBeforeActivationRef = useRef(null);
  const [versionNote, setVersionNote] = useState(null);
  useEffect(() => {
    if (!versionNote) return;
    const t = window.setTimeout(() => setVersionNote((cur) => (cur && cur.at === versionNote.at ? null : cur)), 8000);
    return () => window.clearTimeout(t);
  }, [versionNote]);
  // Task 232: "which versions are installed in the app?" — the app's own
  // traffic on each install URL is the only honest signal (Stremio/Nuvio have
  // no install callback): the server stamps manifest/stream/subtitle hits per
  // version id and the dashboard reads them here. Refreshed on every
  // Account-tab visit and after each login, so an Install pressed minutes ago
  // shows up without re-signing-in.
  // Task 241: the response also carries `manifests` — the ADD/re-install
  // gesture timestamps (the app fetching a version's own manifest.json).
  // The plain-login activation prefers the version the app JUST installed
  // over the durable activated marker (the "added the test manifest, logged
  // in, aio stayed selected" report).
  const [installHints, setInstallHints] = useState(null);
  const refreshInstallHints = useCallback(() => {
    const uuid = accountRef.current?.uuid;
    if (!uuid) { setInstallHints(null); return; }
    fetch(`/api/install-hints/${encodeURIComponent(uuid)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("hints"))))
      .then((j) => setInstallHints(j && j.versions && typeof j.versions === "object" ? { versions: j.versions, manifests: j.manifests && typeof j.manifests === "object" ? j.manifests : {} } : { versions: {}, manifests: {} }))
      .catch(() => { /* keep the last known hints on the page */ });
  }, []);
  useEffect(() => {
    if (activeTab === "account") refreshInstallHints();
  }, [activeTab, refreshInstallHints]);
  const [loginUuidLocked, setLoginUuidLocked] = useState(false);
  const urlLoginPromptedRef = useRef(false);
  useEffect(() => {
    fetch("/api/config/addon-info").then((r) => r.json()).then((j) => {
      setRequiresAddonPassword(!!j?.requiresAddonPassword);
      // Task 237: the export stamps the running addon version into the file
      // (aiometadata-parity) and the import warns on a version mismatch.
      if (j?.version) setAddonVersion(String(j.version));
    }).catch(() => {});
  }, []);
  // ── Task 237: Import / Export Configuration + Danger Zone ──────────────
  // aiometadata-parity (user order: "copy same to same … only copy import
  // and export, import configuration and configuration url to danger zone
  // all with working same like our other configuration ui settings and
  // options"). The section lives in the Account tab ABOVE Session and
  // carries: Export (file download with the include/exclude API-keys
  // switch — the option exists NOW so the upcoming API-based settings flow
  // through it), Import from a file or from a Configuration URL (client
  // fetch first, the SSRF-guarded /api/proxy-config fallback second),
  // Reset-to-defaults (EVERY user, confirm-gated) and Permanently Delete
  // Account (signed-in users only, password + warning double-confirm,
  // removes the account from the server store).
  const [addonVersion, setAddonVersion] = useState("");
  // Task 445 (owner: "for account section make it default toggle on for
  // exclude api key export while exporting the configuration settings and
  // options, until user turn it back to export the api keys as well for all
  // new users and existing uuid credentials users as well"): the switch
  // boots ON for EVERY user — exports are key-free unless the owner
  // deliberately flips it. It is per-session UI state (never persisted), so
  // the default governs every load for new and existing users alike.
  const [impexExcludeApiKeys, setImpexExcludeApiKeys] = useState(true);
  const [impexExporting, setImpexExporting] = useState(false);
  const [impexImporting, setImpexImporting] = useState(false);
  const [impexUrl, setImpexUrl] = useState("");
  const [impexMsg, setImpexMsg] = useState(null); // { ok, text }
  // Task 346: the import file input must LIVE IN THE DOM (ref-mounted next
  // to the Import File button). The old build created a DETACHED input and
  // click()ed it — iOS Safari opens the picker but never delivers the first
  // `change` on a detached node, so the file had to be selected twice before
  // it imported. The template-library import (a ref-mounted input, Task 125
  // era) never had this bug — same pattern adopted here.
  const impexImportFileRef = useRef(null);
  // Keys a previous import carried (future API-based settings). They ride
  // re-exports subject to the same include/exclude switch.
  const importedApiKeysRef = useRef(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [deletePwOpen, setDeletePwOpen] = useState(false);
  const [deleteFinalOpen, setDeleteFinalOpen] = useState(false);
  const [deletePw, setDeletePw] = useState("");
  const [deleteAddonPw, setDeleteAddonPw] = useState("");
  const [deletePwShow, setDeletePwShow] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  // Task 401: the Task-398 install-URL rotation UI (state + handlers +
  // Danger Zone card + password dialog) is REMOVED per owner order — the
  // install UUID is a permanent bearer credential again; the leak response
  // is account deletion via the Danger Zone.
  useEffect(() => {
    if (!impexMsg) return;
    const t = window.setTimeout(() => setImpexMsg((cur) => (cur === impexMsg ? null : cur)), 7000);
    return () => window.clearTimeout(t);
  }, [impexMsg]);
  // Task 132: is the live config different from the activated version's
  // saved snapshot? Drives the "Save this change" button (activated card
  // only). Order-independent value compare, sync_id excluded. Task 198:
  // library fields are stripped on the live side too — version snapshots
  // never contain them, so library state must not fake a settings diff.
  // Task 226: BOTH sides run through canonicalSettingsForCompare first —
  // the raw byte-compare faked a diff whenever a snapshot predated a schema
  // emit (new sources, explicit off keys, always-on max_timeout), so the
  // button lit right after login/activation with nothing edited. Only a
  // restore→build round-trip difference counts now.
  const activatedVersionDirty = useMemo(() => {
    if (!activatedVersionId || !sourcesReady || !selectedSources) return false;
    const version = localVersions.find((v) => v.id === activatedVersionId);
    if (!version || !version.config) return false;
    const stableString = (cfg) => JSON.stringify(canonJson(cfg));
    const live = canonicalSettingsForCompare(stripLibraries(buildConfig())); delete live.sync_id;
    const saved = canonicalSettingsForCompare(stripLibraries({ ...version.config })); delete saved.sync_id;
    // Task 555: the pack is ACCOUNT-level state — version snapshots never carry it, so the
    // compare strips it from the live side (else a live draft would forever differ from the
    // snapshot and "Save this change" could never go clean).
    delete live.badge_pack; delete saved.badge_pack;
    return stableString(live) !== stableString(saved);
  // Task 396 (P2 hunt): look/theme/febboxToken join the deps — buildConfig
  // embeds config.look (JSON of the look + uiTheme) and config.febbox_ui_token,
  // so a Themes-tab-only edit or a FebBox-cookie-only edit IS a version diff
  // and MUST light "Save this change" in the same commit (the memos used to
  // return the cached false and the edit indicator silently lied).
  }, [activatedVersionId, localVersions, savedTemplates, selectedSources, selectedQualities, subtitlesDisabled, subKeys, subPrimaryLangs, subSecondaryLangs, subDual, subTypes, subHi, subPlatform, trEnabled, trProvider, trKeys, trMulti, trProviders, trLearnEnabled, trLearnLangs, trTargets, trCustomUrl, trCustomModel, trModels, disableDirect, qualityLimits, selectedSourceTypes, selectedCodecs, selectedHdr, minBitrateMbps, maxBitrateMbps, keepUnknownBitrate, groupBy, sortBy, providerOrder, maxTimeout, minSizeGb, maxSizeGb, committedFormatter, committedPreviewInput, sourcesReady, look, theme, febboxToken]); // Task 537: trModels joins + Task 541: committedPreviewInput joins (buildConfig emits config.formatter_preview from it — a Preview-scenario-only edit must light the version verdict in the same commit) — buildConfig emits tr_model_<id>, so a model pick must light the version's dirty verdict (the Task-396 class)
  // Task 256 (user order: unsaved edits must NOT survive reload + re-login —
  // "reload + re-login must reset to the last-saved settings for the main
  // overview AND all config versions, with no save prompt for discarded
  // edits"): the Task 235 edit-and-close PUBLISHER is REMOVED. It silently
  // published the live draft into the activated version + durable library on
  // visibilitychange→hidden / pagehide, so a draft the user never saved was
  // persisted server-side and came back on every later login — permanently
  // "Unsaved changes" (img_5126/5127/5128). Save semantics are explicit-only
  // now: a draft lives in this tab's memory until the user presses
  // Save/Save-into-version; closing or reloading the page discards it and
  // the next load restores the last-saved bytes (version configs restore
  // from the durable library; the main config from the account config).
  // Task 196: do the live settings differ from what was last saved/loaded
  // for this session? Drives the Overview Sync card ("Unsaved changes" vs
  // "All changes saved"). Same stable-compare shape as activatedVersionDirty;
  // sync_id/lastModified/configVersion are excluded by stableConfigJson.
  // Task 568: the baseline side with the badge pack canonicalized exactly like
  // the live side (canonBadgePackForCompare). savedBaseline is a stableConfigJson
  // STRING written by many flows (login restore, save, version re-scopes) whose
  // badge_pack carries raw pack bytes — parsing it back here keeps ONE choke
  // point for the semantic pack compare without touching any baseline writer.
  const savedBaselineCompare = useMemo(() => {
    if (!savedBaseline) return savedBaseline;
    try {
      const obj = JSON.parse(savedBaseline);
      if (obj && typeof obj.badge_pack === "string") obj.badge_pack = canonBadgePackForCompare(obj.badge_pack);
      return stableConfigJson(obj);
    } catch { return savedBaseline; }
  }, [savedBaseline]);
  const configDirty = useMemo(() => {
    // (guard kept off one line — the Task 193 audit keys on the loading-gate
    // signature `if (!sourcesReady || !selectedSources) {`)
    if (!sourcesReady) return false;
    if (!selectedSources) return false;
    if (!savedBaseline) return true;
    // Task 568: the badge pack compares SEMANTICALLY — session-only chip actions
    // (tab switches, category expand/collapse, editor selection) stage pack bytes
    // that differ ONLY in those fields and must NOT light the Overview banner;
    // a real badge edit still does (the Task-555/556 DB-sync law untouched).
    const live = buildConfig();
    if (typeof live.badge_pack === "string") live.badge_pack = canonBadgePackForCompare(live.badge_pack);
    return stableConfigJson(live) !== savedBaselineCompare;
  // Task 387 (P3 hunt): activeTemplateId joins the deps — buildConfig emits
  // formatter_active_id from it, so an apply/clear that changes the build
  // MUST recompute the dirty verdict in the same commit.
  // Task 555: badgePackTick joins — buildConfig emits badge_pack from
  // window.__phoenixBadges (outside React), so this tick is what recomputes
  // the verdict when the chip stages a badge edit (or a Save commits it).
  }, [savedBaseline, savedBaselineCompare, selectedSources, selectedQualities, subtitlesDisabled, subKeys, subPrimaryLangs, subSecondaryLangs, subDual, subTypes, subHi, subPlatform, trEnabled, trProvider, trKeys, trMulti, trProviders, trLearnEnabled, trLearnLangs, trTargets, trCustomUrl, trCustomModel, trModels, disableDirect, qualityLimits, selectedSourceTypes, selectedCodecs, selectedHdr, minBitrateMbps, maxBitrateMbps, keepUnknownBitrate, groupBy, sortBy, providerOrder, maxTimeout, minSizeGb, maxSizeGb, committedFormatter, committedPreviewInput, sourcesReady, savedTemplates, localVersions, activatedVersionId, activeTemplateId, look, theme, febboxToken, badgePackTick]); // Task 537: trModels joins (configDirty — same Task-396 class) + Task 541: committedPreviewInput joins (same law) + Task 555: badgePackTick joins (badge_pack rides buildConfig from outside React) + Task 568: savedBaselineCompare joins (the canon-baseline the compare now runs against)
  // Task 124: per-version install URLs, precomputed so Copy never awaits
  // inside the click gesture (the clipboard fix), refreshed when versions
  // change (a saved version carries its own sync_id in its config).
  // Task 231: signed in → the per-version SHORT install URL
  // /stremio/<uuid>-<versionId>/manifest.json (its own addon); anonymous →
  // the embedded-segment URL. The map is REFRESHED (not only filled) so an
  // account sign-in/out rewrites stale anonymous entries and a uuid change
  // rewrites stale per-version ones.
  const versionUrlsRef = useRef(new Map());
  useEffect(() => {
    const map = versionUrlsRef.current;
    const uuid = accountRef.current?.uuid || null;
    for (const v of localVersions) {
      if (!v?.id || !v.config) continue;
      if (uuid) {
        map.set(v.id, new URL(`/stremio/${uuid}-${v.id}/manifest.json`, window.location.origin).href);
        continue;
      }
      if (!map.has(v.id) || String(map.get(v.id) || "").includes("/stremio/")) {
        manifestPath({ ...(v.config || {}), sync_id: v.id })
          .then((path) => map.set(v.id, new URL(path, window.location.origin).href))
          .catch(() => {});
      }
    }
  }, [localVersions, accountTick]);

  // ── data loads ──
  useEffect(() => {
    let cancelled = false;
    // Task 374: warm the preview engine at page load so the Formatter tab's
    // first render (and every later one) is instant — the 20KB-gzip bundle
    // races the user's navigation instead of delaying it.
    loadFormatterEngine().catch(() => { /* fallback to the server endpoint */ });
    // Task 388 (P3 hunt): this boot-critical fetch was the ONE data load still
    // single-shot — one transient failure (Render cold-start 502, mobile
    // network blip) flipped sourcesReady without ever initializing
    // selectedSources, and the gate below rendered "Loading sources…" forever
    // with no error and no retry (every account call has ridden
    // fetchResilient since Task 285). It now retries through fetchResilient,
    // and a TERMINAL failure flips sourcesError → the gate renders an honest
    // error card with a Retry button instead of a spinner. Fail-open to an
    // editable empty registry is deliberately NOT done: buildConfig emits
    // source keys FROM the registry, so a save under an empty registry would
    // drop every explicit source_<id> off-key and the server's fail-open
    // default would silently re-enable sources the user had turned OFF.
    // Task 601: the FIRST run (tick 0) consumes the module-level prefetch
    // startRegistryFetchTick0() — the same fetch started at bundle execution
    // (parallel with the boot-eyes choreography, whose removal is held until
    // it settles) — so no second network call fires and the spinner gate
    // resolves behind the splash; a RETRY tick re-fetches fresh.
    const registryFetch = (sourcesRetryTick === 0)
      ? startRegistryFetchTick0()
      : fetchResilient("/sources.json", { cache: "no-store" }, { attempts: 4, timeoutMs: 20000 })
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error("registry"))));
    registryFetch
      .then((entries) => {
        if (cancelled) return;
        REGISTRY = (Array.isArray(entries) ? entries : []).map((s) => ({
          id: s.id,
          name: s.label || s.id,
          tags: Array.isArray(s.tags) ? s.tags : [],
          animeOnly: Boolean(s.animeOnly),
          contentTypes: Array.isArray(s.contentTypes) ? s.contentTypes : [],
          key: providerKey(s.id),
        }));
        setSourcesError(false);
        // First visit: everything selected (the addon's fail-open default).
        // Task 144: a SAVED selection predating a newly-added source used to
        // keep the newcomer UNCHECKED (absent key → Boolean() false at
        // render), so every re-save whitelisted the addon WITHOUT it — the
        // addon then filtered that source out of /stream entirely ("Animo is
        // not showing": added at v=130 but the user's stored snapshot was
        // written before it existed). Merge: saved keys keep their explicit
        // value (a deliberate OFF stays OFF); registry keys ABSENT from the
        // saved map default to CHECKED — the addon's own no-key = all-sources
        // fail-open default. Version activation (applyServerConfig) keeps
        // absent=off semantics deliberately (Task 133).
        setSelectedSources((prev) => {
          const defaults = Object.fromEntries(REGISTRY.map((p) => [p.key, true]));
          return prev ? { ...defaults, ...prev } : defaults;
        });
        setSourcesReady(true);
      })
      .catch(() => { if (!cancelled) { setSourcesError(true); setSourcesReady(true); } });
    return () => { cancelled = true; };
  }, [sourcesRetryTick]);

  // Task 201: post-settle baseline rebuild — see pendingBaselineRef above.
  // Runs AFTER applyServerConfig's setStates (and the registry merge effect
  // above) have committed: effects read the committed render's state, so
  // buildConfig() here sees the fully-loaded settings. accountTick is in the
  // deps because accountApplyAuth bumps it on every login/sign-out — that
  // guarantees the effect re-runs even when the applied config happens to
  // equal the pre-login state (deps unchanged). The interim RAW baseline set
  // in loadConfiguration covers the one-commit window; this effect then
  // replaces it with the rebuilt form. saveToAccount/createConfiguration
  // already baseline from buildConfig() output and never set the flag.
  useEffect(() => {
    if (!pendingBaselineRef.current) return;
    if (!sourcesReady || !selectedSources) return;
    pendingBaselineRef.current = false;
    try {
      setSavedBaseline(stableConfigJson(buildConfig()));
    } catch { /* keep the interim baseline */ }
  // Task 387: activeTemplateId joins the deps (buildConfig emits the marker).
  }, [accountTick, sourcesReady, selectedSources, selectedQualities, subtitlesDisabled, subKeys, subPrimaryLangs, subSecondaryLangs, subDual, subTypes, subHi, subPlatform, trEnabled, trProvider, trKeys, trMulti, trProviders, trLearnEnabled, trLearnLangs, trTargets, trCustomUrl, trCustomModel, trModels, disableDirect, qualityLimits, selectedSourceTypes, selectedCodecs, selectedHdr, minBitrateMbps, maxBitrateMbps, keepUnknownBitrate, groupBy, sortBy, providerOrder, maxTimeout, minSizeGb, maxSizeGb, committedFormatter, committedPreviewInput, savedTemplates, localVersions, activatedVersionId, activeTemplateId]); // Task 537: trModels joins the post-settle baseline rebuild (a model pick is a real diff) + Task 541: committedPreviewInput joins (it rides buildConfig too)

  const loadStatus = useCallback(async () => {
    setStatusRefreshing(true);
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      setStatusData(await response.json());
    } catch {
      // keep the last known-good status on the page
    } finally {
      setStatusRefreshing(false);
    }
  }, []);

  // Task 351: runStorageMaintenance (the card's Run VACUUM POST) removed with
  // the Server-storage card — the endpoint is gone too.

  // Task 130: the refresh button must trigger a REAL live re-check of every
  // source — not just re-render cached telemetry. POSTs /api/status/refresh
  // (server starts a fast sequential probe sweep) and keeps polling
  // /api/status every 4s while `sweeping` is true, so statuses update live
  // per source as each probe lands. Spins until the sweep finishes.
  const forceRefreshStatus = useCallback(async () => {
    if (sweepRunning) return;
    setSweepRunning(true);
    try {
      // Task 285 fix (user: reload does nothing): sameOriginApiGuard requires
      // Content-Type application/json on /api POSTs — the bodyless fetch here
      // 415'd, so the ⚡ live re-check silently degraded to a plain refresh.
      const r = await fetch("/api/status/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = await r.json().catch(() => ({}));
      if (body && body.ok) {
        if (statusPollRef.current) window.clearInterval(statusPollRef.current);
        statusPollRef.current = window.setInterval(async () => {
          try {
            const s = await fetch("/api/status", { cache: "no-store" });
            const data = await s.json();
            setStatusData(data);
            if (!data.sweeping) {
              window.clearInterval(statusPollRef.current);
              statusPollRef.current = null;
              setSweepRunning(false);
            }
          } catch { /* transient network blip — keep polling */ }
        }, 4_000);
        return;
      }
    } catch { /* fall through to plain refresh */ }
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      setStatusData(await response.json());
    } catch {}
    setSweepRunning(false);
  }, [sweepRunning]);

  useEffect(() => {
    loadStatus();
    const interval = window.setInterval(loadStatus, 30_000);
    return () => window.clearInterval(interval);
  }, [loadStatus]);

  // r19 audit fix: the SWEEP poll interval (started in loadStatus's refresh
  // branch) was cleared only when the sweep ended — a navigation away mid-
  // sweep left a 4s /api/status poll running on a dead component forever.
  // Clear it on unmount.
  useEffect(() => () => {
    if (statusPollRef.current) { window.clearInterval(statusPollRef.current); statusPollRef.current = null; }
  }, []);

  // Task 285 (user: "fix exact fitting box with page for this status section")
  // + r29 (user: "Fix this status box to full size", img_5192/5193) sized this
  // box by VIEWPORT measurement (innerHeight - top). img_5218 (user: "Fix the
  // status box to show fitting full") broke that model a THIRD time: a
  // viewport guess can never equal the embedded document's real height, so
  // the provider list was cut mid-card or dead space sat under the box.
  // Task 297 = CONTENT sizing: the embed measures its own document and posts
  // {type:"phoenix-status-height"} (status.html postEmbedHeight) on every
  // data pass / resize / font swap; this box grows to exactly that height
  // (+ borders + slack), the full provider list renders, and the OUTER page
  // scrolls — no inner scrollbar, no cut, no dead strip. The r29 full-bleed
  // CSS (edge-to-edge, no radius) is unchanged.
  // Task 466: the keyless-layer probe auto-runs ONCE per session the first
  // time the Subtitles tab opens (one bounded POST — the user sees live
  // up/down chips without pressing anything; Re-check stays manual after).
  const keylessAutoRef = useRef(false);
  useEffect(() => {
    if (activeTab !== "subtitles" || subtitlesDisabled) return;
    if (keylessAutoRef.current) return;
    keylessAutoRef.current = true;
    checkKeylessLayers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, subtitlesDisabled]);
  useEffect(() => {
    if (!statusMounted) return;
    embedTalkedRef.current = false;
    const boxOf = () => document.querySelector(".status-embed-box");
    const embedVisible = () => activeTab === "status";
    const apply = (h) => {
      if (!embedVisible()) return; // Task 471: never size from hidden-phase reflows
      const box = boxOf(); if (!box) return;
      const next = Math.max(420, Math.round(h) + 6); // +2 borders + sub-pixel slack
      if (Math.abs(box.offsetHeight - next) > 1) box.style.height = next + "px";
    };
    const onMsg = (e) => {
      if (e.origin !== window.location.origin) return;
      if (!e.data || e.data.type !== "phoenix-status-height") return;
      embedTalkedRef.current = true;
      apply(e.data.height);
    };
    // Fallback for a cached pre-297 embed (no postMessage channel): same-origin
    // read every few seconds until the channel answers. Measures the embed's
    // .app-shell bottom — NEVER documentElement.scrollHeight (it never goes
    // below the iframe viewport = the box height we set → +6 ratchet loop).
    // Task 471: the nudge also skips while the embed is hidden (a display:none
    // frame's layout is not meaningful); on tab re-entry the frame's own
    // ResizeObserver re-posts the real height within a frame or two.
    const nudge = () => {
      if (embedTalkedRef.current || !embedVisible()) return;
      const fr = boxOf()?.querySelector("iframe");
      try {
        const d = fr?.contentDocument;
        const sh = d && d.querySelector(".app-shell");
        if (sh) apply(sh.getBoundingClientRect().bottom + (d.defaultView?.scrollY || 0));
      } catch { /* not same-origin (never on this deployment) — ignore */ }
    };
    window.addEventListener("message", onMsg);
    const t0 = window.setTimeout(nudge, 600);
    const t1 = window.setTimeout(nudge, 1600);
    const iv = window.setInterval(nudge, 4000);
    window.addEventListener("resize", nudge);
    window.addEventListener("orientationchange", nudge);
    return () => {
      window.removeEventListener("message", onMsg);
      window.clearTimeout(t0); window.clearTimeout(t1); window.clearInterval(iv);
      window.removeEventListener("resize", nudge);
      window.removeEventListener("orientationchange", nudge);
    };
  }, [statusMounted, activeTab]);

  // ── Task 513: the Stream Badge embed joins the STATUS CONTENT-SIZING LAW ──
  // (owner: "this new section is not fully fitted — it's showing this black
  // blank box"). chip/embed-bridge.js measures the chip document's <body> and
  // posts {type:"phoenix-badge-height"} on every real change (ResizeObserver,
  // rAF-coalesced, change-guarded — the Task-297 ratchet lesson); this box
  // grows to exactly that height (+ borders + slack) and the OUTER page
  // scrolls: no inner scrollbar, no viewport-constant guess, no dead strip.
  // The anchor channel (phoenix-badge-anchor) forwards chip's in-page jumps
  // (Task 514: the tab switches Start/Style/Badges/Export, the ✎ editor jump, the + New
  // catalogue jump) because the embed has no internal scroll left. Fallback for a cached
  // pre-bridge embed:
  // same-origin <body> read every few seconds until the channel answers
  // (never documentElement.scrollHeight — the ratchet); hidden-phase reads are
  // skipped, exactly like Status.
  useEffect(() => {
    if (!badgesMounted) return;
    badgesTalkedRef.current = false;
    // Task 521: TWO persistent tool iframes live in the host now (badges + regex) — every
    // chip message is scoped to the iframe that SENT it (e.source), so each box keeps its
    // own content-fitted height and each anchor scrolls inside the right tool.
    const iframeOf = (source) => {
      for (const fr of document.querySelectorAll(".badges-embed-host iframe")) {
        try { if (fr.contentWindow === source) return fr; } catch { /* cross-frame guard */ }
      }
      return null;
    };
    const boxOf = (fr) => fr?.closest(".badges-embed-box") || null;
    const embedVisible = () => activeTab === "streambadges";
    const apply = (h, box) => {
      if (!embedVisible() || !box) return; // Task 471 law: never size from hidden-phase reflows
      const next = Math.max(480, Math.round(h) + 6); // +2 borders + sub-pixel slack
      if (Math.abs(box.offsetHeight - next) > 1) box.style.height = next + "px";
    };
    const onMsg = (e) => {
      if (e.origin !== window.location.origin) return;
      if (!e.data) return;
      if (e.data.type === "phoenix-badge-height") {
        badgesTalkedRef.current = true;
        apply(e.data.height, boxOf(iframeOf(e.source)));
      } else if (e.data.type === "phoenix-badge-tool") {
        // Task 521: the chip's Badges/Regex header switch, forwarded by embed-bridge in the
        // embed (no iframe navigation anymore). Flip the visible tool box and scroll the
        // host's top into view so the switched tool opens at its header — the old in-iframe
        // navigation left the parent's scroll mid-document ("if it opens then i cant go back
        // to badge section").
        const tool = e.data.tool === "regex" ? "regex" : "badges";
        if (badgeToolRef.current === tool) return;
        badgeToolRef.current = tool;
        const host = document.querySelector(".badges-embed-host");
        if (host && embedVisible()) {
          const fr = document.querySelector(".badges-embed-host iframe");
          const abs = fr ? fr.getBoundingClientRect().top + window.scrollY : host.getBoundingClientRect().top + window.scrollY;
          window.scrollTo({ top: Math.max(0, abs - 12), behavior: "smooth" });
        }
        setBadgeTool(tool);
      } else if (e.data.type === "phoenix-badge-state") {
        // Task 515: the embed's UNSAVED pack state — held in the parent's memory
        // only (window.__phoenixBadges.staged), committed by the Save flows
        // (commitBadgePack). A reload without a save discards it — the owner's
        // "doesn't save → reset back" law.
        // Task 555: the chip now actually SENDS this message on every staged write
        // (before, the same-origin shortcut wrote pb.staged silently and the handler was
        // dead code) — and the tick bump makes the Unsaved-changes banner react to
        // badge-only edits (the DB-sync law: badge edits need a Save press to reach the DB).
        try {
          if (typeof e.data.state === "string" && window.__phoenixBadges) {
            window.__phoenixBadges.staged = e.data.state;
            setBadgePackTick((t) => t + 1);
          }
        } catch { /* parent state host gone — ignore */ }
      } else if (e.data.type === "phoenix-badge-anchor" && embedVisible()) {
        const fr = iframeOf(e.source) || document.querySelector(".badges-embed-host iframe");
        if (!fr) return;
        const abs = fr.getBoundingClientRect().top + window.scrollY + (Number(e.data.top) || 0);
        window.scrollTo({ top: Math.max(0, abs - 12), behavior: "smooth" });
      }
    };
    const nudge = () => {
      if (badgesTalkedRef.current || !embedVisible()) return;
      try {
        const d = boxOf(document.querySelector(".badges-embed-box iframe"))?.querySelector("iframe")?.contentDocument;
        if (d && d.body) apply(d.body.getBoundingClientRect().bottom + (d.defaultView?.scrollY || 0), boxOf(document.querySelector(".badges-embed-box iframe")));
      } catch { /* not same-origin (never on this deployment) — ignore */ }
    };
    window.addEventListener("message", onMsg);
    const t0 = window.setTimeout(nudge, 600);
    const t1 = window.setTimeout(nudge, 1600);
    const iv = window.setInterval(nudge, 4000);
    window.addEventListener("resize", nudge);
    window.addEventListener("orientationchange", nudge);
    return () => {
      window.removeEventListener("message", onMsg);
      window.clearTimeout(t0); window.clearTimeout(t1); window.clearInterval(iv);
      window.removeEventListener("resize", nudge);
      window.removeEventListener("orientationchange", nudge);
    };
  }, [badgesMounted, activeTab]);

  // ── Task 513 (owner: "fix the stream fusion to use our own configuration ui
  // themes settings and our ui/ux"): the Chip editor WEARS OUR THEME. This
  // effect reads the dashboard's live computed custom properties — which
  // already fold in BOTH the theme state and the Themes-tab look engine
  // (html[data-look] maps --lk-* onto the base tokens) — and writes them onto
  // the persistent embed's :root (same-origin). chip/style.css consumes only
  // variables (--dim-* cover every formerly hardcoded gray), so one var-set
  // re-skins every surface. The embed's own head script (embed-bridge.js)
  // applies the same tokens BEFORE first paint (no dark flash); this effect
  // keeps it live on every theme/look flip. --ink is our own on-accent ink
  // (#111827, the nav-badge precedent — ≥5.6:1 on both tones' accents).
  useEffect(() => {
    if (!badgesMounted) return;
    // Task 521: the per-document theme body, extracted — BOTH persistent tool pages wear the
    // theme (the badges editor AND the regex builder; a display:none iframe still needs the
    // tokens applied so a tool flip never flashes the default look).
    const applyChipThemeToDoc = (doc) => {
      if (!doc || !doc.documentElement) return;
      const cs = getComputedStyle(document.documentElement);
      const tok = (n) => cs.getPropertyValue(n).trim();
      const set = (k, v) => { if (v) doc.documentElement.style.setProperty(k, v); };
      set("--bg", tok("--bg")); set("--panel", tok("--surface")); set("--panel2", tok("--surface-2"));
      set("--line", tok("--line")); set("--line2", tok("--line-strong"));
      set("--text", tok("--text")); set("--mut", tok("--subtle"));
      // Task 567: --ink prefers the look engine's OWN on-accent ink (--lk-on) — the old
      // hard-coded #111827 re-broke the Task-541 dark-accent contrast fix on EVERY parent
      // re-push (theme/look flips re-run this effect, overwriting the embed-bridge's
      // computed ink with the light-accent bytes). Plain themes have no --lk-on and keep
      // the old fallback byte-for-byte.
      set("--white", tok("--accent")); set("--ink", tok("--lk-on") || "#111827");
      set("--dim-a", tok("--subtle")); set("--dim-b", tok("--subtle")); set("--dim-c", "#111827");
      set("--dim-d", tok("--subtle")); set("--dim-e", tok("--subtle")); set("--dim-f", tok("--muted"));
      // Task 516 (owner: "Also make it work all the themes options and settings in stream badge
      // section, also make it work for corner roundness for outer box"): the REST of the Themes
      // engine rides the same bridge — corner roundness (--lk-radius → the chip's OUTER-box
      // radius law; the badge artwork keeps its own corner law chip-side), text size, spacing,
      // animation speed and the theme canvas (incl. custom gradients). The chip's stylesheet
      // defaults reproduce the old bytes, so a missed forward changes nothing.
      set("--boxR", tok("--lk-radius")); set("--chipFs", tok("--lk-fs"));
      set("--chipPadV", tok("--lk-pad")); set("--chipGap", tok("--lk-gap"));
      set("--chipSpd", tok("--lk-anim-spd"));
      set("--chipBgC", tok("--lk-bgc")); set("--chipBgI", tok("--lk-bgimg"));
      // Task 567 (owner: "all themes/looks/styles/background/colors/cornerroundness/and every
      // settings from themes sections setting … Also fix valid and invalid status tags color"):
      // the LAST missing look tokens — the readability veil, the aurora slider + its accent-2
      // orb, the look-corrected accent-as-text ink (the themed Valid-chip law) and the theme
      // danger (the themed Invalid-chip law). Empty outside a look → chip defaults stay.
      set("--chipBgScrim", tok("--lk-bgscrim"));
      set("--chipAur", tok("--lk-aur")); set("--chipA2", tok("--lk-accent-2"));
      set("--accentInk", tok("--accent-ink")); set("--bad", tok("--danger"));
      const bodyFont = getComputedStyle(document.body).fontFamily;
      if (bodyFont) doc.documentElement.style.setProperty("--sans", bodyFont);
      // Task 516: surface style / motion / hover glow ride the SAME data-attributes the
      // dashboard's own look CSS keys on — the chip stylesheet mirrors those selectors.
      const de = document.documentElement, chipDe = doc.documentElement;
      chipDe.dataset.look = de.dataset.look || "on";
      if (de.dataset.lookSurf) chipDe.dataset.lookSurf = de.dataset.lookSurf; else delete chipDe.dataset.lookSurf;
      if (de.dataset.lookAnim) chipDe.dataset.lookAnim = de.dataset.lookAnim; else delete chipDe.dataset.lookAnim;
      if (de.dataset.lookGlow) chipDe.dataset.lookGlow = de.dataset.lookGlow; else delete chipDe.dataset.lookGlow;
      // Task 567: the aurora + scrim attributes and the theme TONE ride too (the scrim's
      // light-tone halo law keys on [data-theme="light"]; the aurora layer displays on
      // [data-look-aur="on"]).
      if (de.dataset.lookAur) chipDe.dataset.lookAur = de.dataset.lookAur; else delete chipDe.dataset.lookAur;
      if (de.dataset.lookScrim) chipDe.dataset.lookScrim = de.dataset.lookScrim; else delete chipDe.dataset.lookScrim;
      if (de.dataset.theme) chipDe.dataset.theme = de.dataset.theme; else delete chipDe.dataset.theme;
      // Task 567 belt: the aurora orb layer exists exactly once (embed-bridge boot normally
      // created it; a pre-bridge embed doc gets it here). Display is attribute-gated in CSS.
      try {
        if (!doc.querySelector(".look-aur") && doc.body) {
          const aur = doc.createElement("div");
          aur.className = "look-aur"; aur.setAttribute("aria-hidden", "true");
          for (let i = 0; i < 3; i++) aur.appendChild(doc.createElement("i"));
          doc.body.appendChild(aur);
        }
      } catch { /* detached doc — the bridge owns it */ }
    };
    const applyChipTheme = () => {
      for (const fr of document.querySelectorAll(".badges-embed-host iframe")) {
        try { applyChipThemeToDoc(fr.contentDocument); } catch { /* cross-frame guard */ }
      }
    };
    applyChipTheme();
    const t1 = window.setTimeout(applyChipTheme, 400);
    const t2 = window.setTimeout(applyChipTheme, 1600);
    const t3 = window.setTimeout(applyChipTheme, 3200);
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); window.clearTimeout(t3); };
  }, [badgesMounted, theme, look, activeTab]);

  // ── Task 516: the Stream Badge token-remember RPC ──────────────────────
  // The chip NEVER learns the account UUID/password: it posts {type:"phoenix-badge-token",
  // id, action: save|status|forget, token?, gistId?, login?} and THIS parent performs the
  // authenticated /api/account/gist-token call with the logged-in session, replying
  // {id, res} to e.source. The server stores ONLY a salted hash of the token — the exact
  // 49-byte salted+peppered digest the account password uses (userStore.cjs) — plus a 4-char
  // fingerprint and the gist bookkeeping. The token itself is never persisted anywhere
  // (owner: "Make sure users github gits tokens are safely store in the server with extremely
  // less storage with hash. Make sure don't save it as a plain text. Do same like you store
  // the passwords. But make sure it works quickly and faster without latency and slow.").
  // Signed out (or standalone chip) the reply is {error:"no-account"} and the chip hides the
  // remember option's status line — no server identity, no storage.
  useEffect(() => {
    if (!badgesMounted) return;
    let alive = true;
    const onTokMsg = async (e) => {
      if (e.origin !== window.location.origin) return;
      if (!e.data || e.data.type !== "phoenix-badge-token" || !e.data.id) return;
      let res;
      try {
        if (!accountRef.current?.uuid || !account.password) res = { error: "no-account" };
        else {
          const body = { uuid: accountRef.current.uuid, password: account.password, addonPassword: accountAddonPassword || undefined, action: e.data.action };
          if (e.data.action === "save") {
            body.token = String(e.data.token || "");
            if (e.data.gistId) body.gistId = String(e.data.gistId);
            if (e.data.login) body.login = String(e.data.login);
          }
          const r = await fetch("/api/account/gist-token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
          const j = await r.json().catch(() => ({}));
          res = r.ok ? j : { error: j.error || ("HTTP " + r.status) };
        }
      } catch { res = { error: "network" }; }
      if (!alive) return;
      try { e.source?.postMessage?.({ type: "phoenix-badge-token", id: e.data.id, res }, window.location.origin); } catch { /* frame gone */ }
    };
    window.addEventListener("message", onTokMsg);
    return () => { alive = false; window.removeEventListener("message", onTokMsg); };
  }, [badgesMounted, account.password, accountAddonPassword]);

  // Task 516: when the session changes (login / sign-out) the already-booted chip learns the
  // new remembered-state with one push (the chip re-asks through the RPC above).
  // Task 521: BOTH persistent tool pages get the push.
  useEffect(() => {
    if (!badgesMounted) return;
    for (const fr of document.querySelectorAll(".badges-embed-host iframe")) {
      try { fr?.contentWindow?.postMessage({ type: "phoenix-badge-token-status" }, window.location.origin); } catch { /* frame not ready */ }
    }
  }, [badgesMounted, account.password, accountAddonPassword]);

  // Task 471 prewarm: ~3s after the dashboard mounts (consent gate included —
  // hooks run regardless of the gate's early return), the persistent embed
  // loads hidden, so even the FIRST Status open of a session is instant. The
  // cost is one no-store HTML fetch + the embed's own 30s /api/status cadence
  // — the same load the page already makes whenever Status is open.
  // Task 512 (owner: Stream Badge must load faster — no latency): the Badge
  // embed prewarms IMMEDIATELY (timeout 0 — mount at the first tick, hidden)
  // instead of waiting 3s, so the editor's assets are already in flight when
  // the tab is pressed. The Status prewarm timing is untouched.
  useEffect(() => {
    const t = window.setTimeout(() => setStatusMounted(true), 3000);
    const tb = window.setTimeout(() => setBadgesMounted(true), 0);
    return () => { window.clearTimeout(t); window.clearTimeout(tb); };
  }, []);

  // ── theme ──
  // r30: memory-only — the dataset/meta effect stays and the LOOK mirror is
  // never written. Task 471 restores ONE narrow write: the phoenix-theme
  // bridge key. The r14 embed contract has status.html listen for same-origin
  // "storage" events on that key to re-theme the dashboard's Status embed
  // live ("the dashboard's theme toggle re-themes the embed WITHOUT a
  // reload") — but r30 removed the parent's write, silently killing the
  // channel AND forcing the old src-rebuild embed reload on every flip. With
  // the persistent embed (frozen src) the write is again the only live path:
  // a theme flip now re-themes the embed in place, no reload, no white.
  // try/catch parity: storage can be blocked (Task 396 class).
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#101114" : "#f4f6fa");
    try { localStorage.setItem("phoenix-theme", theme); } catch { /* blocked storage — embed sync degrades to per-load ?theme= */ }
  }, [theme]);

  // ── r24 THEMES: apply the look to the DOM on every change ──
  // The look engine owns the CSS custom properties; the dashboard's own
  // theme state stays the BASE (look.theme null → the stock palette exactly).
  // r30: the localStorage mirror write is GONE — the look lives in memory
  // until Save (config.look) or login (applyServerConfig) makes it durable.
  useEffect(() => {
    applyLookToDom(look, theme);
  }, [look, theme]);

  // Task 366 (user img_5280: "auto follows your device … even if i put my
  // device on light mode its showing dark mode"): with look.theme = "auto"
  // the glacier/oled resolution happens INSIDE applyLookToDom at apply time,
  // and this effect only re-ran on look/theme state changes — flipping the
  // OS light/dark after picking Auto left the page on the stale resolution.
  // One persistent prefers-color-scheme listener re-applies through the SAME
  // applyLookToDom path (identical publish order, no extra code paths) while
  // auto is active; it sleeps otherwise. Legacy addListener covers old
  // Safari; the effect is mount-once so no listener churn on repaints.
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onSchemeFlip = () => {
      if (lookDynRef.current.theme === "auto") applyLookToDom(lookDynRef.current, themeDynRef.current);
    };
    if (mq.addEventListener) mq.addEventListener("change", onSchemeFlip);
    else if (mq.addListener) mq.addListener(onSchemeFlip);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", onSchemeFlip);
      else if (mq.removeListener) mq.removeListener(onSchemeFlip);
    };
  }, []);

  // ── HOVER GLOW RUNTIME (what remains of the r27 engine) ────────────────
  // Task 472 (user order: "Remove 3D tilt permanently and completely from our
  // configuration ui and our codes and files. Don't keep unused codes and
  // files, remove if you find any, before that if there is any references or
  // anything, make sure don't break while removing any unused files and
  // codes. Verify first before removing."): the r27 TILT engine is GONE end
  // to end — pointer/device targets, the calibrated gyro path
  // (createGyroCalibrator, deviceorientation/absolute/devicemotion + the
  // __phxGyro permission bus), the damped rAF transform loop, the card-rect
  // registry with its MutationObserver + heartbeat, the Themes toggle, the
  // "Tilt degrees" dial, TiltStatusRow and the look.tilt/tiltDeg keys (old
  // saved configs simply drop them in parseLookConfig; stored snapshots keep
  // their bytes). The engine's per-frame transform writes were ALSO the
  // measured iOS rasterization starver behind the fast-scroll voids (Task
  // 471 ③; the 1.9.262 device path kept waking the loop on every hand
  // movement while scrolling — the owner's "still same" report): with tilt
  // gone no card ever receives an inline transform or will-change again, and
  // scrolling can never wake a frame loop on any section.
  // What the block still uniquely powers and the user KEPT: the HOVER GLOW
  // radial. One passive pointermove listener writes --mx/--my on the card
  // under the pointer (the CSS paints the radial at that point, gated
  // strictly on data-look-glow="on"); Task 471 semantics preserved —
  // mouse/pen AND a touch finger move the radial, :hover/:active light it.
  // No rect cache, no rAF loop, no observers: zero listeners while the
  // toggle is off, one fresh getBoundingClientRect per event while on.
  useEffect(() => {
    if (!look.glow) return;
    const onMove = (e) => {
      const k = e.target && e.target.closest ? e.target.closest(".section, .summary-panel, .kpi-card") : null;
      if (!k) return;
      const r = k.getBoundingClientRect();
      k.style.setProperty("--mx", Math.round(e.clientX - r.left) + "px");
      k.style.setProperty("--my", Math.round(e.clientY - r.top) + "px");
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => document.removeEventListener("pointermove", onMove);
  }, [look.glow]);

  // ── formatter preview (Task 374: INSTANT — the SAME engine ships to the
  // browser as public/formatter-engine.js and renders locally in ~1ms; the
  // server endpoint stays as the fallback for blocked/legacy loads). The old
  // 400ms debounce + network round-trip was the whole story behind the
  // "Rendering preview…" lingering for seconds on phones and the scenario
  // card lagging behind its dropdown — every keystroke/switch paid one
  // mobile RTT to Render before the card could change.
  function renderPreviewLocal(name, description, samples) {
    const engine = window.PhoenixFormatterEngine;
    if (!engine) return null;
    try {
      return engine.renderTemplates(name, description, samples);
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  }
  async function runFormatterPreview(name, description) {
    // Task 102: empty templates still render — the sample cards go through
    // the native builder (local bundle AND server path both do this) so the
    // Default preset previews the real pre-UI format instead of going blank.
    const seq = ++formatterPreviewSeqRef.current;
    const previewKey = `${name}\u0000${description}`;
    // Fast path: the shipped engine renders the editor sample set locally —
    // no network, byte-identical to the endpoint (task374 differential).
    const local = renderPreviewLocal(name, description, window.PhoenixFormatterEngine?.FORMATTER_SAMPLES);
    if (local) {
      if (seq !== formatterPreviewSeqRef.current) return; // a newer render owns the card
      formatterPreviewKeyRef.current = local.ok ? previewKey : null;
      setFormatterPreview(local.ok ? local : `Error: ${local.error || "preview failed"}`);
      setFormatterPreviewLoading(false);
      return;
    }
    // Fallback: bundle not loaded (still loading or blocked) — the exact
    // pre-374 server path. If the bundle is merely LOADING, it wins the race
    // for future renders; this request still completes honestly.
    // Task 375 (hunt P3): re-arm the load — a transient mount-time failure
    // (network blip) used to pin the whole session to the server fallback.
    // Task 381 (backlog: "Rendering preview…" lingering for seconds on
    // phones): the engine landing MID-FLIGHT used to be ignored — the card
    // waited the FULL server RTT (a Render cold start = tens of seconds) for
    // a render the ~1ms in-browser engine could have produced, and a failed
    // request painted "Error: preview failed" beside a perfectly good
    // engine (probe: eng=1 mid=0 err=1). The engine retry now RACES the
    // server round-trip: whichever renders first owns the card (the seq
    // guard adjudicates), so a bundle that lands mid-flight renders locally
    // immediately; a blocked/failed bundle leaves the server path — and its
    // honest error — exactly as it was.
    const engineRace = loadFormatterEngine().then(
      (e) => (e && window.PhoenixFormatterEngine ? "engine" : "never"),
      () => "never",
    );
    const serverRender = (async () => {
      try {
        // Task 384: the editor pair rides the gzip transport (an unlimited-
        // template pair is exactly the multi-MB upload that timed out on
        // mobile and made the fallback render look broken).
        const previewReq = await buildJsonRequest(JSON.stringify({ name, description }));
        const response = await fetch("/api/formatter-preview", {
          method: "POST",
          headers: previewReq.headers,
          body: previewReq.body,
        });
        return await response.json().catch(() => ({}));
      } catch {
        return null; // network failure — surfaced below exactly as before
      }
    })();
    const winner = await Promise.race([engineRace, serverRender.then(() => "server")]);
    if (winner === "engine" && seq === formatterPreviewSeqRef.current) {
      const midFlight = renderPreviewLocal(name, description, window.PhoenixFormatterEngine?.FORMATTER_SAMPLES);
      if (midFlight) {
        formatterPreviewKeyRef.current = midFlight.ok ? previewKey : null;
        setFormatterPreview(midFlight.ok ? midFlight : `Error: ${midFlight.error || "preview failed"}`);
        setFormatterPreviewLoading(false);
        return;
      }
    }
    const result = await serverRender;
    if (seq !== formatterPreviewSeqRef.current) return; // a newer request owns the card
    if (!result) {
      formatterPreviewKeyRef.current = null;
      setFormatterPreview("Error: preview failed");
      setFormatterPreviewLoading(false);
      return;
    }
    formatterPreviewKeyRef.current = result.ok ? previewKey : null;
    setFormatterPreview(result.ok ? result : `Error: ${result.error || "preview failed"}`);
    setFormatterPreviewLoading(false);
  }
  function scheduleFormatterPreview(overrides) {
    const name = overrides?.name ?? formatterName;
    const description = overrides?.description ?? formatterDescription;
    // Task 230: identical input that already rendered → no request, no
    // loading flash (typing pauses and re-applied presets stay instant).
    // Task 375 (hunt P2): also clear the loading flag here — on the fallback
    // path a sub-400ms flip-flop between two saved formats could otherwise
    // leave "Rendering preview…" stuck beside the already-rendered card.
    if (formatterPreviewKeyRef.current === `${name}\u0000${description}` && formatterPreview != null) {
      setFormatterPreviewLoading(false);
      return;
    }
    // Task 374: the loading label is HONEST now — it only shows while the
    // engine bundle has not loaded yet (first visit or blocked script). Once
    // loaded, renders are synchronous-fast and never flash the label.
    if (!window.PhoenixFormatterEngine) setFormatterPreviewLoading(true);
    if (formatterPreviewTimerRef.current) clearTimeout(formatterPreviewTimerRef.current);
    // 80ms coalesces keystrokes into one render without being perceptible;
    // the server fallback keeps the old 400ms cadence (rate-limit friendly).
    const debounce = window.PhoenixFormatterEngine ? 80 : 400;
    formatterPreviewTimerRef.current = setTimeout(() => runFormatterPreview(name, description), debounce);
  }
  useEffect(() => {
    scheduleFormatterPreview();
    scheduleScenarioPreview();
    return () => { if (formatterPreviewTimerRef.current) clearTimeout(formatterPreviewTimerRef.current); };
  }, [formatterName, formatterDescription]);
  // Preview-input edits (and switching scenarios) refresh the scenario card.
  // Task 377: scenario switches and Reset already rendered the card inside
  // their own commit (renderScenarioCardSync) — the skip flag makes this
  // effect stand down so NO debounced second commit lands in the window where
  // the next tap opens the iOS picker. The same pass re-syncs the uncontrolled
  // selects ONLY when state and DOM disagree (Reset / scenario swap / invalid
  // id) — a committed pick leaves DOM===state, so the live nodes are never
  // written while the user drives them.
  useEffect(() => {
    if (scenarioSyncSkipRef.current) {
      scenarioSyncSkipRef.current = false;
    } else {
      scheduleScenarioPreview();
    }
    const topNode = previewScenarioSelectRef.current;
    if (topNode && topNode.value !== previewInput.scenario) topNode.value = previewInput.scenario;
    for (const [refKey, gridRef] of scenarioGridSelectRefsRef.current) {
      const node = gridRef.current;
      if (!node) continue;
      const sep = refKey.indexOf("\u0000");
      const expected = String(fieldGetter(refKey.slice(0, sep), refKey.slice(sep + 1)) ?? "");
      if (node.value !== expected) node.value = expected;
    }
    return () => { if (scenarioPreviewTimerRef.current) clearTimeout(scenarioPreviewTimerRef.current); };
  }, [previewInput]);
  useEffect(() => {
    if (formatterUiTab === "preview") scheduleScenarioPreview();
  }, [formatterUiTab]);

  // Task 103: the Default preset is the addon's own previous format — its
  // template text is the pass-through pair ({stream.provider} /
  // {stream.fullTitle}) which the resolver renders from the REAL native
  // builders, byte-exact with the pre-UI look.
  function handleUseDefaultFormatter() {
    logChange("Format reset to default"); // r25 Recent changes
    setFormatterName(DEFAULT_FORMATTER_TEMPLATES.name);
    setFormatterDescription(DEFAULT_FORMATTER_TEMPLATES.description);
    setCommittedFormatter({ name: DEFAULT_FORMATTER_TEMPLATES.name, description: DEFAULT_FORMATTER_TEMPLATES.description }); // Task 170: Default IS a press — it applies
    setFormatterPreset("default");
    setActiveTemplateId(null);
    rememberEditingSaved(null); // Task 169: the built-in format owns the editor now, no saved format does
    setEditorBaseline({ name: DEFAULT_FORMATTER_TEMPLATES.name, description: DEFAULT_FORMATTER_TEMPLATES.description });
    setFormatterPreview(null);
    scheduleFormatterPreview({ name: DEFAULT_FORMATTER_TEMPLATES.name, description: DEFAULT_FORMATTER_TEMPLATES.description });
  }

  function applyFormatterPreset(presetKey) {
    const preset = FORMATTER_PRESETS[presetKey];
    if (!preset) return;
    logChange(`Format preset: ${preset.label || presetKey}`); // r25 Recent changes
    setFormatterName(preset.name);
    setFormatterDescription(preset.description);
    setCommittedFormatter({ name: preset.name, description: preset.description }); // Task 170: a preset chip IS a press — it applies
    setFormatterPreset(presetKey);
    setActiveTemplateId(null);
    rememberEditingSaved(null); // Task 169: preset chips never offer in-place saves — only saved formats do
    setEditorBaseline({ name: preset.name, description: preset.description });
    scheduleFormatterPreview({ name: preset.name, description: preset.description });
  }

  // Task 386: honest format validation for every create/import path. The
  // SAME real engine that renders the cards (the shipped bundle's
  // validateTemplate; /api/formatter-normalize as the engine-absent
  // fallback) decides validity — a format carrying real invalid tokens
  // reports INVALID at import/create time ("don't show working if it's
  // invalid"), and an ENGINE-INTERNAL failure is NEVER reported as an
  // invalid template (that would be a false claim about the user's bytes —
  // the exact bug class the Task-225 {stream.server} injector created).
  // Returns { validated, diagnostics } — validated=false means "validation
  // unavailable", never "invalid".
  async function formatterTemplateDiagnostics(name, description) {
    const engine = window.PhoenixFormatterEngine;
    if (engine && typeof engine.validateTemplate === "function") {
      try {
        const diagnostics = [];
        for (const d of (engine.validateTemplate(String(name || "")) || [])) diagnostics.push({ template: "name", message: String(d?.message || d) });
        for (const d of (engine.validateTemplate(String(description || "")) || [])) diagnostics.push({ template: "description", message: String(d?.message || d) });
        return { validated: true, diagnostics };
      } catch {
        return { validated: false, diagnostics: null }; // engine bug — never claim invalid
      }
    }
    try {
      const previewReq = await buildJsonRequest(JSON.stringify({ name: String(name || ""), description: String(description || "") }));
      const response = await fetch("/api/formatter-normalize", { method: "POST", headers: previewReq.headers, body: previewReq.body });
      const data = await response.json().catch(() => ({}));
      if (data && data.ok) {
        return {
          validated: true,
          diagnostics: (Array.isArray(data.diagnostics) ? data.diagnostics : []).map((d) => ({ template: d.template === "description" ? "description" : "name", message: String(d?.message || d) })),
        };
      }
      return { validated: false, diagnostics: null };
    } catch {
      return { validated: false, diagnostics: null };
    }
  }
  function formatInvalidDiagnostics(diagnostics, total) {
    const shown = diagnostics.slice(0, 3).map((d) => `${d.template}: ${d.message}`).join(" · ");
    const more = total > 3 ? ` …+${total - 3} more` : "";
    return `${total} problem${total === 1 ? "" : "s"} — ${shown}${more}`;
  }
  // Task 136: Import in the Editor — a REAL file pick from the phone/computer.
  // Task 203: editor import is APPLY-ONLY. The first usable format lands in
  // the editor and goes live for streams, but the Saved library is NOT
  // touched — only the editor's Save tool (naming dialog) adds it there.
  // Importing from the Saved tab keeps its own auto-add path. Shapes:
  // {name,description}, {templates:[…]}, [{…},…], several files at once.
  async function importFormatterFiles(e) {
    const files = Array.from(e.target?.files || []);
    e.target.value = ""; // allow re-picking the same file
    if (!files.length) return;
    const readText = (file) => new Promise((resolve, reject) => {
      if (typeof file.text === "function") { file.text().then(resolve, reject); return; }
      const reader = new FileReader(); // older iOS Safari fallback
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("read failed"));
      reader.readAsText(file);
    });
    const imported = [];
    const errors = [];
    for (const file of files) {
      const base = (file.name || "Imported formatter").replace(/\.(json|txt)$/i, "").trim() || "Imported formatter";
      try {
        const parsed = JSON.parse(await readText(file));
        const res = templatesFromFormatterJson(parsed, base);
        if (res.error) { errors.push(`${file.name}: ${res.error}`); continue; }
        imported.push({ base, templates: res.templates });
      } catch {
        errors.push(`${file.name}: not valid JSON`);
      }
    }
    if (!imported.length) {
      setFormatterImportOk(false);
      setFormatterImportMsg(errors.join(" · ") || "Nothing usable in that file.");
      return;
    }
    const applied = imported[0].templates[0];
    setFormatterName(applied.name);
    setFormatterDescription(applied.description);
    setCommittedFormatter({ name: applied.name, description: applied.description }); // Task 170: import-apply IS a press — it applies
    setFormatterPreset(null);
    setActiveTemplateId(null); // Task 203: not a saved-library row — nothing is selected in Saved
    rememberEditingSaved(null); // Task 203: not a saved entry — Save goes through the naming dialog
    setEditorBaseline({ name: applied.name, description: applied.description });
    scheduleFormatterPreview({ name: applied.name, description: applied.description });
    const count = imported.reduce((n, r) => n + r.templates.length, 0);
    const failed = errors.length ? ` (${errors.length} file${errors.length === 1 ? "" : "s"} failed)` : "";
    setFormatterImportOk(true);
    setFormatterImportMsg(`Imported ${count} format${count === 1 ? "" : "s"} from ${imported.length} file${imported.length === 1 ? "" : "s"}${failed} — applied "${applied.label}". Press Save to add them to Saved formats.`);
    // Task 386: honest validity verdict on the applied pair — real invalid
    // tokens say INVALID right here at import time (never "working"), and
    // engine trouble claims nothing either way. Task 387: seq-guarded.
    const importVerdictSeq = ++formatterVerdictSeqRef.current;
    formatterTemplateDiagnostics(applied.name, applied.description).then((verdict) => {
      if (importVerdictSeq !== formatterVerdictSeqRef.current) return;
      if (!verdict.validated) return; // validation unavailable — no claim
      if (verdict.diagnostics.length) {
        setFormatterImportOk(false);
        setFormatterImportMsg(`Imported "${applied.label}" — INVALID format: ${formatInvalidDiagnostics(verdict.diagnostics, verdict.diagnostics.length)}. Fix the templates before saving.`);
      }
    });
  }
  // Task 103: editor Export — same file shape the reference page writes
  // (pretty-printed { name, description } as formatter.json).
  // Task 213: the download name carries a timestamp (formatter-<ts>.json) —
  // repeated exports overwrote one "formatter.json" in the Downloads folder
  // and a STALE earlier download kept being re-opened (the reported "export
  // drops {addon.name}" could never reproduce on the wire: the exported
  // bytes are the raw editor state, verified live). A unique name makes the
  // fresh file unmissable. Import accepts any file name — shape is what
  // matters, unchanged.
  // Task 382/387: the pair exports AS-IS (raw editor state) — the Task-369
  // normalize-before-download step is RETIRED (the route is validate-only
  // since Task 382; the rewrite law it served is gone) and the download is
  // synchronous so the tap can never die inside a network await.
  function exportFormatterFile() {
    downloadCrossAddonFormat(
      { name: formatterName, description: formatterDescription },
      "formatter",
      "Exported formatter.json — ready to import into AIOStreams and friends."
    );
  }
  // Task 369: shared cross-addon export downloader — RETIRED NETWORK PATH.
  // Task 387 (user: "export option tools doesn't work time to time, sometime
  // have to press more than 5-6 times to export the saved formats"): this
  // used to await a /api/formatter-normalize round-trip BEFORE the anchor
  // click — but Task 382 made that route validate-ONLY (it returns the SAME
  // bytes; the cross-addon rewrite it once performed is gone), and an await
  // BREAKS the user-gesture call stack iOS Safari requires for programmatic
  // downloads: after the network RTT (a Render cold start = tens of seconds,
  // or a 15/min rate-limit window) the tap was dead and every press died in
  // the fetch. The download is now SYNCHRONOUS — the raw pair goes into the
  // blob inside the gesture, the network is out of the path entirely — and
  // the honest validity verdict rides AFTER as a non-blocking message update
  // (an invalid format's export says so, per the Task-386 truth law;
  // validation can never delay or break the download again).
  function downloadCrossAddonFormat(data, fileLabel, doneMsg) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${fileLabel}-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setTemplateLibraryMsg(doneMsg);
    // Task 387 (P3 hunt): the Editor tab renders formatterImportMsg, not the
    // Saved-tab banner — export feedback must land on BOTH surfaces or the
    // Editor export (and its INVALID verdict) is invisible.
    setFormatterImportOk(true);
    setFormatterImportMsg(doneMsg);
    const verdictSeq = ++formatterVerdictSeqRef.current;
    formatterTemplateDiagnostics(data.name, data.description).then((verdict) => {
      if (verdictSeq !== formatterVerdictSeqRef.current) return; // a newer action owns the banners
      if (!verdict.validated) return; // validation unavailable — no claim
      if (verdict.diagnostics.length) {
        const msg = `Exported — but the format is INVALID: ${formatInvalidDiagnostics(verdict.diagnostics, verdict.diagnostics.length)}`;
        setTemplateLibraryMsg(msg);
        setFormatterImportOk(false);
        setFormatterImportMsg(msg);
      }
    });
  }

  // ── Task 100: saved-template library (no limit) ──
  // Task 198: no localStorage boot — the library starts EMPTY every page.
  // Only the editor's applied-baseline initialization remains.
  useEffect(() => {
    // Task 107: the boot pair is the initial "applied" baseline — the
    // Modified pill only lights up once the user actually diverges.
    setEditorBaseline({ name: formatterName, description: formatterDescription });
  }, []);
  function persistTemplates(list) {
    // Task 198: memory-only — the library reaches the server through the
    // saved config (buildConfig embeds it) on the next Save press.
    setSavedTemplates(list);
  }
  // Task 109: no bulk-export button — Export moved into each saved row
  // (⤓ beside ✎), one file per format.
  // Task 368 (user img_5284/5285/5286): the old saved-row export wrapped the
  // pair in OUR PhoeniX envelope ({app, kind, version, templates:[…]}) — and
  // every OTHER formatter consumer rejected that file on import:
  //   • AIOStreams (+ every fork/instance) handleImport:
  //       `typeof data.name === 'string' && typeof data.description === 'string'`
  //       else toast "Invalid formatter format"
  //   • duck-tools quackstart upload:
  //       `if (!def.name || !def.description) throw "Missing name or description"`
  // Both read ONLY top-level name/description, and the community lingua
  // franca is the bare pair AIOStreams' own export writes. The saved-row
  // export now writes exactly that editor-grade envelope (same shape the
  // Editor's Export JSON has written since Task 103) — byte-shape like the
  // working formatter.json the owner shared. PhoeniX→PhoeniX round-trip is
  // untouched: our import parses the bare pair (Task 136 shape ① / Saved-tab
  // normalizeTemplateEntry), and the download NAME still carries the label.
  function exportTemplateFile(id) {
    const entry = savedTemplates.find((t) => t.id === id);
    if (!entry) return;
    // Task 382/387: the raw saved pair IS the export — the old cross-addon
    // normalisation rewrite is retired (Task 382 law: any template that works
    // in AIOStreams works here byte-identically, no rewriting), and the
    // download is synchronous/gesture-safe (no network on the click path).
    const safe = (entry.label || "format").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "format";
    downloadCrossAddonFormat(
      { name: entry.name, description: entry.description },
      `phoenix-format-${safe}`,
      `Exported "${entry.label}" — ready to import into AIOStreams and friends.`
    );
  }
  // Task 107: Save beside Export JSON — opens the naming dialog for the
  // CURRENT editor templates. One flow for saving: tap Save → name it →
  // the format is stored, applied, and shown selected in the Saved tab.
  function openSaveDialog() {
    if (!formatterName.trim() && !formatterDescription.trim()) {
      setTemplateLibraryMsg("Nothing to save — both templates are empty.");
      return;
    }
    setRenameDialogId(null);
    setSaveDialogName("");
    setSaveDialogError("");
    setSaveDialogOpen(true);
  }
  // Task 108: rename a saved format in place — same dialog, prefilled with
  // the entry's current name; the templates themselves are untouched.
  function openRenameDialog(id) {
    const entry = savedTemplates.find((t) => t.id === id);
    if (!entry) return;
    setRenameDialogId(id);
    setSaveDialogName(entry.label);
    setSaveDialogError("");
    setSaveDialogOpen(true);
  }
  // Task 108: reorder saved formats — moves an entry one slot left/right
  // (the Saved list renders in array order). Ids and the applied selection
  // are untouched, so an applied format stays applied after a move.
  function moveTemplate(id, dir) {
    const index = savedTemplates.findIndex((t) => t.id === id);
    const target = index + dir;
    if (index < 0 || target < 0 || target >= savedTemplates.length) return;
    const list = [...savedTemplates];
    [list[index], list[target]] = [list[target], list[index]];
    persistTemplates(list);
  }
  function confirmSaveDialog() {
    const label = saveDialogName.trim();
    if (!label) {
      setSaveDialogError("Give this format a name first.");
      saveDialogInputRef.current?.focus();
      return;
    }
    if (renameDialogId) {
      const entry = savedTemplates.find((t) => t.id === renameDialogId);
      if (entry) {
        persistTemplates(savedTemplates.map((t) => (t.id === renameDialogId ? { ...t, label } : t)));
        setTemplateLibraryMsg(`Renamed "${entry.label}" to "${label}".`);
        logChange(`Renamed format to "${label}"`); // r25 Recent changes
      }
      setRenameDialogId(null);
      setSaveDialogOpen(false);
      return;
    }
    const entry = {
      // Task 383: commit side is UNCAPPED like sanitizeLibraries (unlimited
      // templates; the durable compressed gate is the only size boundary).
      id: `t${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
      label, name: formatterName, description: formatterDescription,
      savedAt: new Date().toISOString(),
    };
    persistTemplates([...savedTemplates, entry]);
    setActiveTemplateId(entry.id);
    rememberEditingSaved(entry.id); // Task 169: the new entry owns the editor — later edits offer to update it in place
    // Task 149: the saved pair IS the editor's current pair — after saving,
    // the editor matches the applied baseline again.
    setEditorBaseline({ name: formatterName, description: formatterDescription });
    setCommittedFormatter({ name: formatterName, description: formatterDescription }); // Task 170: Save-new IS the press that makes this pair live
    setSaveDialogOpen(false);
    setFormatterUiTab("saved");
    logChange(`Saved format "${label}"`); // r25 Recent changes
    setTemplateLibraryMsg(`Saved "${label}" — applied and selected in your saved formats.`);
    // Task 386: honest validity verdict on the created format — real invalid
    // tokens mark the save INVALID in both banners (never a silent "working").
    // Task 387: seq-guarded.
    const saveVerdictSeq = ++formatterVerdictSeqRef.current;
    formatterTemplateDiagnostics(formatterName, formatterDescription).then((verdict) => {
      if (saveVerdictSeq !== formatterVerdictSeqRef.current) return;
      if (!verdict.validated) return; // validation unavailable — no claim
      if (verdict.diagnostics.length) {
        const invalidMsg = `Saved "${label}" — INVALID format: ${formatInvalidDiagnostics(verdict.diagnostics, verdict.diagnostics.length)}`;
        setFormatterImportOk(false);
        setFormatterImportMsg(invalidMsg);
        setTemplateLibraryMsg(invalidMsg);
      }
    });
  }
  // Task 169: "Save modified" — the editor pair was loaded from a saved
  // format and edited, so Save writes the modified pair back into THAT
  // actual saved format (id and label untouched, templates + savedAt
  // refreshed) instead of minting a new entry. Re-applies it, re-bases the
  // dirty state (the pill hides), and re-pushes the config. NOT offered for
  // editor templates (preset chips / Default): those are built-in starting
  // points, their Save path stays the naming dialog.
  // Task 170: this press is ALSO the only thing that puts the modified pair
  // into the live config / store — edits autosync NOTHING until it lands
  // (buildConfig emits the committed pair, which only apply paths change).
  function updateSavedTemplateInPlace() {
    const entry = editingSaved;
    if (!entry) return;
    if (!formatterName.trim() && !formatterDescription.trim()) {
      setFormatterImportOk(false);
      setFormatterImportMsg("Nothing to save — both templates are empty.");
      return;
    }
    persistTemplates(savedTemplates.map((t) => (t.id === entry.id ? { ...t, name: formatterName, description: formatterDescription, savedAt: new Date().toISOString() } : t))); // Task 383: commit side UNCAPPED (unlimited templates)
    setActiveTemplateId(entry.id);
    setEditorBaseline({ name: formatterName, description: formatterDescription });
    setCommittedFormatter({ name: formatterName, description: formatterDescription }); // Task 170: THE press that makes the modified pair live
    setFormatterImportOk(true);
    setFormatterImportMsg(`Updated "${entry.label}" — your modified templates are saved in that format.`);
    setTemplateLibraryMsg(`Updated "${entry.label}" with your modified templates.`);
    logChange(`Updated format "${entry.label}"`); // r25 Recent changes
    // Task 386: honest validity verdict on the updated pair. Task 387: seq-guarded.
    const updateVerdictSeq = ++formatterVerdictSeqRef.current;
    formatterTemplateDiagnostics(formatterName, formatterDescription).then((verdict) => {
      if (updateVerdictSeq !== formatterVerdictSeqRef.current) return;
      if (!verdict.validated) return; // validation unavailable — no claim
      if (verdict.diagnostics.length) {
        const invalidMsg = `Updated "${entry.label}" — INVALID format: ${formatInvalidDiagnostics(verdict.diagnostics, verdict.diagnostics.length)}`;
        setFormatterImportOk(false);
        setFormatterImportMsg(invalidMsg);
        setTemplateLibraryMsg(invalidMsg);
      }
    });
    // Task 196: no store POST here — the updated committed pair is a config
    // change like any other; it reaches the server only via Save
    // Configuration.
  }
  function loadTemplate(id) {
    const entry = savedTemplates.find((t) => t.id === id);
    if (!entry) return;
    setFormatterName(entry.name || "");
    setFormatterDescription(entry.description || "");
    setCommittedFormatter({ name: entry.name || "", description: entry.description || "" }); // Task 170: loading a saved format IS a press — it applies
    setFormatterPreset(null);
    setActiveTemplateId(id);
    rememberEditingSaved(id); // Task 169: this saved format now owns the editor's pair
    setEditorBaseline({ name: entry.name || "", description: entry.description || "" });
    scheduleFormatterPreview({ name: entry.name || "", description: entry.description || "" });
    logChange(`Applied format "${entry.label}"`); // r25 Recent changes
    setTemplateLibraryMsg(`Applied "${entry.label}" — this format is now active.`);
  }
  function deleteTemplate(id) {
    const entry = savedTemplates.find((t) => t.id === id);
    if (!entry) return;
    // Confirmation first — the user asked for an explicit guard against
    // deleting a saved format by mistake.
    setDeleteConfirm({ id, label: entry.label });
  }
  function confirmDeleteTemplate() {
    const { id, label } = deleteConfirm || {};
    setDeleteConfirm(null);
    if (!id) return;
    const entry = savedTemplates.find((t) => t.id === id);
    persistTemplates(savedTemplates.filter((t) => t.id !== id));
    // A deleted format can no longer be the applied one.
    setActiveTemplateId((current) => (current === id ? null : current));
    // Task 169: …and can no longer own the editor's provenance (any unsaved
    // edit to it stays in the live config but loses its "Save modified" path).
    if (editingSavedId === id) rememberEditingSaved(null);
    setTemplateLibraryMsg(entry ? `Deleted "${entry.label ?? label}".` : "Template deleted.");
  }
  function normalizeTemplateEntry(raw, index) {
    const name = typeof raw?.name === "string" ? raw.name : "";
    const description = typeof raw?.description === "string" ? raw.description : "";
    if (!name.trim() && !description.trim()) return null;
    return {
      id: `t${Date.now()}i${index}${Math.random().toString(36).slice(2, 6)}`,
      label: (typeof raw?.label === "string" && raw.label.trim()) || `Imported ${index + 1}`,
      name, description,
      savedAt: typeof raw?.savedAt === "string" ? raw.savedAt : new Date().toISOString(),
    };
  }
  async function importTemplatesFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    /* Task 537: the older-iOS FileReader fallback the formatter importer already uses —
       pre-14 Safari has no Blob.text() and the import silently died. */
    const readText = (f) => new Promise((resolve, reject) => {
      if (typeof f.text === "function") { f.text().then(resolve, reject); return; }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("read failed"));
      reader.readAsText(f);
    });
    try {
      const parsed = JSON.parse(await readText(file));
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.templates) ? parsed.templates : [parsed];
      const seen = new Set(savedTemplates.map((t) => `${t.name}\u0000${t.description}`));
      const added = [];
      let skipped = 0;
      list.forEach((raw, i) => {
        const entry = normalizeTemplateEntry(raw, i);
        if (!entry) { skipped++; return; }
        const key = `${entry.name}\u0000${entry.description}`;
        if (seen.has(key)) { skipped++; return; }
        seen.add(key);
        added.push(entry);
      });
      if (added.length) {
        persistTemplates([...savedTemplates, ...added]);
        // Task 386: honest validity verdict for the imported library rows —
        // a real invalid token says INVALID in the Saved tab right away.
        // Task 387: seq-guarded (a rapid second import owns the banner).
        // Task 541 bug hunt: the validation ran as ONE Promise.all over every imported
        // template — a 100-template import burst 100 POSTs in one tick against a 0.1-CPU
        // instance. The verdicts now walk in chunks of 4 (seq guard + message timing
        // unchanged: the success banner still lands immediately, the invalid banner later).
        const savedImportSeq = ++formatterVerdictSeqRef.current;
        (async () => {
          const verdicts = [];
          for (let i = 0; i < added.length; i += 4) {
            verdicts.push(...await Promise.all(added.slice(i, i + 4).map((t) => formatterTemplateDiagnostics(t.name, t.description))));
          }
          if (savedImportSeq !== formatterVerdictSeqRef.current) return;
          const bad = verdicts.filter((v) => v.validated && v.diagnostics.length);
          if (!bad.length) return;
          const first = added[verdicts.indexOf(bad[0])];
          setTemplateLibraryMsg(`Imported ${added.length} template${added.length === 1 ? "" : "s"} — ${bad.length} of them INVALID: "${first.label}" has ${formatInvalidDiagnostics(bad[0].diagnostics, bad[0].diagnostics.length)}`);
        })();
      }
      setTemplateLibraryMsg(added.length
        ? `Imported ${added.length} template${added.length === 1 ? "" : "s"}${skipped ? ` (${skipped} skipped)` : ""}.`
        : `Nothing new imported${skipped ? ` (${skipped} skipped)` : ""}.`);
    } catch {
      setTemplateLibraryMsg("Import failed — that file is not valid JSON.");
    }
  }

  // ── Task 103: scenario-driven preview (reference PreviewInput shape) ──
  // r30: the localStorage persist is GONE (memory-only surface — the draft
  // dies on reload like every other unsaved state).
  function updatePreview(partial) {
    setPreviewInput((prev) => ({ ...prev, ...partial }));
  }
  function updateParsed(key, value) {
    setPreviewInput((prev) => ({ ...prev, parsed: { ...prev.parsed, [key]: value } }));
  }
  function updateMetadataField(key, value) {
    setPreviewInput((prev) => ({ ...prev, metadata: { ...prev.metadata, [key]: value } }));
  }
  // Task 377: scenario switches and Reset render the preview card
  // SYNCHRONOUSLY through the local engine (~2ms) and commit it in the SAME
  // React batch as the scenario state — one commit, then silence. The old
  // debounced follow-up commit (80ms + render) landed 200-400ms after the
  // picker dismissed, inside the next tap's picker-presentation window, and
  // WebKit eats a presentation that overlaps a layout mutation (img_5295).
  function renderScenarioCardSync(name, description, input) {
    const seq = ++scenarioPreviewSeqRef.current;
    const local = renderPreviewLocal(name, description, scenarioPreviewSamples(input));
    if (!local) return false; // engine absent — applyScenario/resetPreview fire the render immediately (Task 378)
    setScenarioPreview(local.ok ? local : `Error: ${local.error || "preview failed"}`);
    return true;
  }
  function applyScenario(id) {
    // A scenario replaces the whole input, so switching never leaves stale
    // values behind (same semantics as the reference preview).
    const nextInput = applyScenarioInput(id);
    if (scenarioPreviewTimerRef.current) { clearTimeout(scenarioPreviewTimerRef.current); scenarioPreviewTimerRef.current = null; }
    if (renderScenarioCardSync(formatterName, formatterDescription, nextInput)) {
      scenarioSyncSkipRef.current = true;
    } else {
      // Task 378 (img_5296): engine absent — the old path fell back to the
      // [previewInput] effect's 400ms-debounced SERVER render, whose commit
      // landed 0.5-3s after the picker dismissed (Render round-trip) —
      // exactly the user's "wait a few seconds" window. Fire the render NOW
      // instead (runScenarioPreview retries the local engine first, so a
      // bundle that finished loading mid-pick still renders locally) and
      // set the skip flag so the effect never schedules a second render.
      scenarioSyncSkipRef.current = true;
      runScenarioPreview(formatterName, formatterDescription, nextInput);
    }
    setPreviewInput(nextInput);
  }
  function resetPreview() {
    // Same-to-same with the reference Reset: restores ALL preview inputs (the
    // default movie scenario), not just the current scenario's edits.
    const nextInput = applyScenarioInput("movie");
    if (scenarioPreviewTimerRef.current) { clearTimeout(scenarioPreviewTimerRef.current); scenarioPreviewTimerRef.current = null; }
    if (renderScenarioCardSync(formatterName, formatterDescription, nextInput)) {
      scenarioSyncSkipRef.current = true;
    } else {
      // Task 378: same immediate engine-absent fire as applyScenario.
      scenarioSyncSkipRef.current = true;
      runScenarioPreview(formatterName, formatterDescription, nextInput);
    }
    setPreviewInput(nextInput);
  }
  // Only the SELECTED scenario gets a preview card — Movies selected shows
  // the Movies preview, Series / Anime / Season pack likewise — and that card
  // is rendered through the real engine with the editor's CURRENT templates:
  // preset chip, hand edit, saved load or imported template all flow through
  // unchanged (they only ever arrive here as formatterName /
  // formatterDescription; nothing picks a fixed template). Switching the
  // dropdown re-renders the newly selected scenario from the same format.
  function scenarioPreviewSamples(selectedInput) {
    const scenario = PREVIEW_SCENARIOS.find((s) => s.id === (selectedInput?.scenario || "movie")) || PREVIEW_SCENARIOS[0];
    return [buildScenarioSample(selectedInput, scenario.label)];
  }
  async function runScenarioPreview(name, description, input) {
    // The native builders fill stream.name/title (local bundle AND server
    // path), so the Default pass-through pair previews the native look.
    const seq = ++scenarioPreviewSeqRef.current;
    const samples = scenarioPreviewSamples(input);
    // Task 374 fast path: the scenario card re-renders INSTANTLY on every
    // dropdown switch through the shipped engine — the stale-card-on-switch
    // bug was the old 400ms debounce + one mobile round-trip per switch.
    const local = renderPreviewLocal(name, description, samples);
    if (local) {
      if (seq !== scenarioPreviewSeqRef.current) return; // a newer render owns the card
      setScenarioPreview(local.ok ? local : `Error: ${local.error || "preview failed"}`);
      return;
    }
    // Task 381: same mid-flight race as runFormatterPreview — the scenario
    // card is the user's "scenarios switch doesn't update" face. The old
    // path committed to the server fetch the moment the engine was absent,
    // so a bundle that landed mid-flight was ignored (the card waited the
    // full server RTT or painted "Error: preview failed" beside a loaded
    // engine). The retry now races the round-trip; the seq guard makes the
    // loser harmless, and a blocked bundle keeps the honest server error.
    const engineRace = loadFormatterEngine().then(
      (e) => (e && window.PhoenixFormatterEngine ? "engine" : "never"),
      () => "never",
    );
    const serverRender = (async () => {
      try {
        // Task 384: gzip transport — same law as the editor preview fallback.
        const scenReq = await buildJsonRequest(JSON.stringify({ name, description, samples }));
        const response = await fetch("/api/formatter-preview", {
          method: "POST",
          headers: scenReq.headers,
          body: scenReq.body,
        });
        return await response.json().catch(() => ({}));
      } catch {
        return null; // network failure — surfaced below exactly as before
      }
    })();
    const winner = await Promise.race([engineRace, serverRender.then(() => "server")]);
    if (winner === "engine" && seq === scenarioPreviewSeqRef.current) {
      const midFlight = renderPreviewLocal(name, description, samples);
      if (midFlight) {
        setScenarioPreview(midFlight.ok ? midFlight : `Error: ${midFlight.error || "preview failed"}`);
        return;
      }
    }
    const result = await serverRender;
    if (seq !== scenarioPreviewSeqRef.current) return; // a newer request owns the card
    if (!result) {
      setScenarioPreview("Error: preview failed");
      return;
    }
    setScenarioPreview(result.ok ? result : `Error: ${result.error || "preview failed"}`);
  }
  function scheduleScenarioPreview(overrides) {
    const name = overrides?.name ?? formatterName;
    const description = overrides?.description ?? formatterDescription;
    const input = overrides?.input ?? previewInput;
    if (scenarioPreviewTimerRef.current) clearTimeout(scenarioPreviewTimerRef.current);
    // Task 374: 80ms once the engine bundle is loaded (keystroke coalescing,
    // imperceptible); the server fallback keeps the old 400ms cadence.
    const debounce = window.PhoenixFormatterEngine ? 80 : 400;
    scenarioPreviewTimerRef.current = setTimeout(() => runScenarioPreview(name, description, input), debounce);
  }
  // ── scenario field components (reference labels; each binds to one
  // PreviewInput path via a setter) ──
  function fieldSetter(section, key) {
    return section === "metadata" ? (v) => updateMetadataField(key, v)
      : section === "parsed" ? (v) => updateParsed(key, v)
      : (v) => updatePreview({ [key]: v });
  }
  // Task 378: the GRID FIELD SELECTS (Stream type / Service / Container /
  // Bit depth / Resolution label / metadata Type) present the SAME native
  // iOS picker as the top scenario dropdown, so their change must render the
  // card SYNCHRONOUSLY too — the 80ms-debounced follow-up commit landed
  // inside the picker-dismissal window of the next presentation (the same
  // img_5295/5296 class). Keystroke INPUTS keep the debounced path: no
  // picker is involved and typing wants coalescing.
  function applyFieldSelect(section, key, value) {
    const nextInput = section === "metadata"
      ? { ...previewInput, metadata: { ...previewInput.metadata, [key]: value } }
      : section === "parsed"
        ? { ...previewInput, parsed: { ...previewInput.parsed, [key]: value } }
        : { ...previewInput, [key]: value };
    if (scenarioPreviewTimerRef.current) { clearTimeout(scenarioPreviewTimerRef.current); scenarioPreviewTimerRef.current = null; }
    if (renderScenarioCardSync(formatterName, formatterDescription, nextInput)) {
      scenarioSyncSkipRef.current = true;
    } else {
      // Engine absent — same immediate fire as applyScenario (Task 378).
      scenarioSyncSkipRef.current = true;
      runScenarioPreview(formatterName, formatterDescription, nextInput);
    }
    fieldSetter(section, key)(value);
  }
  function fieldGetter(section, key) {
    const source = section === "metadata" ? previewInput.metadata : section === "parsed" ? previewInput.parsed : previewInput;
    return source?.[key];
  }
  function scenarioInput(section, key, label, hint, { type = "text" } = {}) {
    return h("label", { key, className: "scenario-field" },
      h("span", { className: "scenario-field-label" }, label),
      h("input", { type, value: String(fieldGetter(section, key) ?? ""), onChange: (e) => fieldSetter(section, key)(e.target.value), spellCheck: false, "aria-label": label }),
      hint ? h("span", { className: "scenario-field-hint" }, hint) : null,
    );
  }
  function scenarioNumber(section, key, label, hint, { step } = {}) {
    return h("label", { key, className: "scenario-field" },
      h("span", { className: "scenario-field-label" }, label),
      h("input", { type: "number", min: "0", step: step || "any", value: String(fieldGetter(section, key) ?? ""), onChange: (e) => fieldSetter(section, key)(e.target.value === "" ? "" : Number(e.target.value)), spellCheck: false, "aria-label": label }),
      hint ? h("span", { className: "scenario-field-hint" }, hint) : null,
    );
  }
  function scenarioSelect(section, key, label, options, hint) {
    // Task 376 (iOS two-tap): uncontrolled like the top scenario select —
    // no controlled restore write after the picker commits.
    // Task 377: the ref is a STABLE object cached per section.key — inline
    // arrow refs get detached+reattached by React on every commit, and these
    // field selects re-render on every preview-input keystroke. Mismatch sync
    // (Reset / scenario swap) lives in the shared [previewInput] effect.
    const refKey = `${section}\u0000${key}`;
    let stableRef = scenarioGridSelectRefsRef.current.get(refKey);
    if (!stableRef) { stableRef = { current: null }; scenarioGridSelectRefsRef.current.set(refKey, stableRef); }
    const expected = String(fieldGetter(section, key) ?? "");
    return h("label", { key, className: "scenario-field" },
      h("span", { className: "scenario-field-label" }, label),
      // Task 378: same first-responder release as the top scenario dropdown —
      // these field selects present the same native picker on touch, and their
      // change renders the card synchronously via applyFieldSelect (no
      // debounced trailing commit inside the picker-dismissal window).
      // Task 379: data-phoenix-picker opts them into the coarse-pointer
      // overlay picker (native picker no longer presented on touch).
      h("select", { defaultValue: expected, ref: stableRef, onChange: (e) => { blurAfterCoarsePick(e.target); applyFieldSelect(section, key, e.target.value); }, "aria-label": label, "data-phoenix-picker": "1" },
        options.map(([value, text]) => h("option", { key: value, value }, text))),
      hint ? h("span", { className: "scenario-field-hint" }, hint) : null,
    );
  }
  function scenarioSwitch(section, key, label, hint, disabled) {
    const on = Boolean(fieldGetter(section, key));
    // div, not <label>: a wrapping label would forward clicks on the field
    // name/hint to the switch (implicit label-control association) — the
    // toggle must respond ONLY to taps on the switch itself (Task 175, same
    // tap-target contract as the Filtering section's switches).
    return h("div", { key, className: "scenario-field", style: disabled ? { opacity: 0.45 } : undefined },
      h("span", { className: "scenario-field-label" }, label),
      h("button", { type: "button", className: `toggle-switch${on ? " is-on" : ""}`, role: "switch", "aria-checked": on, "aria-label": label, disabled, onClick: () => !disabled && fieldSetter(section, key)(!on) }),
      hint ? h("span", { className: "scenario-field-hint" }, hint) : null,
    );
  }
  // "Used only" filter — a field row survives when any of its template
  // fields is referenced (or when it is marked always, like the names).
  function fieldVisible(tokenNames, always) {
    if (!onlyUsed || always) return true;
    if (!tokenNames) return usedFields.size > 0;
    return tokenNames.some((n) => usedFields.has(n) || (n === "metadata.*" && [...usedFields].some((f) => f.startsWith("metadata."))));
  }

  // Fields the active templates reference — powers the preview's "Used only"
  // filter (count badge + tab/field hiding), like the reference page.
  const usedFields = useMemo(
    () => collectUsedFields(formatterName, formatterDescription),
    [formatterName, formatterDescription],
  );
  const previewIsDefault = previewInput.scenario === "movie" && JSON.stringify(previewInput) === JSON.stringify(applyScenarioInput("movie"));
  // Tabs that survive the "Used only" filter (all of them when it is off).
  const visiblePreviewTabs = [
    ["source", "Source"], ["stream", "Stream"], ["parsed", "Parsed File"],
    ["scoring", "Scoring"], ["tracks", "Tracks"], ["release", "Release"],
    ["user", "User lists"], ["metadata", "Metadata"],
  ].filter(([tabId]) => !onlyUsed || tabHasUsedField(tabId, usedFields));
  // keep the active field tab valid when the filter hides it (reference parity)
  useEffect(() => {
    if (visiblePreviewTabs.length && !visiblePreviewTabs.some(([tabId]) => tabId === previewFieldTab)) {
      setPreviewFieldTab(visiblePreviewTabs[0][0]);
    }
  }, [onlyUsed, usedFields, previewFieldTab]);

  // Task 149: the editor is "dirty" when its pair diverges from the last
  // applied template (preset chip, saved load, import, default reset, save).
  // Shown only when something IS applied — free-typing without an applied
  // template never nags.
  // Task 169b (browser-hunt fix): the saved-format affordance must NOT key
  // off editorBaseline. On a page load with UNSAVED edits, the boot baseline
  // IS the modified config pair (autosave restored it), so "pair vs
  // baseline" went false and the Modified pill silently absorbed the edit —
  // the exact nagging-free state the config version card never enters
  // (activatedVersionDirty compares live vs the VERSION's snapshot, not vs
  // itself). The pill therefore compares the editor pair directly against
  // the OWNED saved format's pair — value-based and reload-immune by
  // construction. Session behavior is identical (loading a format re-bases
  // the baseline to its pair anyway); preset chips / Default / free-typing
  // have no provenance and never nag.
  const editingSaved = editingSavedId ? (savedTemplates.find((t) => t.id === editingSavedId) || null) : null;
  const savedEditDirty = Boolean(editingSaved) && (formatterName !== (editingSaved.name || "") || formatterDescription !== (editingSaved.description || ""));
  // Task 169: while the editor belongs to a saved format, hand-editing away
  // un-marks the row (applied = exact match) and hand-editing BACK to that
  // format's templates re-marks it — the pair's VALUE decides, not the
  // keystroke history. Same rule the activated config version follows.
  useEffect(() => {
    if (!editingSavedId || activeTemplateId === editingSavedId) return;
    const entry = savedTemplates.find((t) => t.id === editingSavedId);
    if (!entry) return;
    if (formatterName === (entry.name || "") && formatterDescription === (entry.description || "")) {
      setActiveTemplateId(editingSavedId);
    }
  }, [editingSavedId, activeTemplateId, savedTemplates, formatterName, formatterDescription]);
  const selectedProviderCount = providers().filter(({ key }) => selectedSources?.[key]).length;
  // Task 347 (img 5258): search over the provider wall — match the card's
  // visible text (name + tags, plus the id) so "hindi", "4k", "anime"
  // narrow 77 cards to a tappable few. Select/Deselect-shown act ONLY on
  // the filtered list (a search result set is the scope the user sees).
  // Task 365 (img 5274/5275): the matches are RANKED — title (name/id)
  // matches lead, tag-only matches (HLS, 4K, …) follow as secondary.
  const [providerSearch, setProviderSearch] = useState("");
  const providerSearchQ = providerSearch.trim().toLowerCase();
  const filteredProviders = rankProviders(providers(), providerSearchQ);
  const selectedQualityCount = qualities.filter(({ key }) => selectedQualities[key]).length;
  const canGenerate = selectedProviderCount > 0 && selectedQualityCount > 0;
  const status = selectedProviderCount === 0
    ? "Select at least one source."
    : selectedQualityCount === 0
      ? "Select at least one quality."
      : "Configuration ready.";

  const parsedMinSizeGb = Number(minSizeGb);
  const parsedMaxSizeGb = Number(maxSizeGb);
  const hasMinSize = minSizeGb !== "" && Number.isFinite(parsedMinSizeGb) && parsedMinSizeGb > 0;
  const hasMaxSize = maxSizeGb !== "" && Number.isFinite(parsedMaxSizeGb) && parsedMaxSizeGb > 0;
  const fileSizeLabel = hasMinSize && hasMaxSize
    ? `${parsedMinSizeGb}–${parsedMaxSizeGb} GB`
    : hasMinSize ? `≥ ${parsedMinSizeGb} GB` : hasMaxSize ? `≤ ${parsedMaxSizeGb} GB` : "Any";
  // Task 609: the bitrate-range pair gets the same label treatment as the
  // file-size pair, and the three quality ladders get compact count labels
  // for the "Active filters" panel (All = everything selected = no filtering).
  const parsedMinRate = Number(minBitrateMbps);
  const parsedMaxRate = Number(maxBitrateMbps);
  const hasMinRate = minBitrateMbps !== "" && Number.isFinite(parsedMinRate) && parsedMinRate > 0;
  const hasMaxRate = maxBitrateMbps !== "" && Number.isFinite(parsedMaxRate) && parsedMaxRate > 0;
  const bitrateLabel = (hasMinRate && hasMaxRate
    ? `${parsedMinRate}–${parsedMaxRate} Mbps`
    : hasMinRate ? `≥ ${parsedMinRate} Mbps` : hasMaxRate ? `≤ ${parsedMaxRate} Mbps` : "Any")
    + (keepUnknownBitrate ? "" : " · unknown hidden"); // Task 610: the panel row reflects the Unknown-bitrate drop
  const filterGroupLabel = (opts, sel) => {
    const n = opts.filter((o) => sel && sel[o.key]).length;
    return n === opts.length ? "All" : n ? `${n} / ${opts.length}` : "None";
  };
  const activeFilterCount = (hasMinSize ? 1 : 0) + (hasMaxSize ? 1 : 0) + (disableDirect ? 1 : 0); // Task 537: the non-seekable toggle is an active filter too (the pane card already counts it)

  function buildConfig() {
    const config = {};
    // Task 124: stamp the stable sync id into EVERY generated config — the
    // segment bootstrap carries it so even a store-less server can see the
    // id, and matching POSTs keep the live config under the same key.
    // Task 192: while a UUID account is signed in, the ACCOUNT's deterministic
    // sync id ('u<uuid-without-dashes>') is stamped instead of the browser-local
    // one — every device signed into the same account pushes AND resolves the
    // same store entry, so the account install URL live-syncs across devices.
    config.sync_id = accountRef.current?.sid || deviceSyncId();
    // Task 168: emit source_<id> EXPLICITLY for unselected sources too ("off").
    // Until now only selected sources emitted a key, so an ABSENT key meant
    // either "deliberately off" or "did not exist at save time" — the exact
    // ambiguity that let newly-added sources (dexter) stay invisible for
    // installs whose snapshots predated them (server-side mirror of the
    // Task 144 rule). With explicit offs, absence now means ONLY "the source
    // did not exist when this config was built", which the addon's new-source
    // fail-open resolves to on. restore paths treat "off" as unselected
    // (applyServerConfig compares against "on"/true), and normalizeConfig
    // only picks "on" keys, so selection semantics are unchanged.
    for (const provider of providers()) {
      config[provider.key] = selectedSources?.[provider.key] ? "on" : "off";
    }
    // Every quality tier is emitted explicitly (on AND off): the server
    // treats an ABSENT res_1440 key as "pre-1440p install — inherit the
    // 1080p toggle" and an ABSENT res_576 key as "pre-576p install — inherit
    // the 480p toggle" (576p rode the 480p tier then), so deselecting those
    // tiers must still send their key=off. res_unknown off is emitted for the
    // same reason — absent means "legacy install, unknowns always kept".
    for (const quality of qualities) {
      config[quality.key] = selectedQualities[quality.key] ? "on" : "off";
    }
    // Task 609: the quality-metadata filter ladders ride the exact res_* law —
    // every key emitted explicitly (on AND off) so an unselected class is a
    // deliberate EXCLUSION (the server's whitelist drops it), while an absent
    // key always means "legacy install, this group never filtered" (fail-open).
    // The *_unknown tiers emit off for the same reason res_unknown off does:
    // absent = legacy fail-open keep, present-off = the explicit Unknown drop.
    for (const opt of sourceTypeOptions) {
      config[opt.key] = selectedSourceTypes[opt.key] ? "on" : "off";
    }
    for (const opt of codecOptions) {
      config[opt.key] = selectedCodecs[opt.key] ? "on" : "off";
    }
    for (const opt of hdrOptions) {
      config[opt.key] = selectedHdr[opt.key] ? "on" : "off";
    }
    // Bitrate range — the min/max_size_gb emit rule verbatim (positive
    // numbers only; ""/0/absent = the bound is unset).
    if (minBitrateMbps !== "" && Number(minBitrateMbps) > 0) config.min_bitrate_mbps = Number(minBitrateMbps);
    if (maxBitrateMbps !== "" && Number(maxBitrateMbps) > 0) config.max_bitrate_mbps = Number(maxBitrateMbps);
    // Task 610: the Unknown-bitrate toggle rides the ladders' explicit law —
    // emitted on/off ALWAYS so the saved config carries the exact state
    // ("on" = keep cards with no bitrate channel — the default; "off" = the
    // deliberate drop). Save-gated like every other key: only Save
    // Configuration touches the server; no localStorage anywhere.
    config.keep_unknown_bitrate = keepUnknownBitrate ? "on" : "off";
    if (subtitlesDisabled) config.subtitles_disabled = "on";
    // Task 266: subtitle provider settings ride the saved config exactly like
    // every other section (sync model: server touched ONLY by Save). Keys are
    // emitted only when non-empty; language lists keep the user's order (it
    // decides dual pairing); dual only when on.
    for (const p of SUB_PROVIDERS_UI) {
      /* Task 537: the emit TRIMS — the verdict, the save-gate signature and the server-echo
         compare all trim, so a mobile paste with a trailing space used to save bytes the
         provider sees differently from the ones the chip validated. */
      const kv = String(subKeys?.[p.id] || "").trim();
      if (kv) config[p.configKey] = kv;
    }
    if (Array.isArray(subPrimaryLangs) && subPrimaryLangs.length) config.sub_langs_primary = subPrimaryLangs.join(",");
    if (Array.isArray(subSecondaryLangs) && subSecondaryLangs.length) config.sub_langs_secondary = subSecondaryLangs.join(",");
    if (subDual) config.sub_dual = "on";
    // Task 318: the febbox ui cookie rides the saved config (deployment-level
    // credential — emitted only when non-empty, mirroring the key emit rule).
    if (String(febboxToken || "").trim()) config.febbox_ui_token = String(febboxToken).trim();
    // Task 285 r5: era marker — from this save onward, ABSENT subtitle fields
    // mean a deliberate cleared state; the server never inherits account
    // subtitle settings into a snapshot carrying this marker.
    config.sub_era = "account2";
    // Task 267: subsource-reference preference trio rides the saved config —
    // types as a csv subset (empty = all, the subsource type:0 semantics),
    // HI mode and Platform always (they have fixed defaults).
    const subTypesCsv = Object.entries(subTypes || {}).filter(([, v]) => v).map(([k]) => k).join(",");
    if (subTypesCsv) config.sub_types = subTypesCsv;
    if (subHi && subHi !== "include") config.sub_hi = subHi;
    if (subPlatform && subPlatform !== "app") config.sub_platform = subPlatform;
    // ── Task 426: AI translation rides the saved config with the same emit
    // rules as the sub keys: keys only when non-empty, enabled only when on.
    // Task 428: the multi-provider tick + extra-providers csv replace the
    // removed fallback pair; the translation DIRECTIONS ride the primary/
    // secondary language keys themselves — Task 432: the explicit target
    // picks (cap 6 since Task 433) ride tr_target_langs and override that
    // derivation when set (emit whenever picked, so they persist across AI
    // off/on toggles).
    if (trEnabled) config.tr_enabled = "on";
    if (trProvider) config.tr_provider = trProvider;
    if (trMulti) config.tr_multi = "on";
    if (trMulti && Array.isArray(trProviders) && trProviders.length) config.tr_providers = trProviders.join(",");
    if (Array.isArray(trTargets) && trTargets.length) config.tr_target_langs = trTargets.join(",");
    // Task 429: Learn Mode rides the same emit rules — only while AI
    // translation is enabled (the engine's minting gate re-checks tr_enabled).
    if (trEnabled && trLearnEnabled) config.tr_learn_enabled = "on";
    if (trEnabled && trLearnEnabled && Array.isArray(trLearnLangs) && trLearnLangs.length) config.tr_learn_langs = trLearnLangs.join(",");
    for (const p of TR_PROVIDERS_UI) {
      const kv = p.configKey ? String(trKeys?.[p.id] || "").trim() : ""; // Task 537: same trim law as the sub keys
      if (kv) config[p.configKey] = kv;
    }
    if (String(trCustomUrl || "").trim()) config.tr_custom_url = String(trCustomUrl).trim();
    if (String(trCustomModel || "").trim()) config.tr_custom_model = String(trCustomModel).trim();
    // Task 466: the per-provider model picks ride as tr_model_<id> — names,
    // not secrets; they export/sync with the config and the engine resolves
    // them ahead of the registry defaults.
    for (const p of TR_PROVIDERS_UI) {
      const m = String(trModels?.[p.id] || "").trim();
      if (m && (p.defaultModel || p.modelListable)) config[`tr_model_${p.id}`] = m.slice(0, 120);
    }
    if (disableDirect) config.disable_direct = "on";
    if (minSizeGb !== "" && Number(minSizeGb) > 0) config.min_size_gb = Number(minSizeGb);
    if (maxSizeGb !== "" && Number(maxSizeGb) > 0) config.max_size_gb = Number(maxSizeGb);
    if (groupBy && groupBy !== "none") config.group_by = groupBy;
    if (sortBy && sortBy !== "quality") config.sort_by = sortBy;
    if (Array.isArray(providerOrder) && providerOrder.length > 0) config.provider_order = providerOrder.join(",");
    // Always emit the load timeout: the Playback tab shows one of the five
    // options as ACTIVE at all times (default 15s), so a configured install
    // must actually run with that timeout — omitting the key would silently
    // fall back to the server's 40s default while the UI claims 15s.
    if (maxTimeout) config.max_timeout = maxTimeout;
    // Task 170: the COMMITTED pair ships, never the live editor pair — an
    // unsaved draft must not ride along when an unrelated setting syncs.
    // Task 383: the commit side is UNCAPPED and byte-identical to the
    // restore side (sanitizeLibraries) — any cap here would save INTACT and
    // restore TRUNCATED, the exact corruption-loop shape Task 382 killed.
    // Size is bounded honestly by the durable compressed gate (413), never
    // by silently rewriting user bytes.
    if (committedFormatter.name && committedFormatter.name.trim()) config.formatter_name = committedFormatter.name;
    if (committedFormatter.description && committedFormatter.description.trim()) config.formatter_description = committedFormatter.description;
    // Task 549: the badge_pack_url save line (Task 548) is GONE with the option.
    // Task 508: the committed PREVIEW scenario rides every build once saved
    // (null = never committed — the key stays absent and pre-508 reload
    // behavior is byte-identical).
    if (committedPreviewInput) config.formatter_preview = JSON.stringify(committedPreviewInput);
    for (const [limitKey, limit] of Object.entries(qualityLimits)) {
      if (limit > 0 || limit === 0) config[`quality_limit_${limitKey}`] = String(limit);
    }
    // Task 198: the LIBRARIES ride the saved config — server-side sync only.
    // They reach the server through /api/config/{save,update} payloads; every URL
    // path strips them (manifestPath) and every version snapshot strips them
    // (no recursive nesting). Empty libraries emit empty arrays — which
    // stableConfigJson canonicalizes to absent so pre-198 configs compare
    // clean.
    config.formatter_templates = savedTemplates.slice(-LIB_TEMPLATE_CAP).map((t) => {
      const entry = { id: t.id, label: t.label || "", name: t.name, description: t.description };
      if (t.savedAt) entry.savedAt = t.savedAt;
      return entry;
    });
    config.local_versions = localVersions.slice(-LIB_VERSION_CAP).map((v) => ({
      id: v.id,
      label: v.label || "",
      createdAt: v.createdAt,
      config: stripLibraries(v.config || {}),
    }));
    if (activatedVersionId) config.activated_version_id = activatedVersionId;
    // Task 386 (user law: "make sure the saved and applied/activated formats
    // is activated until user select other formats"): the APPLIED saved
    // format is persisted explicitly, so a reload/login re-marks it applied
    // by ID — no dependence on the pair's bytes matching the library entry
    // exactly (the Task-225 injector drift made that compare fail and the
    // Saved tab show unselected on every login). Absent = nothing applied;
    // every apply/clear path already maintains activeTemplateId.
    if (activeTemplateId) config.formatter_active_id = activeTemplateId;
    // r24 THEMES: the look rides the saved config (single compact JSON key,
    // emitted ALWAYS so a cleared/reset look is an explicit value, not an
    // ambiguity). Version snapshots include it (stripLibraries keeps it), so
    // every config version carries its own look and a version gear
    // activation restores it — the user's "sync perfectly after saving the
    // configuration for main addons and other config version".
    // r30: the base light/dark choice rides the same JSON (uiTheme from the
    // live theme state, not the possibly-stale look mirror) — saved configs
    // restore it on login; fresh/reloaded pages boot dark until then.
    config.look = JSON.stringify({ ...look, uiTheme: theme });
    // Task 555: the Stream Badge editor pack rides the saved configuration like every other
    // setting — the server extracts it to its own durable column (never the 512KB config
    // blob) and login merges it back. Unsaved chip edits (staged) win over the last saved
    // pack (committed); a device that never opened the badge tab emits the saved pack, so
    // every Save keeps the pack durable even when the tab was never visited this session.
    {
      const pb = (typeof window !== "undefined" && window.__phoenixBadges) || null;
      const pack = pb ? (typeof pb.staged === "string" && pb.staged ? pb.staged : (typeof pb.committed === "string" && pb.committed ? pb.committed : null)) : null;
      if (pack) config.badge_pack = pack;
    }
    return config;
  }

  // ── Task 196: sync model — the server is touched ONLY by Save ──
  // The Overview Save Configuration press is the ONLY path that persists
  // anything: createConfiguration → POST /api/config/save (new UUID),
  // saveToAccount → PUT /api/config/update/<uuid> (update-in-place), and
  // loadConfiguration → POST /api/config/load/<uuid> (session open). The
  // SERVER bridges each saved/loaded config into the live sync-store itself
  // (configSync.setConfig in those routes), so installed addons pick up a
  // save with zero client-side POSTs. There is NO per-edit auto-sync
  // anymore: unsaved edits stay on this page until the user presses Save —
  // the exact behavior the user asked for ("don't sync any new changes
  // until they press save configuration"). savedBaseline (declared with
  // the account hooks, above the render-phase memos) holds the canonical
  // snapshot of the config as last saved/loaded for the open session, and
  // the configDirty memo drives the Overview Sync card.
  const installUrlTimerRef = useRef(null);

  function accountApplyAuth(uuid, password) {
    accountRef.current = { uuid, sid: "u" + String(uuid).replace(/-/g, "") };
    setAccount({ uuid, password: password || "", authed: true });
    // r26: the activity feed syncs from (and to) the server for this account
    // — the sync path reads its credentials here, never from render state.
    activityCredRef.current = { uuid, password: password || "" };
    scheduleActivitySync(1200); // pull the merged feed right away
    // Task 194: the DEVICE sync id is no longer overwritten with the account
    // sid (the Task 192 behavior) — a browser can hold several saved
    // configurations, and clobbering the device id made the pre-account
    // install URL drift. buildConfig() stamps the account sid while a session
    // is open; on sign-out the device id returns untouched.
    rememberSavedAccount(uuid);
    setAccountTick((t) => t + 1);
    // Task 285 r5: a save that died to a cold-start 5xx / dead network in an
    // earlier session flushes here — the freshly signed-in session replays it
    // through the same verified update path before anything else can drift.
    if (password) void flushPendingAccountSave(uuid, password);
  }
  // Task 194: local record of every configuration this browser saved or
  // loaded — r30: RETIRED. The registry had no reader since the r18
  // session-resume removal, and the user's "don't keep anything until the
  // user saves in the uuid account" order makes browser-side account
  // trails unwanted. The keys are boot-purged; the delete-account flow
  // still clears them for legacy browsers.
  function rememberSavedAccount() {
    /* r30: intentional no-op — the saved-accounts registry is gone. */
  }
  function copyPlain(text, field) {
    // Task 285 r11 (user: "sometimes I can't copy both uuid and install url
    // using that copy icon. It get stuck no matter how much i press it does
    // nothing. I have to refresh again to make it work"): the old chain went
    // ASYNC-clipboard-FIRST. On iOS Safari / Brave-in-webview the writeText
    // promise can hang forever (never resolves, never rejects) once the
    // page's focus/activation state has gone stale — every press re-hangs:
    // no copy, no feedback, until a full refresh. The Task 124 gesture-safe
    // chain fixes exactly this class: execCommand runs SYNCHRONOUSLY inside
    // the click gesture first (copies + reports on every press), the async
    // API is only a backup, and a watchdog turns a hung backup into feedback
    // instead of a dead button.
    /* Task 537: the reset timer clears its predecessor — a fast second press used to have
       the FIRST timer wipe the second press's feedback early. */
    if (copiedFieldTimerRef.current) window.clearTimeout(copiedFieldTimerRef.current);
    const done = () => { setCopiedField(field); copiedFieldTimerRef.current = window.setTimeout(() => { copiedFieldTimerRef.current = null; setCopiedField((f) => (f === field ? null : f)); }, 1400); };
    let res = null;
    try { res = copyTextSync(text); } catch {}
    if (res && res.legacyOk) { done(); return; }
    if (res && res.asyncOk) {
      const settled = { v: false };
      res.asyncOk.then(() => { settled.v = true; done(); }, () => { settled.v = true; done(); });
      window.setTimeout(() => { if (!settled.v) done(); }, 1200);
      return;
    }
    done();
  }
  // Task 194: requestSave — same-to-same with the reference SaveContext:
  // an open session saves straight to ITS uuid (update-in-place); otherwise
  // the Create Password dialog opens and the server mints a BRAND-NEW uuid
  // for this configuration (never reused). Task 198: the sidebar chip is
  // wired to this exact flow (user img 5052) — tapping "Default
  // configuration" opens the same create-password Save dialog a fresh
  // configuration gets from the Overview button, and tapping "Saved
  // configuration" saves in place to that uuid.
  //
  // Task 267 save gate (user contract): with Subtitles ON, saving requires
  // at least ONE provider API key whose live Test verdict says VALID.
  //  • no key pasted → refused with the exact issue
  //  • keys pasted but untested / changed since the last test → a fresh
  //    real-time POST /api/subtitles/test-keys runs right here (the verdicts
  //    the user sees update with it)
  //  • all set keys rejected → refused with the exact issue
  // New users never see the create-password dialog until the gate passes or
  // Subtitles is toggled off; signed-in users get the warning message.
  function subKeysSignature() {
    return JSON.stringify(SUB_KEY_IDS.map((id) => (subKeys?.[id] || "").trim()));
  }
  async function runLiveKeyTest() {
    // Task 466: the test lane rides a BOUNDED fetch (2 attempts, 15s) — the
    // generic 8×30s ladder let one hung request pin the chips for minutes.
    // Task 474: a non-200 reply (429 burst guard / waking instance / 5xx)
    // throws — a transport failure must never wipe the boards into fake
    // verdicts; the callers' catches now paint honest "Retry" chips.
    const r = await fetchResilient("/api/subtitles/test-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(SUB_KEY_IDS.map((id) => [id, subKeys?.[id] || ""]))),
    }, { attempts: 2, timeoutMs: 15000 });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    const verdicts = data?.results || {};
    setSubTest(verdicts);
    setSubTestSig(subKeysSignature());
    return verdicts;
  }
  // Task 268: live test of ONE provider's key (the chip beside its Get key).
  // Only that provider's verdict is merged back — a partial response can
  // never clobber the other providers' verdicts. A per-provider sequence
  // guard means an older in-flight reply never overwrites a newer verdict.
  async function autoTestSubKey(id, value, attempt = 0) {
    const seq = (subAutoSeqRef.current[id] || 0) + 1;
    subAutoSeqRef.current[id] = seq;
    setSubTestingId((cur) => { const nx = new Set(cur); nx.add(id); return nx; }); // Task 537: per-provider slot (Set)
    // Task 474 (owner: "fix this valid/invalid ... to show real time valid/
    // invalid ... without any mistakes"): a test that never COMPLETED is not
    // a verdict. A transport failure (HTTP non-200 — the shared 429 burst
    // guard, a waking instance, 5xx — or a dropped mobile connection) used to
    // land as a red "Error" chip that was marked tested BEFORE the fetch, so
    // it never self-corrected and read as a lie until the manual Test press.
    // Now: bounded self-heal — two spaced retries while the chip honestly
    // reads "Testing…"; if all attempts fail the chip reads muted "Retry"
    // (never a fake Invalid/Error) and the tested signature stays cleared so
    // the next trigger re-verifies. Real server verdicts (valid/auth/quota/
    // capacity/restricted/error) are untouched and always win.
    let failed = false;
    try {
      // Task 466: bounded lane (2 attempts / 15s) — a dead network can never
      // pin the chip past the server's own 9s verdict race.
      const r = await fetchResilient("/api/subtitles/test-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [id]: value }),
      }, { attempts: 2, timeoutMs: 15000 });
      const data = await r.json().catch(() => null);
      if (subAutoSeqRef.current[id] !== seq) return; // a newer test owns this chip
      if (r.ok && data?.results?.[id]) {
        setSubTest((prev) => ({ ...(prev || {}), [id]: data.results[id] }));
      } else failed = true;
    } catch {
      if (subAutoSeqRef.current[id] !== seq) return;
      failed = true;
    }
    if (failed) {
      if (attempt < 2) {
        setTimeout(() => { if (subAutoSeqRef.current[id] === seq) autoTestSubKey(id, value, attempt + 1); }, attempt === 0 ? 4000 : 10000);
        return; // the chip stays "Testing…" — a test genuinely is still running
      }
      setSubTest((prev) => ({ ...(prev || {}), [id]: { provider: id, valid: false, verdictClass: "retry", message: "Couldn't complete the live test (network or server busy) — press Test API key to try again", latencyMs: 0 } }));
    }
    if (subAutoSeqRef.current[id] === seq) setSubTestingId((cur) => { if (!cur.has(id)) return cur; const nx = new Set(cur); nx.delete(id); return nx; }); // Task 537: per-provider slot (Set)
  }
  // Task 268: key edits (paste/type/clear/restore) drive the chip in real
  // time — 900ms after the last keystroke the key is tested against its
  // provider; an emptied box drops the verdict immediately (chip reads
  // Invalid). Disabled tab ⇒ no calls (chips are greyed); the pending
  // signature is NOT marked tested, so re-enabling fires the tests.
  useEffect(() => {
    SUB_KEY_IDS.forEach((id) => {
      const value = (subKeys?.[id] || "").trim();
      const sig = `${id}:${value}`;
      if (subTestedSigsRef.current[id] === sig) return;
      clearTimeout(subAutoTimersRef.current[id]);
      if (!value) {
        // Task 534 (owner: "fix wyzie subs showing invalid not even configured
        // … Make it only show valid or invalid after user adds the api key,
        // until then show optional like other 4 providers"): the Task-476
        // wyzie empty-box auto-test is RETIRED — an EMPTY box drops any old
        // verdict and reads the grey Optional chip for ALL five providers,
        // exactly alike. Only a PASTED key schedules the 900ms live test.
        subTestedSigsRef.current[id] = sig;
        setSubTest((prev) => {
          if (!prev || !(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        return;
      }
      if (subtitlesDisabled) return; // greyed — will test when re-enabled
      subAutoTimersRef.current[id] = setTimeout(() => {
        subTestedSigsRef.current[id] = sig;
        autoTestSubKey(id, value);
      }, 900);
    });
  }, [subKeys, subtitlesDisabled]);
  // ── Task 444: the AI provider twin of the Task-268 per-key auto-test ──
  // (owner: "make it verify in real website for each of the provider, with
  // quickly and faster with real time valid and invalid verification").
  // Key/URL/model edits drive the verdict chip in real time — 800ms after
  // the last edit the provider verifies against its REAL upstream through
  // the same /api/subtitles/test-translation surface the Test button uses
  // (which now rides the fast 1-attempt/8s lane). A stale verdict never
  // survives a change: the moment a signature differs the old verdict is
  // dropped (the chip reads Untested until the fresh one lands), and a
  // per-provider sequence guard means an older in-flight reply never
  // overwrites a newer one.
  const trAutoTimersRef = useRef({});
  const trAutoSeqRef = useRef({});
  const trTestedSigsRef = useRef({});
  const trModelAutoRef = useRef({}); // Task 466: per-provider model-catalog auto-load timers
  function trSigOf(id) {
    // Task 466: the model pick rides the signature — changing the selected
    // model drops the old verdict and re-verifies against the NEW model.
    if (id === "custom") return `custom:${trCustomUrl || ""}|${trCustomModel || ""}|${String(trKeys?.[id] || "").trim()}|${String(trModels?.[id] || "").trim()}`;
    return `${id}:${String(trKeys?.[id] || "").trim()}|${String(trModels?.[id] || "").trim()}`;
  }
  async function autoTestTrProvider(id, keyVal, urlVal, modelVal, attempt = 0) {
    const seq = (trAutoSeqRef.current[id] || 0) + 1;
    trAutoSeqRef.current[id] = seq;
    setTrTesting((cur) => ({ ...(cur || {}), [id]: true }));
    // Task 474: the twin of the subtitle-side honest retry — a transport
    // failure (HTTP non-200 or a dropped connection) is NOT a verdict. Two
    // spaced self-heal retries keep the chip on "Testing…"; after that the
    // chip reads muted "Retry" with the reason in its title, never a fake
    // red "Error", and the tested signature stays cleared so the next
    // trigger (edit, login, reopen) re-verifies. Real server verdicts
    // (valid/auth/quota/capacity/restricted/error) land unchanged.
    let failed = false;
    try {
      // Task 466: the SELECTED model rides the test (body.model — the server
      // builds trCfg.models[id] from it), and the lane is bounded (2 attempts
      // / 35s — the server's own 30s cap plus one cold-start retry).
      const r = await fetchResilient("/api/subtitles/test-translation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: id, key: keyVal || "", customUrl: urlVal || "", customModel: modelVal || "", model: String(trModels?.[id] || "").trim() }),
      }, { attempts: 2, timeoutMs: 35000 });
      const data = await r.json().catch(() => null);
      if (trAutoSeqRef.current[id] !== seq) return; // a newer test owns this chip
      if (r.ok && data?.result) {
        setTrTest((prev) => ({ ...(prev || {}), [id]: data.result }));
      } else failed = true;
    } catch {
      if (trAutoSeqRef.current[id] !== seq) return;
      failed = true;
    }
    if (failed) {
      if (attempt < 2) {
        setTimeout(() => { if (trAutoSeqRef.current[id] === seq) autoTestTrProvider(id, keyVal, urlVal, modelVal, attempt + 1); }, attempt === 0 ? 4000 : 10000);
        return; // the chip stays "Testing…" — a test genuinely is still running
      }
      setTrTest((prev) => ({ ...(prev || {}), [id]: { valid: false, verdictClass: "retry", message: "Couldn't complete the live test (network or server busy) — press Test API key to try again" } }));
    }
    if (trAutoSeqRef.current[id] === seq) setTrTesting((cur) => {
      if (!cur || !cur[id]) return cur;
      const next = { ...cur };
      delete next[id];
      return Object.keys(next).length ? next : null;
    });
  }
  // ── Task 474 (owner: "when user login the uuid credentials, make it
  // automatically test api keys for all subtitles providers, and ai
  // translation providers that are configured once every time user login …
  // show real time valid/invalid without any mistakes") ──
  // ONE deterministic verification pass fired from the login success path:
  // the five subtitle keys ride ONE batched request (the exact Test-button
  // lane) and every SELECTED keyed AI provider verifies through its own lane,
  // staggered 250ms apart (a paced sequence, never a same-instant burst).
  // Signatures are pre-marked FROM THE SERVER CONFIG MAP — the only truthful
  // source here (the closure's state is still the pre-restore copy) — so the
  // hydration effects' pending timers stand down instead of double-firing;
  // each configured key is tested exactly once per login. Failures self-heal
  // through the auto-test retry law; nothing here can fake a verdict.
  function scheduleLoginKeyTests(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    // Subtitles: one batched request for all five keys (skipped when the tab
    // is disabled — the chips are greyed and the auto-test law skips them).
    const subDisabled = cfg.subtitles_disabled === "on" || cfg.subtitles_disabled === true;
    const subBody = Object.fromEntries(SUB_PROVIDERS_UI.map((p) => [p.id, typeof cfg[p.configKey] === "string" ? cfg[p.configKey] : ""]));
    if (!subDisabled && Object.values(subBody).some((v) => String(v || "").trim())) {
      SUB_KEY_IDS.forEach((id) => {
        clearTimeout(subAutoTimersRef.current[id]);
        subTestedSigsRef.current[id] = `${id}:${String(subBody[id] || "").trim()}`;
      });
      const runLoginSubBatch = async (attempt = 0) => {
        setSubTesting(true);
        try {
          const r = await fetchResilient("/api/subtitles/test-keys", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(subBody),
          }, { attempts: 2, timeoutMs: 15000 });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = await r.json();
          setSubTest(data?.results || {});
          // Task 474: the freshness sig derives from the SERVER config map,
          // NOT subKeysSignature() — this closure still holds the pre-restore
          // state, and the batch lands seconds before React re-renders.
          setSubTestSig(JSON.stringify(SUB_KEY_IDS.map((id) => String(subBody[id] || "").trim())));
          setSubTesting(false);
        } catch {
          // transport failure: two spaced self-heal retries while the chips
          // honestly read Testing…; exhausted → the boards stay empty (grey
          // Untested) — a failed probe never paints fake verdicts.
          if (attempt < 2) { setTimeout(() => { void runLoginSubBatch(attempt + 1); }, attempt === 0 ? 4000 : 10000); return; }
          setSubTesting(false);
        }
      };
      runLoginSubBatch();
    }
    // AI translation: only when the feature is on; every SELECTED provider
    // with a usable key verifies (leader + multi extras), 250ms apart.
    const trOn = cfg.tr_enabled === "on" || cfg.tr_enabled === true;
    if (!trOn) return;
    const leader = TR_PROVIDER_IDS_UI.includes(String(cfg.tr_provider || "")) ? String(cfg.tr_provider) : "gemini";
    const multi = cfg.tr_multi === "on" || cfg.tr_multi === true;
    const extras = (Array.isArray(cfg.tr_providers) ? cfg.tr_providers : String(cfg.tr_providers || "").split(","))
      .map((s) => String(s || "").trim().toLowerCase()).filter((s) => TR_PROVIDER_IDS_UI.includes(s));
    const customReady = String(cfg.tr_custom_url || "").trim() && String(cfg.tr_custom_model || "").trim();
    let delay = 0;
    [...new Set([leader, ...(multi ? extras : [])])].forEach((id) => {
      const p = TR_PROVIDERS_UI.find((x) => x.id === id);
      if (!p || !p.configKey) return; // keyless providers — the chip already reads Keyless
      const keyVal = typeof cfg[p.configKey] === "string" ? cfg[p.configKey].trim() : "";
      if (!keyVal && !(id === "custom" && customReady)) return; // nothing to verify
      const modelVal = typeof cfg[`tr_model_${id}`] === "string" ? cfg[`tr_model_${id}`].trim().slice(0, 120) : "";
      // the sig MUST byte-match what trSigOf computes from the POST-render
      // state, or the hydration effect would drop the verdict and re-fire
      const sig = id === "custom"
        ? `custom:${String(cfg.tr_custom_url || "")}|${String(cfg.tr_custom_model || "")}|${keyVal}|${modelVal}`
        : `${id}:${keyVal}|${modelVal}`;
      clearTimeout(trAutoTimersRef.current[id]);
      trTestedSigsRef.current[id] = sig;
      setTimeout(() => { if (trTestedSigsRef.current[id] === sig) autoTestTrProvider(id, keyVal, String(cfg.tr_custom_url || ""), String(cfg.tr_custom_model || "")); }, delay);
      delay += 250;
    });
  }
  // Task 466: the LIVE per-provider model catalog (the real repo's
  // fetchProviderModels). One /api/subtitles/tr-models call through the
  // user's own key; the select merges curated + live. Failures surface in
  // the list as an error entry — never a silent empty.
  async function loadTrModels(id) {
    const p = TR_PROVIDERS_UI.find((x) => x.id === id);
    if (!p || !p.modelListable) return;
    const keyVal = String(trKeys?.[id] || "").trim();
    if (p.keyRequired && !keyVal) return;
    if (id === "custom" && !String(trCustomUrl || "").trim()) return;
    setTrModelLoading((cur) => ({ ...(cur || {}), [id]: true }));
    try {
      const r = await fetchResilient("/api/subtitles/tr-models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: id, key: keyVal, customUrl: String(trCustomUrl || "").trim() }),
      }, { attempts: 2, timeoutMs: 20000 });
      const data = await r.json();
      setTrModelLists((prev) => ({ ...(prev || {}), [id]: { models: Array.isArray(data?.models) ? data.models : [], error: data?.error || "" } }));
    } catch {
      setTrModelLists((prev) => ({ ...(prev || {}), [id]: { models: [], error: "Model list request failed" } }));
    } finally {
      setTrModelLoading((cur) => {
        const next = { ...(cur || {}) };
        delete next[id];
        return next;
      });
    }
  }
  // Task 466: the keyless-layer probe (The Subtitle Database + Stremio
  // Community Subs + the other built-ins) — one REAL search per layer.
  async function checkKeylessLayers() {
    if (keylessChecking) return;
    setKeylessChecking(true);
    try {
      const r = await fetchResilient("/api/subtitles/test-keyless", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      }, { attempts: 2, timeoutMs: 22000 });
      const data = await r.json();
      setKeylessCheck(data?.results || {});
    } catch {
      setKeylessCheck({});
    } finally {
      setKeylessChecking(false);
    }
  }
  useEffect(() => {
    if (!trEnabled) return;
    const ids = new Set([trProvider, ...(trMulti ? trProviders : [])]);
    ids.forEach((id) => {
      const p = TR_PROVIDERS_UI.find((x) => x.id === id);
      if (!p) return;
      const sig = trSigOf(id);
      if (trTestedSigsRef.current[id] === sig) return;
      clearTimeout(trAutoTimersRef.current[id]);
      // A changed signature invalidates the old verdict immediately.
      setTrTest((prev) => {
        if (!prev || !(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      const keyVal = String(trKeys?.[id] || "").trim();
      if (p.id === "googletranslate") { trTestedSigsRef.current[id] = sig; return; } // keyless — manual Test only
      if (!keyVal) return; // nothing to verify — the chip stays Optional (a firing test would only read "provider not configured")
      if (p.id === "custom" && !(String(trCustomUrl || "").trim() && String(trCustomModel || "").trim())) return; // incomplete — no fire
      trAutoTimersRef.current[id] = setTimeout(() => {
        trTestedSigsRef.current[id] = sig;
        autoTestTrProvider(id, keyVal, trCustomUrl || "", trCustomModel || "");
      }, 800);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trKeys, trCustomUrl, trCustomModel, trProvider, trProviders, trMulti, trEnabled, trModels]);
  // Task 466: a model change with NO key change still re-verifies (the sig
  // includes the pick) — and the catalog for a listable provider auto-loads
  // once its key is usable (the reference repo's silent fetchProviderModels).
  useEffect(() => {
    if (!trEnabled) return;
    const ids = new Set([trProvider, ...(trMulti ? trProviders : [])]);
    ids.forEach((id) => {
      const p = TR_PROVIDERS_UI.find((x) => x.id === id);
      if (!p || !p.modelListable) return;
      if (trModelLists?.[id]) return; // already loaded this session
      const keyVal = String(trKeys?.[id] || "").trim();
      if (p.keyRequired && !keyVal) return;
      if (id === "custom" && !String(trCustomUrl || "").trim()) return;
      const t = setTimeout(() => loadTrModels(id), 600);
      clearTimeout(trModelAutoRef.current[id]);
      trModelAutoRef.current[id] = t;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trKeys, trCustomUrl, trProvider, trProviders, trMulti, trEnabled, trModelLists]);
  function ensureSubtitleWipeGuard() {
    // Task 423 WIPE GUARD — first save that would ERASE saved subtitle
    // settings asks once (the codebase's press-then-confirm pattern). The
    // save is a FULL-CONFIG overwrite: a fresh-booted dashboard (r30 — no
    // localStorage, the Subtitles tab boots to factory defaults) saving an
    // unrelated change (a source toggle, a theme) used to silently wipe the
    // account's saved languages/dual/keys — the user's 2026-11-01 report
    // ("i have got both english and Korean … still dual subtitles is not
    // working and showing for any primary or secondary languages") measured
    // exactly that on prod: the account row carried ZERO sub keys while the
    // dashboard draft showed them configured. After the wipe the unsaved
    // banner correctly stays hidden (screen defaults == wiped row), so the
    // loss was invisible. The guard fires only on LOSS directions (a
    // deliberate ko→ar edit, a gain, or a fresh account never asks); the
    // divergence signature is consumed by "Save anyway" so the SAME shape
    // does not re-ask, while any new divergence re-arms it.
    const savedSub = activeSubBaseline();
    if (savedSub) {
      const screenSub = {
        keys: SUB_KEY_IDS.filter((id) => String(subKeys?.[id] || "").trim()).length,
        primary: (subPrimaryLangs || []).map((c) => String(c).toLowerCase()),
        secondary: (subSecondaryLangs || []).map((c) => String(c).toLowerCase()),
        dual: !!subDual,
        disabled: !!subtitlesDisabled,
      };
      const wipeKind = subWipeKind(savedSub, screenSub);
      if (wipeKind) {
        const sig = JSON.stringify([savedSub, screenSub]);
        if (subWipeConfirmRef.current !== sig) {
          const savedCopy = `${savedSub.keys || 0} key(s) · primary ${(savedSub.primary || []).join(", ") || "none"} · secondary ${(savedSub.secondary || []).join(", ") || "none"} · dual ${savedSub.dual ? "on" : "off"}`;
          return { block: `This save would erase the saved subtitle settings (currently: ${savedCopy}). The screen no longer carries them (${wipeKind}). Restore the settings above first, or press "Save anyway" to confirm the removal.`, wipe: sig };
        }
      }
    }
    // Task 457: this guard is now the ONLY blocking rung of a save press —
    // the live provider key test that used to follow (await runLiveKeyTest
    // whenever verdicts were stale) moved to requestSave's background pass.
    return null;
  }

  // Task 267: the language dropdown — a closed box showing the chosen
  // country languages, opening an alphabetical list with accent-colored tick
  // marks beside the selected rows (tick sits in a reserved slot so it never
  // covers the label). Unlimited multi-select; both language lists use it.
  // Task 285 r6 (user, img_5167): a "Clear all" button now sits BESIDE the
  // filter input inside the open panel — one tap wipes every selected
  // language of THIS picker (primary or secondary) and the filter text, with
  // the panel staying open so the user can immediately re-select from the
  // full alphabetical list. Draft-only until Save, exactly like every edit.
  function subLangDropdown({ selected, onToggle, onClear, open, setOpen, query, setQuery, label }) {
    const chosen = selected.map(subLangLabel).join(", ");
    const rows = SUB_LANGS_ALPHA.filter((l) => !query || `${l.name} ${l.native} ${l.code}`.toLowerCase().includes(query.toLowerCase()));
    // Task 446 (owner img_5372: "after selecting country languages its
    // showing this, going outside of the box"): the closed box's value is
    // one long nowrap line, and its INTRINSIC min-content (measured 661px at
    // 6 Arabic picks on a 390px viewport) propagated up through block
    // ancestors into the AI card's implicit auto grid track — the track's
    // min = max(item min-content) = 730px, so EVERY row of the card
    // overflowed the phone screen. The wrapper now carries .sub-dd-wrap:
    // contain:inline-size zeroes the wrapper's intrinsic width contribution
    // (the box still renders stretch-width and the value still ellipsizes),
    // so no future container can inherit the nowrap width again.
    return h("div", { className: "sub-dd-wrap" },
      h("button", {
        type: "button",
        className: "sub-dd-box",
        "aria-haspopup": "listbox",
        "aria-expanded": open,
        title: chosen || undefined,
        onClick: () => { setOpen(!open); if (!open) setQuery(""); },
        /* Task 591 (walk-verified): Escape now closes an open dropdown from its
           toggle button too (the panel below handles the filter/option path). */
        onKeyDown: (e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } },
      },
        h("span", { className: "sub-dd-value", style: !chosen ? { color: "var(--muted)" } : null }, chosen || label),
        h(ChevronDown, { size: 15, style: { flex: "none", color: "var(--muted)", transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" } }),
      ),
      open ? h("div", { className: "sub-dd-backdrop", onClick: () => setOpen(false) }) : null,
      open ? h("div", { className: "sub-dd-panel", role: "listbox", "aria-multiselectable": "true", "aria-label": label,
        /* Task 541 bug hunt: keyboard walk for the option rows (they are focusable now). */
        onKeyDown: (e) => {
          /* Task 591 (walk-verified): Escape closed nothing here — the panel was
             keyboard-walkable (Task 541) but only backdrop/toggle clicks closed
             it. Escape now closes the open panel (same pattern as the scenario
             picker's Escape law at module top; stopPropagation keeps any other
             Escape consumer out of the way). */
          if (e.key === "Escape") { e.stopPropagation(); setOpen(false); return; }
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          const opts = [...e.currentTarget.querySelectorAll('[role="option"]')];
          if (!opts.length) return;
          e.preventDefault();
          const i = opts.indexOf(document.activeElement);
          const next = e.key === "ArrowDown" ? (i + 1) % opts.length : (i <= 0 ? opts.length - 1 : i - 1);
          try { opts[next].focus({ preventScroll: true }); } catch (err) { opts[next].focus(); }
        } },
        h("div", { className: "sub-dd-filterrow" },
          h("input", { type: "text", value: query, placeholder: "Filter languages…", "aria-label": `Filter ${label}`, className: "sub-dd-filter", autoFocus: true, onChange: (e) => setQuery(e.target.value) }),
          h("button", {
            type: "button",
            className: "sub-dd-clear",
            disabled: !selected.length,
            title: "Remove every selected language in this list — then pick again from scratch",
            "aria-label": `Clear all selected ${label}`,
            onClick: () => { if (onClear) onClear(); setQuery(""); },
          }, selected.length ? `Clear all (${selected.length})` : "Clear all"),
        ),
        rows.length ? rows.map((l) => {
          const active = selected.includes(l.code);
          return h("div", {
            key: l.code,
            role: "option",
            "aria-selected": active,
            className: `sub-dd-row${active ? " is-active" : ""}`,
            title: `${l.name} — ${l.native} (${l.code})`,
            /* Task 541 bug hunt: the language pickers were mouse/touch-only — the option rows
               were plain divs with no focus or key handling, so keyboard users could not pick
               a primary/secondary/learn/target language at all (WCAG 2.1.1). The rows are now
               focusable and toggle on Enter/Space; the panel walks them with ArrowUp/Down. */
            tabIndex: -1,
            onClick: () => onToggle(l.code),
            onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(l.code); } },
          },
            /* Task 591 (walk-verified): when the native name equals the English
               name (Afrikaans, Hawaiian, …) the muted echo rendered the word
               twice ("Afrikaans Afrikaans") — show it only when it differs. */
            h("span", { className: "sub-dd-name" }, l.name,
              l.native && l.native.toLowerCase() !== String(l.name).toLowerCase() ? h("span", { className: "sub-dd-native" }, l.native) : null),
            h("span", { className: "sub-dd-tick" }, active ? h(Check, { size: 15 }) : null),
          );
        }) : h("div", { className: "sub-dd-empty" }, "No language matches that filter"),
      ) : null,
    );
  }
  // Task 267: one shared subtitle-draft reset — used by sign-out AND
  // reset-to-defaults. Fixes the Task 266 gap where provider keys, language
  // lists and the dual toggle survived both paths (a reset that kept API
  // keys was never a reset).
  function resetSubtitleDraftSettings() {
    setSubKeys({ subsource: "", subdl: "", wyzie: "", jimaku: "", subsro: "" });
    setSubTest(null);
    setSubTestSig("");
    setSubPrimaryLangs(["en"]);
    setSubSecondaryLangs([]);
    setSubDual(false);
    setSubTypes({ translated: true, retail: true, machine: true, forced: true });
    setSubHi("include");
    setSubPlatform("app");
    // Task 426/428: translation state resets with the rest of the draft.
    setTrEnabled(false);
    setTrProvider("gemini");
    setTrKeys({});
    setTrMulti(false);
    setTrProviders([]);
    setTrCustomUrl("");
    setTrCustomModel("");
    // Task 429: the learn pair resets with it.
    setTrLearnEnabled(false);
    setTrLearnLangs([]);
    // Task 432: the explicit target picks reset with it.
    setTrTargets([]);
    setTrTest({});
    setTrTesting(null);
    /* Task 541 bug hunt: the model picks + the model LISTS and the tested-signature refs
       survived every reset — sign out of account A (model pick saved, key tested) into a
       fresh screen and account B's first Save carried A's tr_model_* (buildConfig reads
       trModels), and a re-pasted same-value key read "Untested" forever (the hydration
       effect saw its stale sig in the ref and refused to re-fire). */
    setTrModels({});
    setTrModelLists({});
    subTestedSigsRef.current = {};
    trTestedSigsRef.current = {};
    setSubLangQueryP("");
    setSubLangQueryS("");
    setSubLangQueryL("");
    setSaveGateMsg(null);
    setSubDdOpen({ p: false, s: false, l: false, t: false }); // Task 537: the t slot resets too (the initial state carries it)
  }
  // Task 285 r5: PENDING-SAVE RECOVERY. A Save whose PUT died to a cold-start
  // 5xx or a dead network AFTER the payload was built is stashed here and
  // auto-flushed on the next signed-in session open — the "I typed 4 keys and
  // toggled dual, the row still resolves zeros" incident can then never leave
  // data stranded on the device with no trace and no recovery path.
  // (Task 384: stashPendingAccountSave moved next to fetchResilient — it is
  // async now and stores huge configs gzip+base64 so the localStorage quota
  // can no longer silently eat the recovery contract.)
  function clearPendingAccountSave() {
    try { localStorage.removeItem(LS.pendingSave); } catch {}
  }
  // Task 384: the async stash — huge configs store gzip+base64 ("gz1:")
  // so the ~5MB localStorage quota cannot silently eat the recovery
  // contract exactly when it is needed; the flush reads both shapes and
  // the callers report honestly whether the stash actually persisted.
  async function stashPendingAccountSave(config) {
    try {
      const uuid = accountRef.current?.uuid;
      if (!uuid || !config) return false;
      const json = JSON.stringify({ uuid, config, baseVersion: accountBaseRef.current || null, at: Date.now() });
      if (json.length > 1048576 && typeof CompressionStream !== "undefined") {
        try { localStorage.setItem(LS.pendingSave, "gz1:" + bytesToBase64(await gzipString(json))); return true; }
        catch { /* fall through to the raw form */ }
      }
      localStorage.setItem(LS.pendingSave, json);
      return true;
    } catch { return false; }
  }
  async function flushPendingAccountSave(uuid, password) {
    let entry = null;
    try {
      const rawStash = localStorage.getItem(LS.pendingSave) || "null";
      // Task 384: v2 stashes are gzip+base64 ("gz1:…") — decode before parse.
      // A gz1 stash cannot exist on a browser without DecompressionStream (the
      // writer requires CompressionStream, the same gate class), so this guard
      // never orphans a decodable entry.
      if (rawStash.startsWith("gz1:")) {
        if (typeof DecompressionStream === "undefined") return;
        entry = JSON.parse(await gunzipBytes(base64ToBytes(rawStash.slice(4))));
      } else {
        entry = JSON.parse(rawStash);
      }
    } catch { entry = null; }
    if (!entry || typeof entry !== "object") return;
    if (entry.uuid !== uuid || !entry.config || typeof entry.config !== "object") { clearPendingAccountSave(); return; }
    // Task 285 r7: STALE-STASH GUARD. The stash replays a payload that was
    // typed at `entry.at`; if the server row has moved PAST that moment (a
    // rescue save, another device, the tab that actually succeeded), the
    // stash is OLDER STATE — publishing it would silently re-zero the row
    // (the measured r6→r6b flip-flop: keys>0 observed, then zeros again).
    // The server's configVersion is epoch-ms stamped on every save, so a
    // simple clock compare decides; a stale stash is dropped with a visible
    // note instead of overwriting newer bytes.
    if (Number(entry.at || 0) > 0 && Number(serverConfigVersionRef.current || 0) > Number(entry.at)) {
      clearPendingAccountSave();
      setAccountMsg({ kind: "warn", text: "An earlier change that failed to save was kept on this device, but the server already holds a newer configuration — the older copy was discarded to protect it." });
      return;
    }
    try {
      // Task 384: the replayed payload rides the gzip transport like a live
      // save (the user's stuck device stash predates the fix and is exactly
      // the multi-MB class that could never land as raw JSON). A stash beyond
      // the server's own ceiling is dropped with the honest reason instead of
      // retrying a payload that can never land.
      const flushReq = await buildJsonRequest(JSON.stringify({ config: entry.config, password, baseVersion: entry.baseVersion || undefined }));
      if (flushReq.bytes > MAX_REQUEST_CONFIG_BYTES) {
        clearPendingAccountSave();
        setAccountMsg({ kind: "warn", text: "An earlier change that failed to save was larger than the server accepts, so it was discarded — press Save Configuration to store your current settings." });
        return;
      }
      const res = await fetchResilient(`/api/config/update/${encodeURIComponent(uuid)}`, {
        method: "PUT", headers: flushReq.headers,
        body: flushReq.body,
      }, { onRetry: (n, st) => setAccountMsg({ kind: "warn", text: `Server waking up${st ? ` (HTTP ${st})` : " — not responding"} — recovering your last save (retry ${n + 1}/8)…` }) });
      if (res.ok) {
        const j = await res.json().catch(() => ({}));
        if (Number(j.configVersion)) accountBaseRef.current = Number(j.configVersion);
        if (Number(j.configVersion)) serverConfigVersionRef.current = Number(j.configVersion);
        clearPendingAccountSave();
        // r30: the recovered save is a real save — its entries may push.
        activityPushGateRef.current = true;
        scheduleActivitySync(800);
        const landed = j.subtitleState || null;
        if (landed) serverSubStateRef.current = landed;
        setSavedBaseline(stableConfigJson(entry.config));
        setAccountMsg({ kind: "ok", text: "Recovered the configuration change that failed to save earlier — it is now on the server and every device using this UUID is up to date." + (landed ? ` Subtitles: ${landed.keys} key(s) · primary ${landed.primary.join(", ") || "none"} · secondary ${landed.secondary.join(", ") || "none"} · dual ${landed.dual ? "on" : "off"}.` : "") });
      } else {
        // 401/403/409/413: stale base, wrong password, or a size refusal — the
        // stash can never land as-is (413 is DETERMINISTIC, not a cold start);
        // drop it and let the user's next explicit Save (which sees the fresh
        // on-screen state) do the durable write.
        clearPendingAccountSave();
        if (res.status === 409) setAccountMsg({ kind: "warn", text: "A change from an earlier session could not be recovered (the account changed elsewhere meanwhile) — press Save Configuration to store the current settings." });
        else if (res.status === 413) setAccountMsg({ kind: "warn", text: (await res.json().catch(() => ({})))?.error || "An earlier change was too large to recover and was discarded — press Save Configuration to store the current settings." });
      }
    } catch { /* keep the stash — the next signed-in open flushes it */ }
  }
  // Task 285 r5: the login-time rescue card's action — put the device's
  // subtitle settings back into the editor and immediately run the normal
  // Save flow (requestSave → live key test gate → update-in-place), so the
  // account row is repaired through the exact same verified path as a manual
  // save. State setters batch → the effect watching subRescue fires once on
  // the fresh render and presses Save with the restored values.
  function restoreSubRescue() {
    if (!subRescue) return;
    setSubKeys({ subsource: "", subdl: "", wyzie: "", jimaku: "", subsro: "", ...(subRescue.keys || {}) });
    setSubPrimaryLangs(Array.isArray(subRescue.primary) && subRescue.primary.length ? subRescue.primary : ["en"]);
    setSubSecondaryLangs(Array.isArray(subRescue.secondary) ? subRescue.secondary : []);
    setSubDual(!!subRescue.dual);
    setSubtitlesDisabled(!!subRescue.disabled);
    subRescueSaveRef.current = true;
    setSubRescue(null);
    setAccountMsg({ kind: "warn", text: "Restoring your subtitle settings to the account…" });
  }
  useEffect(() => {
    if (!subRescueSaveRef.current) return;
    subRescueSaveRef.current = false;
    if (!canGenerate) {
      setAccountMsg({ kind: "warn", text: "Subtitle settings restored into this draft — select at least one source and one quality, then press Save Configuration to publish them to your account." });
      return;
    }
    void requestSave();
  }, [subRescue]);
  // The card itself — rendered at the top of the Overview save area and the
  // Subtitles tab so it is unmissable right after the login that found it.
  const subRescueCard = () => !subRescue ? null : h("div", { className: "auth-error", role: "status", style: { marginBottom: "12px", borderColor: "var(--warn, #d97706)" } },
    h("div", { style: { display: "grid", gap: "10px" } },
      h("span", { style: { display: "block", lineHeight: 1.55 } },
        `Your account has NO subtitle settings saved on the server (0 keys · no languages · dual off), but this device still holds your settings: ${subRescue.keys ? Object.values(subRescue.keys).filter((v) => String(v || "").trim()).length : 0} API key(s) · primary ${(subRescue.primary || []).join(", ") || "none"} · secondary ${(subRescue.secondary || []).join(", ") || "none"} · dual ${subRescue.dual ? "on" : "off"}. They were never saved — restore them to your account so your addon picks them up.`),
      // Task 285 r6: name the target account — the divined failure class is
      // a dashboard signed into UUID A while the installed addon serves UUID
      // B (B's row stays zeros no matter how often A saves). Showing the
      // uuid lets the user match it against their addon URL before pressing
      // Restore.
      subRescue.uuid ? h("span", { style: { display: "block", color: "var(--muted)", fontSize: "0.78rem", wordBreak: "break-all" } }, `Target account: ${subRescue.uuid} — if your installed addon URL shows a different UUID, log into that one instead (or re-install the addon from this account's Install URL).`) : null,
      h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
        h("button", { type: "button", className: "button primary", style: { padding: "8px 14px" }, onClick: restoreSubRescue }, "Restore subtitle settings to account"),
        h("button", { type: "button", className: "button", style: { padding: "8px 14px" }, onClick: () => setSubRescue(null) }, "Dismiss"),
      ),
    ));
  // Task 285 r6: the banner's baseline is TARGET-AWARE. While a version is
  // the armed edit target, compare the screen against THAT version's last
  // known saved subtitle state; otherwise compare against the main account's
  // server copy exactly as before. A missing version entry (never activated
  // this session) falls back to the main state — conservative, and the
  // activation path below always fills it before the screen can diverge.
  function activeSubBaseline() {
    if (versionFollowArmed && activatedVersionId) {
      const v = versionSubBaselineRef.current[activatedVersionId];
      if (v) return v;
    }
    return serverSubStateRef.current;
  }
  const subSaveWarnRef = useRef(null);
  async function requestSave() {
    if (!canGenerate || savingCfg || subGateChecking) return;
    setAccountMsg(null);
    setSaveGateMsg(null);
    setSaveGateWipe(null);
    subSaveWarnRef.current = null;
    // Task 457 (owner: "fix it also to instantly without breaking sync"): the
    // save press no longer waits on the LIVE provider key test — that await
    // ran on EVERY save with pasted keys whose verdicts had gone stale (the
    // "Checking subtitle keys…" spinner before the request even started).
    // The blocking rung is now the wipe guard ALONE (a pure local compare —
    // instant). When pasted keys exist and their verdicts are stale, the live
    // test fires in the BACKGROUND once the save is already in flight and its
    // all-rejected warning surfaces when it lands — same honest text, the
    // Task-285-r18 keyless layers already make the test non-fatal.
    setSubGateChecking(true);
    let gate = null;
    try { gate = ensureSubtitleWipeGuard(); } catch { gate = null; }
    setSubGateChecking(false);
    if (gate && gate.block) {
      setSaveGateMsg(gate.block);
      setSaveGateWipe(gate.wipe || null);
      setAccountMsg({ kind: "err", text: gate.block });
      return;
    }
    if (accountRef.current?.uuid) { void saveToAccount(); }
    else { setPw1(""); setPw2(""); setPw1Show(false); setPw2Show(false); setPwDialogOpen(true); }
    if (!subtitlesDisabled) {
      const setIds = SUB_KEY_IDS.filter((id) => (subKeys?.[id] || "").trim());
      if (setIds.length && subTestSig !== subKeysSignature()) {
        void runLiveKeyTest().then((verdicts) => {
          const anyValid = setIds.some((id) => verdicts?.[id]?.valid);
          if (!anyValid) {
            setAccountMsg({ kind: "warn", text: "Saved — but every pasted API key was rejected by its provider. The built-in keyless layers still serve subtitles; fix or remove the keys in the Subtitles tab." });
            setChipNote({ kind: "warn", text: "Subtitle keys rejected" });
          }
        }).catch(() => { /* the Subtitles tab's own Test button covers probe failures */ });
      }
    }
  }
  async function saveToAccount() {
    setSavingCfg(true); setAccountMsg(null);
    let builtConfig = null;
    try {
      // Task 240 (user: "Make only show and get configured as per the config
      // version … all the config version are just using main configured
      // setting"): an ACTIVATED version targets THE VERSION ONLY. The old
      // behavior also saved the version's draft into the MAIN config — every
      // version edit stomped the main AIO bytes and every copy converged to
      // the same settings. Now: armed → publish into the version (its own
      // store entry + the durable library), main untouched. Deactivate on
      // the card returns to editing the main configuration.
      if (versionFollowArmed && activatedVersionId) {
        const version = localVersions.find((v) => v.id === activatedVersionId);
        const follow = draftSnapshotForActivatedVersion();
        if (!version || !follow) {
          // Task 285 r6: "already up to date" means the screen IS the saved
          // copy — re-scope this version's unsaved-banner baseline from the
          // live draft so a stale baseline (e.g. the version was edited on
          // another device and re-synced) can never keep the banner up after
          // an honest press of Save.
          if (version) {
            versionSubBaselineRef.current = { ...versionSubBaselineRef.current, [version.id]: subStateFromConfigMap(applyLiveFormatterPair(buildConfig())) };
          }
          setAccountMsg({ kind: "ok", text: `"${version?.label || "This version"}" is already up to date — its addon serves exactly these settings.` });
          setChipNote({ kind: "ok", text: "Version up to date ✓" });
          setSavingCfg(false);
          return;
        }
        const followRes = await applyVersionFollow(follow);
        const ok = followRes?.libOk;
        const label = version.label || "version";
        if (ok) {
          logChange(`Saved into "${label}"`); // r25 Recent changes
          commitBadgePack(); // Task 515: a Save press is a Save press — the staged pack commits here too
          setAccountMsg({ kind: "ok", text: `Saved into "${label}" — its addon now serves exactly these settings. Your main configuration was not changed.` });
          setChipNote({ kind: "ok", text: `Saved into ${label} ✓` });
        } else if (followRes?.stale) {
          // Task 388 (P3 hunt): honest 409 — the library changed in another
          // session while this tab was armed; this write was REFUSED (the
          // other session's rename/delete survives) — same message class as
          // persistLibraryToServer's r19 guard.
          setAccountMsg({ kind: "warn", text: `The version library changed in another tab or device, so "${label}" was not updated — reload the page to pick up the latest versions, then press Save into it again.` });
          setChipNote({ kind: "err", text: "Library changed elsewhere" });
        } else {
          setAccountMsg({ kind: "err", text: `Saved into "${label}" on the live addon store, but the server library could not be updated — the change may revert on the next restart. Check your connection and press Save again.` });
          setChipNote({ kind: "err", text: "Library save failed" });
        }
        setSavingCfg(false);
        return;
      }
      const config = applyLiveFormatterPair(buildConfig());
      builtConfig = config;
      // Task 384: the durable save rides the gzip transport — pre-flight the
      // server's own ceiling with an honest message (never a doomed send),
      // then send (compressed when large). See buildJsonRequest above.
      const updateReq = await buildJsonRequest(JSON.stringify({ config, password: account.password, baseVersion: accountBaseRef.current || undefined }));
      if (updateReq.bytes > MAX_REQUEST_CONFIG_BYTES) {
        setAccountMsg({ kind: "err", text: `Configuration too large to save — the request is ${(updateReq.bytes / 1048576).toFixed(1)}MB, over the ${Math.round(MAX_REQUEST_CONFIG_BYTES / 1048576)}MB limit. Shorten templates or trim config-version snapshots, then save again.` });
        setChipNote({ kind: "err", text: "Config too large" }); setSavingCfg(false); return;
      }
      let res = await fetchResilient(`/api/config/update/${encodeURIComponent(accountRef.current.uuid)}`, {
        method: "PUT", headers: updateReq.headers,
        body: updateReq.body,
      }, { onRetry: (n, st) => setAccountMsg({ kind: "warn", text: `Server waking up${st ? ` (HTTP ${st})` : " — not responding"} — retrying (${n + 1}/8)…` }) });
      let j = await res.json().catch(() => ({}));
      // Task 485 (owner: "fix it to save in any multiple mobile, any multiple tabs or any other multiple devices, but it should be logged in using same uuid credentials and password no matter which device"): the stale-save 409 used to dead-end the Save press — a second device/tab that saved first forced a manual page reload before ANY save could land. The 409 body carries the server's current configVersion (accountRejectStaleSave), so the SAME explicit Save now auto-heals: ONE retry anchored to that fresh base — the user's last Save press wins, no reload, and the other device's bytes stay in its version-library snapshots. A second 409 (another save raced the heal itself) falls through to the honest error below.
      let autoHealed = false;
      if (res.status === 409 && Number(j?.configVersion) > 0) {
        const healReq = await buildJsonRequest(JSON.stringify({ config, password: account.password, baseVersion: Number(j.configVersion) }));
        if (healReq.bytes <= MAX_REQUEST_CONFIG_BYTES) {
          setAccountMsg({ kind: "warn", text: "Another device saved newer settings — applying your save as the latest…" });
          const healed = await fetchResilient(`/api/config/update/${encodeURIComponent(accountRef.current.uuid)}`, {
            method: "PUT", headers: healReq.headers,
            body: healReq.body,
          }, { onRetry: (n, st) => setAccountMsg({ kind: "warn", text: `Server waking up${st ? ` (HTTP ${st})` : " — not responding"} — retrying (${n + 1}/8)…` }) });
          if (healed.status !== 409) { res = healed; j = await healed.json().catch(() => ({})); autoHealed = res.ok; }
        }
      }
      if (res.status === 409) { setAccountMsg({ kind: "err", text: j?.error || "This configuration changed on another device — load it first, then save again." }); setChipNote({ kind: "err", text: "Changed elsewhere — load it first" }); setSavingCfg(false); return; }
      if (res.status === 413) {
        // Task 384: a size refusal is DETERMINISTIC — the payload can never
        // land, so next-login auto-recovery would only replay the failure.
        // Drop any pending stash and say what to do instead.
        clearPendingAccountSave();
        setAccountMsg({ kind: "err", text: (j?.error || "Save failed (413).") + " Nothing was lost — your settings stay in this editor; shorten templates or trim version snapshots, then save again." });
        setChipNote({ kind: "err", text: "Save failed" }); setSavingCfg(false); return;
      }
      if (!res.ok) {
        // Task 285 r5: a cold-start 5xx that exhausted every retry must not
        // swallow the payload — stash it so the next signed-in open auto-
        // recovers, and say so instead of a bare "Save failed".
        if (res.status >= 500) {
          const stashed = await stashPendingAccountSave(config);
          setAccountMsg({ kind: "err", text: (j?.error || `Save failed (${res.status}).`) + (stashed ? " Your change is kept on this device and will be saved to the server automatically the next time you open the dashboard signed in." : " Your change is still in this editor — press Save Configuration again to retry.") });
        } else {
          setAccountMsg({ kind: "err", text: j?.error || `Save failed (${res.status}).` });
        }
        setChipNote({ kind: "err", text: "Save failed" }); setSavingCfg(false); return;
      }
      clearPendingAccountSave();
      accountBaseRef.current = Number(j.configVersion) || accountBaseRef.current;
      if (Number(j.configVersion)) serverConfigVersionRef.current = Number(j.configVersion);
      // Task 196: the server bridged the saved config into the live store
      // (configSync.setConfig inside the update route) — no client POST.
      // Record the baseline so the Sync card flips to "All changes saved".
      setSavedBaseline(stableConfigJson(config));
      // Task 240: keep the Deactivate restore point fresh — the next
      // activation must return to the JUST-SAVED main bytes.
      mainDraftBeforeActivationRef.current = config;
      // Task 285 r4 (img_5164/5165): VERIFY what actually landed. The server
      // echoes the persisted config's subtitle summary; if it disagrees with
      // what this client just sent, the save is NOT silent-good — say so and
      // ask for another save. Otherwise enumerate what the account now
      // carries, so "saved" can never again mean "the screen had 4 valid keys
      // while the row stored zero".
      const sent = subStateFromConfigMap(config);
      const landed = j.subtitleState || null;
      serverSubStateRef.current = sent;
      if (landed && !subStatesEqual(landed, sent)) {
        setAccountMsg({ kind: "err", text: `Saved, but your subtitle settings did NOT fully reach the server (server has: ${landed.keys} keys · ${landed.primary.join(", ") || "none"} · ${landed.secondary.join(", ") || "no secondary"} · dual ${landed.dual ? "on" : "off"}). Press Save again.` });
        setChipNote({ kind: "err", text: "Subtitle settings missing — save again" });
        setSavingCfg(false);
        return;
      }
      const subSummary = sent.keys || sent.primary.length || sent.secondary.length || sent.dual
        ? ` Subtitles: ${sent.keys} provider key${sent.keys === 1 ? "" : "s"} · primary ${sent.primary.join(", ") || "none"} · secondary ${sent.secondary.join(", ") || "none"} · dual ${sent.dual ? "ON" : "off"}.`
        : "";
      logChange("Saved configuration to server"); // r25 Recent changes
      // r30: THIS save's session entries (the changes it covers + this line)
      // may now reach the server ledger — open the one-shot push gate.
      activityPushGateRef.current = true;
      scheduleActivitySync(800);
      commitBadgePack(); // Task 515: the Save press commits the Stream Badge pack too (the staging law)
      setAccountMsg({ kind: "ok", text: `Configuration saved — every device using this UUID is up to date.${autoHealed ? " Your save is the latest — another device had saved newer settings meanwhile." : ""}${subSummary}` });
      setChipNote({ kind: "ok", text: "Saved ✓" });
      if (subSaveWarnRef.current) { setAccountMsg({ kind: "warn", text: subSaveWarnRef.current }); subSaveWarnRef.current = null; }
    } catch (e) {
      // Task 285 r5: network-class death after retries — the payload was
      // fully built; stash it for the next-session auto-recovery.
      if (builtConfig) {
        const stashed = await stashPendingAccountSave(builtConfig);
        setAccountMsg({ kind: "err", text: "Save failed: " + (e?.message || e) + (stashed ? " Your change is kept on this device and will be saved to the server automatically the next time you open the dashboard signed in." : " Your change is still in this editor — press Save Configuration again to retry.") });
      } else {
        setAccountMsg({ kind: "err", text: "Save failed: " + (e?.message || e) });
      }
      setChipNote({ kind: "err", text: "Save failed" });
    }
    setSavingCfg(false);
  }
  async function createConfiguration() {
    if (savingCfg || pw1.length < 6 || pw1 !== pw2) return;
    setSavingCfg(true); setAccountMsg(null);
    try {
      // Task 235: same follow as saveToAccount — a fresh account save also
      // publishes the activated version's snapshot (anonymous sessions can
      // hold local versions; the created account must carry the healed copy).
      const follow = draftSnapshotForActivatedVersion();
      const config = withFollowedLibrary(applyLiveFormatterPair(buildConfig()), follow);
      // Task 384: the create flow rides the same gzip transport + honest
      // pre-flight as the update-in-place save above.
      const createReq = await buildJsonRequest(JSON.stringify({ config, password: pw1, addonPassword: accountAddonPassword || undefined, securityEmail: pwEmail.trim() || undefined }));
      if (createReq.bytes > MAX_REQUEST_CONFIG_BYTES) {
        setAccountMsg({ kind: "err", text: `Configuration too large to save — the request is ${(createReq.bytes / 1048576).toFixed(1)}MB, over the ${Math.round(MAX_REQUEST_CONFIG_BYTES / 1048576)}MB limit. Shorten templates or trim config-version snapshots, then try again.` });
        setSavingCfg(false); return;
      }
      // Task 285 r4: cold-start resilient (same contract as saveToAccount).
      const res = await fetchResilient("/api/config/save", {
        method: "POST", headers: createReq.headers,
        // Task 285 r13: the OPTIONAL security email rides along (empty →
        // undefined → server stores null; the account then simply can't use
        // the email reset path — the dialog warned about that at signup).
        body: createReq.body,
      }, { onRetry: (n, st) => setAccountMsg({ kind: "warn", text: `Server waking up${st ? ` (HTTP ${st})` : " — not responding"} — retrying (${n + 1}/8)…` }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setAccountMsg({ kind: "err", text: j?.error || `Save failed (${res.status}).` }); setSavingCfg(false); return; }
      accountBaseRef.current = Number(j.configVersion) || null;
      if (Number(j.configVersion)) serverConfigVersionRef.current = Number(j.configVersion);
      // Task 196: baseline from the exact config that was saved; the server
      // bridged it into the store already. Task 235: the baseline is the
      // PATCHED payload (healed library) — the state follows via
      // applyVersionFollow below, so the Sync card must compare against
      // what actually landed on the server.
      accountApplyAuth(j.userUUID, pw1);
      // r30: account CREATION is itself a save — this session's entries (the
      // changes the new account was created from) may reach the ledger.
      activityPushGateRef.current = true;
      setSavedBaseline(stableConfigJson(config));
      // Task 285 r4: the freshly created account's server copy is exactly
      // this payload — baseline the banner compare against it too.
      serverSubStateRef.current = subStateFromConfigMap(config);
      if (follow) applyVersionFollow(follow);
      setPwDialogOpen(false); setPw1(""); setPw2(""); setPwEmail("");
      logChange("Created account — configuration saved"); // r25 Recent changes
      commitBadgePack(); // Task 515: account creation is a save — the staged pack commits too
      setAccountMsg({ kind: "ok", text: "Configuration saved to the server under a fresh UUID. Store the UUID and password somewhere safe — you need both to get back in." });
      if (subSaveWarnRef.current) { subSaveWarnRef.current = null; } // fresh UUID has no keys yet — the Subtitles tab copy covers it
    } catch (e) { setAccountMsg({ kind: "err", text: "Save failed: " + (e?.message || e) }); }
    setSavingCfg(false);
  }
  function openLogin(prefillUuid) {
    setLoginUuid(prefillUuid || ""); setLoginPw(""); setLoginPwShow(false); setAccountMsg(null);
    setLoginUuidLocked(false);
    // r19 P0 fix: the leftover setResumeLogin call here referenced a state
    // REMOVED with the r18 session-resume teardown — openLogin threw a
    // ReferenceError on EVERY login path (gear deep link effect, topbar
    // Log-in, Overview Load Configuration). The gear effect crash unmounted
    // the whole tree (permanent blank page); button paths never opened the
    // dialog. Line deleted; behavior = plain login dialog only.
    setLoginOpen(true);
  }
  async function loadConfiguration() {
    const uuid = loginUuid.trim();
    if (loadingCfg || !uuid || !loginPw) return;
    setLoadingCfg(true); setAccountMsg(null);
    try {
      // Task 285 r4: cold-start resilient login — the user-reported "first
      // attempt 502, second attempt logged in" flow now self-heals with a
      // visible waking note instead of dying on attempt one.
      // Task 586: the login opts into the WAKE-PROBE phase (wakeProbeMs) —
      // during a Render cold boot the fetch light-probes /manifest.json every
      // 2.5s and fires the real login the moment the server answers, so the
      // boot can no longer outlive the retry budget (the "more than a minute
      // and still not logging" class). onWake gives live elapsed-time progress.
      const loginWakeT0 = Date.now();
      const res = await fetchResilient(`/api/config/load/${encodeURIComponent(uuid)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: loginPw, addonPassword: accountAddonPassword || undefined }),
      }, {
        wakeProbeMs: 240000,
        onRetry: (n, st) => setAccountMsg({ kind: "warn", text: `Server waking up${st ? ` (HTTP ${st})` : " — not responding"} — will log in the moment it responds…` }),
        onWake: (ms) => setAccountMsg({ kind: "warn", text: `Server waking up — logging in the moment it responds (${Math.round(ms / 1000)}s)…` }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setAccountMsg({ kind: "err", text: j?.error || `Load failed (${res.status}).` }); setLoadingCfg(false); return; }
      // Task 285 r7: stamp the server's durable version — the stale-stash
      // guard compares every pending stash against this the moment the
      // session signs in.
      serverConfigVersionRef.current = Number(j.config?.configVersion) || serverConfigVersionRef.current;
      // Task 240: capture the login-time bytes BEFORE the restore — the MAIN
      // config becomes the Deactivate path's restore point, and a restored
      // Activated marker schedules its GENUINE reactivation (the version's
      // own settings become the draft; the card stops lying). A gear deep
      // link skips the marker reactivation — the deep link names its own
      // version and that activation wins.
      const restoredMarker = (typeof j.config?.activated_version_id === "string"
        && Array.isArray(j.config?.local_versions)
        && j.config.local_versions.some((v) => v && v.id === j.config.activated_version_id))
        ? j.config.activated_version_id
        : null;
      mainDraftBeforeActivationRef.current = j.config || null;
      // Task 271 (user: "i opened the gear icon from main addon not the
      // configured id … showing the another configured movies and series
      // config version which i installed later"): the MAIN addon's own gear
      // deep link — /stremio/<uuid>/configure with NO ?version= (exactly the
      // configURL the main manifest advertises) — is an identity just like a
      // version deep link: this gear belongs to the MAIN addon, so the login
      // must land on the MAIN configuration. A version installed LATER used
      // to hijack this login twice over: the durable Activated marker
      // restored its badge and reactivated its snapshot (Task 240 path, incl.
      // the library restore inside applyServerConfig), and the freshest
      // manifest add-gesture stamp activated it again (Task 241 path). Both
      // stay DORMANT here and the marker is stripped from the IN-MEMORY
      // restore only — the saved marker in the database is untouched, and
      // each version addon's own gear still names itself (?version= since
      // Task 232, the path slug since Task 226 — Task 272) and activates
      // itself exactly as before. A foreign-uuid login on this page keeps
      // the plain-login behavior (the gear identity names its own account).
      // Task 272: urlGearSlug present means a VERSION addon's gear on the old
      // path form — NEVER the main gear (the main configURL has no slug).
      const mainGearDeepLink = Boolean(urlConfigUuid) && !urlVersionParam && !urlGearSlug && uuid === urlConfigUuid;
      const restoreConfig = mainGearDeepLink && j.config && typeof j.config === "object"
        ? { ...j.config, activated_version_id: null }
        : (j.config || null);
      // Task 285 r5: capture the DEVICE's subtitle state BEFORE the server
      // restore overwrites it. If the server row resolves all-empty while
      // this device held a configured draft (the img_5164/5165 data-loss
      // class), the login offers a one-click restore+save instead of
      // silently clobbering the device's settings with the empty copy.
      const preLoginSubRescue = {
        keys: { ...(subKeys || {}) },
        primary: [...(subPrimaryLangs || [])],
        secondary: [...(subSecondaryLangs || [])],
        dual: !!subDual,
        disabled: !!subtitlesDisabled,
      };
      const serverSubState = j.subtitleState || subStateFromConfigMap(restoreConfig || {});
      // Task 285 r6: the rescue must fire only when the DEVICE holds settings
      // that are WORTH restoring — not the boot defaults. The old check
      // counted primary=["en"] (the factory default every fresh page boots
      // with) as "configured", so a user who opened the dashboard fresh and
      // logged into a zero-row account got a rescue card offering to
      // "restore" defaults — noise that dilutes the one real card. Now:
      // a provider key, a secondary language, dual on, or a non-default
      // primary list (anything beyond the lone "en") counts as configured.
      const deviceKeysSet = Object.values(preLoginSubRescue.keys || {}).some((v) => String(v || "").trim());
      const primaryIsBareDefault = preLoginSubRescue.primary.length === 1 && preLoginSubRescue.primary[0] === "en";
      const deviceHasSubs = deviceKeysSet
        || preLoginSubRescue.secondary.length > 0
        || preLoginSubRescue.dual
        || (preLoginSubRescue.primary.length > 0 && !primaryIsBareDefault);
      const serverHasSubs = (serverSubState.keys || 0) > 0 || (serverSubState.secondary || []).length > 0
        || !!serverSubState.dual
        || ((serverSubState.primary || []).length > 0 && !(serverSubState.primary.length === 1 && serverSubState.primary[0] === "en"));
      setSubRescue(deviceHasSubs && !serverHasSubs ? { ...preLoginSubRescue, uuid: j.userUUID || uuid } : null);
      pendingMarkerReactivateRef.current = (!urlVersionParam && !urlGearSlug && !mainGearDeepLink && restoredMarker) ? restoredMarker : null;
      // Task 241: a plain login (no gear deep link) defers to the ADD-gesture
      // hint — the version whose manifest the app just fetched activates once
      // the hints response lands (the effect below). A gear deep link skips
      // this: the deep link already names its own version (version gear) or
      // the main addon (main gear — Task 271).
      pendingHintActivateRef.current = (!urlVersionParam && !urlGearSlug && !mainGearDeepLink) ? Date.now() : null;
      // Task 198: libraries:true — the login is the ONE path that restores
      // the saved config's formatter templates, versions and activated
      // marker (server copy only).
      applyServerConfig(restoreConfig || {}, { libraries: true });
      // Task 474 (owner): EVERY UUID login verifies all configured keys once —
      // subtitle providers through one batched lane, the selected AI
      // translation providers through their staggered lanes — so the chips
      // carry real-time Valid/Invalid the moment the screen lands, with no
      // manual Test press. Sig pre-marking keeps the hydration effects from
      // double-firing the same tests.
      scheduleLoginKeyTests(restoreConfig || {});
      // Task 285 r14: stash the account's stored security email — the Account
      // tab's field shows THIS ("Not set" when null) and edits save through
      // the dedicated /api/account/security-email endpoint.
      const loginEmail = typeof j.securityEmail === "string" ? j.securityEmail : "";
      setSecurityEmail(loginEmail);
      setSecurityEmailDraft(loginEmail);
      setSecurityEmailMsg(null);
      // Task 236: a fresh login disarms the draft-follow — the restored
      // draft is the MAIN config; the restored activated marker alone must
      // never publish the main draft into the version (the Task 236 clobber
      // repro). Arming happens only at real activation gestures.
      setVersionFollowArmed(false);
      accountBaseRef.current = Number(j.config?.configVersion) || null;
      accountApplyAuth(j.userUUID || uuid, loginPw);
      refreshInstallHints(); // Task 232: badge the version cards with what's actually in the app
      // Task 196 + 201: interim baseline from the SERVER copy (transport
      // keys stripped by stableConfigJson) covers the one-commit window
      // until the pendingBaselineRef effect re-baselines from the REBUILT
      // live config — the raw server JSON is not byte-comparable with
      // buildConfig() output (schema drift), and comparing across shapes
      // lit a false "Unsaved changes" on every fresh login (img 5060).
      pendingBaselineRef.current = true;
      setSavedBaseline(stableConfigJson(restoreConfig || {}));
      logChange("Signed in"); // r25 Recent changes (the restore itself is suppressed)
      setLoginOpen(false); setLoginPw("");
      setAccountMsg({ kind: "ok", text: mainGearDeepLink
        ? "Configuration loaded — this gear belongs to your main PhoeniX addon, so your MAIN configuration is active. Each config version keeps its own settings on its own addon's gear."
        : "Configuration loaded — this device now syncs with that UUID." });
    } catch (e) { setAccountMsg({ kind: "err", text: "Load failed: " + (e?.message || e) }); }
    setLoadingCfg(false);
  }
  // ── Task 453: fast-login wake pings. The moment the Load Saved
  // Configuration dialog opens, one light inbound request starts any pending
  // server wake (the user then types while the instance boots); and a resumed
  // mobile tab (iOS Safari suspends background tabs for hours) pings once per
  // 5 min so the login press never lands on a fully asleep instance.
  useEffect(() => { if (loginOpen) wakePing(true); }, [loginOpen]);
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === "visible") wakePing(false); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  // ── Task 285 r12+r13: SAFE CREDENTIAL RESET (the login dialog's "Forgot
  // password?" flow). Replaces the REMOVED addon-URL adopt feature as the
  // account-recovery path. r13 (user order): TWO-STAGE — stage 1 verifies the
  // account's SECURITY EMAIL (the optional signup field; no password needed,
  // "just to verify"), stage 2 sets the new password with a confirmation.
  // The success state surfaces a FRESH install URL because every previously
  // minted install URL (old PHX1 credential) stops authenticating by
  // design — a credential reset also revokes leaked addon URLs.
  function openResetDialog() {
    setResetUuid(loginUuid.trim());
    // Task 285 r13: two-stage flow always opens at the email verify stage.
    setResetStage("verify");
    setResetEmail(""); setResetPw(""); setResetPw2("");
    setResetPwShow(false); setResetPw2Show(false);
    setResetMsg(null); setResetResult(null); setResetUrlCopied(false);
    setLoginOpen(false);
    setResetOpen(true);
  }
  // Task 285 r13 — STAGE 1: verify the account's security email. No password
  // required (the user's exact spec: "no password required for email address,
  // just to verify"). The server's error text is shown verbatim — including
  // the mismatch error the user dictated: "Email address not verified with
  // your added security email address."
  async function verifyResetEmail() {
    if (resetBusy) return;
    const uuid = resetUuid.trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) {
      setResetMsg({ kind: "err", text: "Enter the account UUID — it is the segment of your addon URL right after /stremio/ (Stremio → Addons → PhoeniX → Details → copy the URL)." });
      return;
    }
    if (!resetEmail.trim()) {
      setResetMsg({ kind: "err", text: "Enter the security email address you added when creating this account." });
      return;
    }
    setResetBusy(true); setResetMsg(null);
    try {
      const res = await fetchResilient("/api/credential/reset/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uuid, email: resetEmail.trim() }),
      }, { onRetry: (n, st) => setResetMsg({ kind: "warn", text: `Server waking up${st ? ` (HTTP ${st})` : " — not responding"} — retrying (${n + 1}/8)…` }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setResetMsg({ kind: "err", text: j?.error || `Verification failed (${res.status}).` }); setResetBusy(false); return; }
      setResetStage("set"); setResetMsg(null); setResetBusy(false);
    } catch (e) {
      setResetMsg({ kind: "err", text: "Verification failed: " + (e?.message || e) });
      setResetBusy(false);
    }
  }
  // Task 285 r13 — STAGE 2: set the new password (+ confirmation, the user's
  // "users can add new password with confirmation password again"). The email
  // rides along and the SERVER re-verifies it — the verify stage is only UX.
  async function submitCredentialReset() {
    if (resetBusy) return;
    const uuid = resetUuid.trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) {
      setResetMsg({ kind: "err", text: "Enter the account UUID — it is the segment of your addon URL right after /stremio/ (Stremio → Addons → PhoeniX → Details → copy the URL)." });
      return;
    }
    if (!resetPw || resetPw.length < 6) {
      setResetMsg({ kind: "err", text: "Choose a new password of at least 6 characters." });
      return;
    }
    if (resetPw !== resetPw2) {
      setResetMsg({ kind: "err", text: "The confirmation password does not match the new password." });
      return;
    }
    if (!resetEmail.trim()) {
      setResetStage("verify");
      setResetMsg({ kind: "err", text: "Verify your security email first." });
      return;
    }
    setResetBusy(true); setResetMsg(null);
    try {
      const res = await fetchResilient("/api/credential/reset", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uuid, newPassword: resetPw, email: resetEmail.trim() }),
      }, { onRetry: (n, st) => setResetMsg({ kind: "warn", text: `Server waking up${st ? ` (HTTP ${st})` : " — not responding"} — retrying (${n + 1}/8)…` }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setResetMsg({ kind: "err", text: j?.error || `Reset failed (${res.status}).` }); setResetBusy(false); return; }
      setResetResult({ uuid: j.uuid || uuid, installUrl: j.installUrl || null });
      setResetBusy(false);
    } catch (e) {
      setResetMsg({ kind: "err", text: "Reset failed: " + (e?.message || e) });
      setResetBusy(false);
    }
  }
  function backToLoginAfterReset() {
    setLoginUuid(resetResult?.uuid || resetUuid.trim());
    setLoginPw("");
    setAccountMsg({ kind: "warn", text: "Password reset — sign in with your NEW password. Re-install the addon from the fresh Install URL the reset gave you: your previously installed addon URLs no longer work." });
    setResetOpen(false);
    setLoginOpen(true);
    window.setTimeout(() => {
      const el = document.getElementById("login-pw-input");
      if (el) { try { el.focus({ preventScroll: true }); } catch { el.focus(); } }
    }, 60);
  }
  // Gesture-safe copy (the r11 contract): execCommand runs synchronously
  // inside the click, so the button can never go dead like the old
  // clipboard-first handlers did. Task 396 (P3 hunt): the async clipboard
  // backup is now CONSUMED (legacy-fail + async-success reports "Copied!")
  // and a watchdog turns a hung backup into feedback — the same shape as
  // copyPlain's chain, so this button matches the site-wide contract.
  function copyResetInstallUrl() {
    if (!resetResult?.installUrl) return;
    /* Task 541 bug hunt: this timer never cleared its predecessor — a fast second press had
       the FIRST 1400ms timer wipe the second press's "Copied!" early (the Task-537 law that
       fixed copyPlain/copyAddonUrl missed this one). Same ref law as copiedFieldTimerRef. */
    if (resetUrlCopiedTimerRef.current) window.clearTimeout(resetUrlCopiedTimerRef.current);
    const done = () => { setResetUrlCopied(true); resetUrlCopiedTimerRef.current = window.setTimeout(() => { resetUrlCopiedTimerRef.current = null; setResetUrlCopied(false); }, 1400); };
    let res = null;
    try { res = copyTextSync(resetResult.installUrl); } catch {}
    if (res && res.legacyOk) { done(); return; }
    if (res && res.asyncOk) {
      const settled = { v: false };
      res.asyncOk.then(() => { settled.v = true; done(); }, () => { settled.v = true; done(); });
      window.setTimeout(() => { if (!settled.v) done(); }, 1200);
      return;
    }
    done();
  }
  function accountSignOut() {
    suppressChangeLog(); // r25: the bulk default reset is one "Signed out" entry
    accountRef.current = { uuid: null, sid: null };
    activityCredRef.current = { uuid: null, password: null }; // r26: stop the feed sync
    accountBaseRef.current = null;
    setAccount({ uuid: "", password: "", authed: false });
    // Task 285 r14: the security-email field belongs to the signed-in account
    // — sign-out clears it (like every other account-scoped state here).
    setSecurityEmail(""); setSecurityEmailDraft(""); setSecurityEmailMsg(null);
    // Task 196: signing out returns the page to a clean DEFAULT
    // configuration. The settings on screen belonged to the signed-in UUID's
    // server copy — without the session there is nothing authenticated to
    // show, and a logged-out (or new-configuration) page must never display
    // another configuration's settings. The saved configuration stays in
    // the database untouched and comes back only when its UUID + password
    // are entered again.
    // Task 198: the LIBRARIES are server-side data now — sign-out empties
    // them too (they belonged to that UUID's saved config and come back
    // with its next login). Nothing config-derived survives in the browser.
    setSelectedSources(Object.fromEntries(providers().map((p) => [p.key, true])));
    setSelectedQualities(initialSelectedQualities);
    setSubtitlesDisabled(true); // Task 285 r14: default configuration = subtitles off (new-configuration parity)
    resetSubtitleDraftSettings(); // Task 267: keys/languages/dual/trio die with the session
    /* Task 537: the saved-subtitle summaries belonged to that account — serverSubStateRef
       (the main config's server copy) and the per-version snapshots survived sign-out, so the
       Subtitles banner quoted the OLD account's keys and the wipe-gate gated a signed-out
       save against a row that no longer exists. Every other account-scoped ref is cleared
       here; these two were missed. */
    serverSubStateRef.current = null;
    versionSubBaselineRef.current = {};
    // Task 396 (P2 hunt): the FebBox ui cookie is ACCOUNT-SCOPED config data
    // (restored per-account at sign-in, persisted at save) — it dies with the
    // session too, or the next Save would silently publish the signed-out
    // account's credential into the next account's config (the exact
    // cross-contamination class the Task-198 purge was built to kill).
    setFebboxToken("");
    setDisableDirect(false);
    setQualityLimits({});
    setGroupBy("none");
    setSortBy("quality");
    setProviderOrder([]);
    setMaxTimeout(15);
    setMinSizeGb("");
    setMaxSizeGb("");
    const defPair = { name: DEFAULT_FORMATTER_TEMPLATES.name, description: DEFAULT_FORMATTER_TEMPLATES.description };
    setFormatterName(defPair.name);
    setFormatterDescription(defPair.description);
    setCommittedFormatter(defPair);
    setFormatterPreset(detectFormatterPreset(defPair.name, defPair.description));
    /* Task 541 bug hunt: the formatter PREVIEW scenario is a committed, saved setting
       (Task 508) — sign-out used to leave account A's committed scenario in the draft, so
       the anonymous install-URL segment and the next account's first Save embedded A's
       preview picks. Reset to the boot default (movie scenario, nothing committed). */
    setPreviewInput(applyScenarioInput("movie"));
    setCommittedPreviewInput(null);
    setActiveTemplateId(null);
    rememberEditingSaved(null);
    setEditorBaseline(defPair);
    setSavedTemplates([]); // Task 198: library reset — server-side data of the signed-out uuid
    setLocalVersions([]);  // Task 198: library reset — server-side data of the signed-out uuid
    setInstallHints(null); // Task 232: hints belong to the signed-out uuid too
    clearActivatedVersion(); // nothing is activated anymore — settings are defaults
    setVersionFollowArmed(false); // Task 236: sign-out disarms the draft-follow
    pendingMarkerReactivateRef.current = null; // Task 240: no marker survives sign-out
    pendingHintActivateRef.current = null; // Task 241: no add-gesture survives sign-out
    mainDraftBeforeActivationRef.current = null; // Task 240: the main bytes belonged to that session
    setSavedBaseline(null);
    // r30: the Themes look and the base theme belonged to the signed-in
    // session's view — sign-out returns them to the stock defaults too
    // (nothing config-derived survives in the browser).
    setLook({ ...LOOK_DEFAULTS });
    setTheme("dark");
    setAccountTick((t) => t + 1);
    // r30: the feed's entries belonged to that account/session — clear it;
    // the "Signed out" line below becomes the fresh feed's only entry, and
    // the push gate closes (nothing unsaved may reach the server).
    setChangeLog([]);
    activityPushGateRef.current = false;
    logChange("Signed out"); // r25 Recent changes (reference wording)
    /* Task 541 bug hunt: Reset clears this; sign-out must too — key-shaped fields stashed
       by a file import under account A otherwise ride account B's next "include keys" export. */
    importedApiKeysRef.current = null;
    setAccountMsg({ kind: "ok", text: "Signed out — this page is back to the default configuration. The saved configuration stays on the server; installed addons keep working." });
  }
  // ── Task 195: auto-open the Load Saved Configuration dialog on a gear deep
  // link. Waits for sourcesReady so the dialog appears over the REAL dashboard
  // (the loading gate would otherwise swallow it), prompts exactly once per
  // page load, and stays quiet when the very uuid is already signed in.
  useEffect(() => {
    if (!urlConfigUuid || urlLoginPromptedRef.current || !sourcesReady) return;
    urlLoginPromptedRef.current = true;
    if (accountRef.current?.uuid === urlConfigUuid) return;
    openLogin(urlConfigUuid);
    setLoginUuidLocked(true);
  }, [sourcesReady]);

  // ── r25 RECENT CHANGES: the diff engine ──
  // Runs after every commit. While the page boots (registry still loading) it
  // only re-baselines — the boot's null→all-on registry flip is not a user
  // change. A suppress flag (set by named actions) re-baselines silently.
  // Otherwise the latest snapshot is staged and a 700ms quiet window diffs
  // baseline-vs-latest ONCE, so typing, dragging sliders and rapid toggles
  // each produce exactly one settled entry.
  useEffect(() => {
    if (!sourcesReady || !selectedSources) return;
    const snap = changeSnapshot({
      sources: selectedSources,
      qualities: selectedQualities,
      limits: qualityLimits,
      order: providerOrder,
      groupBy, sortBy,
      timeout: maxTimeout,
      minGb: minSizeGb, maxGb: maxSizeGb,
      // Task 609: the new filter ladders + bitrate range ride the feed too.
      sourceTypes: selectedSourceTypes,
      codecs: selectedCodecs,
      hdr: selectedHdr,
      minMb: minBitrateMbps, maxMb: maxBitrateMbps, unknownBitrate: keepUnknownBitrate,
      noDirect: disableDirect,
      subsOff: subtitlesDisabled,
      keys: subKeys,
      pLangs: subPrimaryLangs, sLangs: subSecondaryLangs,
      dual: subDual, types: subTypes, hi: subHi, platform: subPlatform,
      febbox: febboxToken,
      trOn: trEnabled, trProvider, trKeys, trMulti, trProviders, trTargets, trCustomUrl, trCustomModel, trModels, // Task 537: the AI section rides the feed
      /* Task 541 bug hunt: Learn Mode and the committed Preview scenario are saved settings
         (buildConfig emits tr_learn_enabled/tr_learn_langs + config.formatter_preview) —
         they were invisible in the feed. */
      trLearnOn: trLearnEnabled, trLearnLangs,
      preview: committedPreviewInput,
      look,
    });
    if (changeSuppRef.current) {
      changeSuppRef.current = false;
      changeBaselineRef.current = snap;
      changePendingRef.current = null;
      return;
    }
    if (!changeBaselineRef.current) { changeBaselineRef.current = snap; return; }
    changePendingRef.current = snap;
    if (changeTimerRef.current) return;
    changeTimerRef.current = window.setTimeout(() => {
      changeTimerRef.current = null;
      const next = changePendingRef.current;
      const prev = changeBaselineRef.current;
      changePendingRef.current = null;
      if (!next || !prev) return;
      changeBaselineRef.current = next;
      for (const m of describeChangeDiff(prev, next)) logChange(m);
    }, CHANGE_DEBOUNCE_MS);
  });

  // ── Task 285 r18 (user order): LOGIN GATE SCOPE — the login prompt exists
  // ONLY when the URL carries a uuid (the gear deep link above). A plain
  // https://<addon>/ open must land on the FRESH default configuration like
  // the r6 era — the r14 session-resume auto-prompt (which re-opened the
  // login dialog on every plain reload via LS.lastAccount) is REMOVED. The
  // manual "Log in with a saved configuration's UUID + password" button in
  // the sidebar stays for users who want to restore an account by hand.
  // ("make same for this configuration login only, not for other settings")

  // ── Task 285 r14: Account-tab Security Email save ──
  // POST /api/account/security-email verifies the session password and writes
  // ONLY the email columns (never the config). Empty input = REMOVE the
  // stored email (the field's helper text says so — honest, since a cleared
  // email means the reset-by-email path goes away for that account).
  async function saveSecurityEmail() {
    if (securityEmailBusy || !accountRef.current?.uuid || !account.password) return;
    setSecurityEmailBusy(true); setSecurityEmailMsg(null);
    try {
      const res = await fetchResilient("/api/account/security-email", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uuid: accountRef.current.uuid,
          password: account.password,
          securityEmail: securityEmailDraft.trim() || null,
        }),
      }, { onRetry: (n, st) => setSecurityEmailMsg({ ok: false, text: `Server waking up${st ? ` (HTTP ${st})` : " — not responding"} — retrying (${n + 1}/8)…` }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setSecurityEmailMsg({ ok: false, text: j?.error || `Save failed (${res.status}).` }); setSecurityEmailBusy(false); return; }
      const stored = typeof j.securityEmail === "string" ? j.securityEmail : "";
      setSecurityEmail(stored);
      setSecurityEmailDraft(stored);
      setSecurityEmailMsg({ ok: true, text: stored
        ? "Security email saved — use it to verify a password reset in the Forgot password dialog."
        : "Security email removed — this account can no longer reset its password by email." });
    } catch (e) {
      setSecurityEmailMsg({ ok: false, text: "Save failed: " + (e?.message || e) });
    }
    setSecurityEmailBusy(false);
  }

  // Task 457: the Task 404 addon-access handlers are retired with the card.

  // Task 232: consume the pending ?version= activation once the login has
  // restored this uuid's library. Fires only when (a) a version param is
  // pending, (b) the library commit landed (localVersions non-empty), and
  // (c) the signed-in uuid matches the deep link's uuid. Matching is the
  // stable version id first (what every dashboard-emitted URL carries), then
  // the stamped label slug (Task 238 — the delete+re-create class), then the
  // Task 226-era label-slug param. Activation is EXACTLY the card's
  // Activate button — applyServerConfig(settings only) + the Activated
  // marker; libraries are never touched. Unknown slug / deleted version /
  // wrong uuid: the ref clears and the plain login restore stays — now with
  // an honest note instead of a silent aio-looking surprise (Task 238).
  useEffect(() => {
    const want = pendingVersionActivateRef.current;
    if (!want || !sourcesReady || !localVersions.length) return;
    const uuid = accountRef.current?.uuid;
    if (!uuid || (urlConfigUuid && uuid !== urlConfigUuid)) return;
    pendingVersionActivateRef.current = null;
    void resolveAndActivateVersion(want, { fromDeepLink: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localVersions, sourcesReady, accountTick]);

  // Task 240: the login-restored Activated marker REACTIVATES for real —
  // the version's own snapshot is applied to the draft (the WYSIWYG store
  // read, the exact bytes its addon serves) and the follow arms, so Save
  // Changes publishes into THAT version. The Task 236 clobber class is then
  // structurally impossible: the draft IS the version's bytes, so an
  // ordinary save can never push the main config into the version, and the
  // card's "Activated ✓" finally means what it says. Skipped when a gear
  // deep link is pending — the deep link names its own version.
  useEffect(() => {
    const marker = pendingMarkerReactivateRef.current;
    if (!marker || !sourcesReady || !localVersions.length) return;
    pendingMarkerReactivateRef.current = null;
    if (!accountRef.current?.uuid) return;
    void (async () => {
      const ok = await resolveAndActivateVersion(marker, { fromDeepLink: false });
      if (ok) {
        setVersionNote({ text: "Restored your last activated version — its own saved settings are the active draft and Save Configuration stores changes into it. Deactivate on its card returns to your main configuration.", at: Date.now() });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localVersions, sourcesReady, accountTick]);

  // Task 241: the ADD-gesture activation. When the app just fetched a
  // version's own manifest.json (the user added/re-installed THAT version's
  // addon) and the user then logs in WITHOUT a gear deep link, the durable
  // marker (an older activation, e.g. AIO) used to win — "added the test
  // manifest url and login … still aio is selected". Now the freshest
  // UNAMBIGUOUS manifest stamp within the window activates instead. Guards:
  // a gear deep link wins (the ref is never set), ambiguous stamps (two
  // versions fetched within 5s of each other — an app-wide manifest
  // revalidation) keep the marker, and an unknown/stale hint is a no-op.
  useEffect(() => {
    if (!pendingHintActivateRef.current) return;
    const hints = installHints && installHints.manifests ? installHints.manifests : null;
    if (!hints || !sourcesReady || !localVersions.length) return;
    if (!accountRef.current?.uuid) { pendingHintActivateRef.current = null; return; }
    pendingHintActivateRef.current = null;
    if (urlVersionParam) return; // a deep link always names its own version
    const WINDOW_MS = 15 * 60 * 1000;   // the add→login window
    const AMBIGUITY_MS = 5 * 1000;      // two stamps this close = app-wide refresh
    const fresh = Object.entries(hints)
      .filter(([vid, ts]) => vid && vid !== "__main__" && Number(ts) > 0 && (Date.now() - Number(ts)) < WINDOW_MS)
      .sort((a, b) => Number(b[1]) - Number(a[1]));
    if (!fresh.length) return;
    const [topVid, topTs] = fresh[0];
    const tied = fresh.some(([, ts]) => Math.abs(Number(ts) - Number(topTs)) < AMBIGUITY_MS && ts !== topTs)
      || fresh.slice(1).some(([vid, ts]) => Math.abs(Number(ts) - Number(topTs)) < AMBIGUITY_MS);
    if (tied) return; // a revalidation wave, not a targeted add — keep the marker
    const version = localVersions.find((v) => v && v.id === topVid);
    if (!version) return; // unknown id (deleted/re-created) — keep the marker
    if (activatedVersionId === version.id) return; // already the active draft
    void (async () => {
      const ok = await resolveAndActivateVersion(version.id, { fromDeepLink: false });
      if (ok) {
        setVersionNote({ text: `Your app just installed the "${version.label || "version"}" addon — its saved settings are now the active draft. Save Configuration stores changes into it.`, at: Date.now() });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installHints, localVersions, sourcesReady, accountTick]);

  // Task 124: precompute the install URL on every config change so the Copy
  // button never has to await anything inside the click gesture.
  const [installUrl, setInstallUrl] = useState("");
  useEffect(() => {
    if (!sourcesReady) return;
    // Task 192: an account session installs the ACCOUNT URL — the same UUID
    // always resolves the same server-side config on every device.
    if (accountRef.current?.uuid) {
      setInstallUrl(new URL(`/stremio/${accountRef.current.uuid}/manifest.json`, window.location.origin).href);
      return;
    }
    if (installUrlTimerRef.current) window.clearTimeout(installUrlTimerRef.current);
    installUrlTimerRef.current = window.setTimeout(() => {
      installUrlTimerRef.current = null;
      manifestPath(buildConfig())
        .then((path) => { setInstallUrl(new URL(path, window.location.origin).href); })
        .catch(() => {});
    }, 500);
    return () => { if (installUrlTimerRef.current) { window.clearTimeout(installUrlTimerRef.current); installUrlTimerRef.current = null; } };
  }, [selectedSources, selectedQualities, subtitlesDisabled, subKeys, subPrimaryLangs, subSecondaryLangs, subDual, subTypes, subHi, subPlatform, trEnabled, trProvider, trKeys, trMulti, trProviders, trLearnEnabled, trLearnLangs, trTargets, trCustomUrl, trCustomModel, disableDirect, qualityLimits, selectedSourceTypes, selectedCodecs, selectedHdr, minBitrateMbps, maxBitrateMbps, keepUnknownBitrate, groupBy, sortBy, providerOrder, maxTimeout, minSizeGb, maxSizeGb, formatterName, formatterDescription, committedFormatter, committedPreviewInput, sourcesReady, accountTick, look, theme, activeTemplateId, trModels]); // Task 537: activeTemplateId (formatter_active_id) + trModels (tr_model_*) join — the anonymous install URL was frozen until an unrelated dep moved
  // Task 226 (img 5086/5087): the copied overview URL and the Install
  // PhoeniX URL DIVERGED — the state above is effect-timed, so a copy pressed
  // before the effect re-ran (or on a restored tab) handed out the giant
  // ANONYMOUS embedded segment even while signed in, and that URL opens a
  // fresh unconfigured dashboard nobody can log into. The account URL is now
  // DERIVED at render time from the session itself — the state is only the
  // anonymous fallback. Whatever Install PhoeniX opens, the box shows and the
  // copy buttons hand out the very same reconfigurable account URL.
  const overviewInstallUrl = accountRef.current?.uuid
    ? new URL(`/stremio/${accountRef.current.uuid}/manifest.json`, window.location.origin).href
    : installUrl;

  // Task 132: keep the Activated marker on the version the user activated
  // LAST — editing settings never unselects it. The old divergence auto-clear
  // (which reset the marker to "Activate" on every change) is REMOVED; the
  // activated card now offers "Save this change" instead (see
  // activatedVersionDirty / saveChangesToVersion).

  function toggleSource(key) {
    setSelectedSources((value) => ({ ...value, [key]: !value[key] }));
  }
  // r25: presets log like the reference ("<Preset> (N sources)") and own
  // their bulk flip — the diff is suppressed for this press.
  function applyPreset(ids, presetLabel) {
    suppressChangeLog();
    const count = providers().filter((p) => ids.includes(p.id)).length;
    logChange(presetLabel ? `${presetLabel} (${count} source${count === 1 ? "" : "s"})` : `Preset applied (${count} source${count === 1 ? "" : "s"})`);
    const next = {};
    for (const provider of providers()) next[provider.key] = ids.includes(provider.id);
    setSelectedSources(next);
  }
  function isPresetActive(preset) {
    return providers().every(({ id, key }) => Boolean(selectedSources?.[key]) === preset.ids.includes(id));
  }
  function clearAll() {
    suppressChangeLog(); // the action's own message covers the bulk reset (r25)
    logChange("Cleared all sources");
    const noSources = {};
    for (const provider of providers()) noSources[provider.key] = false;
    const noQualities = {};
    for (const quality of qualities) noQualities[quality.key] = false;
    setSelectedSources(noSources);
    setSelectedQualities(noQualities);
    setGroupBy("none");
    setSortBy("quality");
    setProviderOrder([]);
    setQualityLimits({});
  }
  // Task 522: wrapped in useCallback (setQualityLimits is a stable setter and
  // the body reads nothing else) so the memo'd QualityLimitRow's onChange prop
  // never changes identity — the drawer's ~820 rows skip re-render on every
  // unrelated parent render.
  const handleQualityLimitChange = useCallback((limitKey, limit) => {
    setQualityLimits((prev) => {
      if (limit === "") {
        const next = { ...prev };
        delete next[limitKey];
        return next;
      }
      return { ...prev, [limitKey]: limit };
    });
  }, []);

  const selectedProvidersList = providers().filter(({ key }) => selectedSources?.[key]);

  // Task 240: the armed targeting — when a version is ACTIVATED and armed,
  // every save affordance targets THAT version (the main config is never
  // touched). The Sync card, the Overview button and the sidebar chip all
  // name the version so the user always knows where a save lands.
  const armedVersion = (versionFollowArmed && activatedVersionId)
    ? (localVersions.find((v) => v.id === activatedVersionId) || null)
    : null;

  // Provider display order: the user's explicit ordering first, then any
  // selected provider they never ranked, in registry order (/sources.json).
  const registryOrder = providers().map((p) => p.id);
  const defaultProviderOrder = (() => {
    const list = selectedProvidersList.slice();
    if (!registryOrder.length) return list;
    const rank = new Map(registryOrder.map((id, index) => [id, index]));
    const fallback = 1000000;
    return list.sort((a, b) =>
      (rank.has(a.id) ? rank.get(a.id) : fallback) - (rank.has(b.id) ? rank.get(b.id) : fallback));
  })();
  const orderedProviders = (() => {
    const inOrder = providerOrder
      .map((id) => defaultProviderOrder.find((provider) => provider.id === id))
      .filter(Boolean);
    const rest = defaultProviderOrder.filter((provider) => !providerOrder.includes(provider.id));
    return [...inOrder, ...rest];
  })();

  function moveProviderOrder(id, delta) {
    setProviderOrder((prev) => {
      const ids = defaultProviderOrder.map((provider) => provider.id);
      const ranked = prev.filter((entry) => ids.includes(entry));
      const current = [...ranked, ...ids.filter((entry) => !ranked.includes(entry))];
      const from = current.indexOf(id);
      const to = from + delta;
      if (from === -1 || to < 0 || to >= current.length) return prev;
      const next = current.slice();
      next.splice(from, 1);
      next.splice(to, 0, id);
      return next;
    });
  }

  // ── install / copy ──
  // Task 196: NO store POST on install/copy — nothing syncs outside an
  // explicit Save Configuration. An anonymous install bootstraps from the
  // config embedded in the generated URL itself (store-miss seed), and a
  // signed-in install deep-links the account URL, which serves the last
  // SAVED server copy — so an installed addon reflects the database
  // configuration, never the unsaved draft.
  function installAddon() {
    if (!canGenerate) return;
    // Task 194: an open session installs the ACCOUNT URL — the same UUID
    // resolves the same server-side config on every device. The embedded
    // segment URL stays the pre-account fallback.
    // Task 267: the Subtitles tab's Platform control decides HOW the install
    // opens — same-to-same with the reference SubSource addon: APP → the
    // Stremio app deep link, WEBAPP → the addon's page on web.stremio.com.
    const openByPlatform = (httpsUrl) => {
      if (subPlatform === "webapp") {
        window.location.href = `https://web.stremio.com/#/addons?addon=${encodeURIComponent(httpsUrl)}`;
      } else {
        window.location.href = `stremio://${httpsUrl.replace(/^https?:\/\//, "")}`;
      }
    };
    if (accountRef.current?.uuid) {
      openByPlatform(`${window.location.origin}/stremio/${accountRef.current.uuid}/manifest.json`);
      return;
    }
    const config = buildConfig();
    manifestPath(config).then((path) => {
      openByPlatform(`${window.location.origin}${path}`);
    }).catch(() => {});
  }

  function copyAddonUrl() {
    if (!canGenerate) return;
    const finish = (state, ms = 1600) => {
      if (copyStateTimerRef.current) window.clearTimeout(copyStateTimerRef.current); // Task 537: same predecessor-clear law
      setCopyState(state);
      copyStateTimerRef.current = window.setTimeout(() => { copyStateTimerRef.current = null; setCopyState("Copy Addon URL"); }, ms);
    };
    // r32 (img 5210, user: "press the copy addon url its not copying and
    // showing this error"): the old order tried clipboard.write() FIRST, so
    // its rejection landed AFTER the click gesture had unwound — the
    // execCommand fallback then ran outside the gesture, iOS Brave/Safari
    // refused it, the writeText backup was refused too, and the button
    // dead-ended at "Copy failed — try again" on EVERY press. Two fixes:
    //   1. GESTURE-FIRST — when the URL is available synchronously (signed
    //      in: ALWAYS the account URL, Task 226), copyTextSync runs inside
    //      THIS call stack (execCommand first, writeText issued in-gesture
    //      as its backup). A blocked write() can no longer push the legacy
    //      chain out of the gesture.
    //   2. USEFUL dead-end — when every programmatic write is refused
    //      (strict-webview shields), the Install URL box is focused +
    //      selected so a long-press → Copy finishes the job; the button
    //      says so instead of just "try again".
    const manualFallback = () => {
      const box = document.querySelector('input[aria-label="Install URL"]');
      if (box) { try { box.focus({ preventScroll: true }); box.select(); } catch {} }
      finish(box ? "Copy blocked — long-press the selected URL, tap Copy" : "Copy failed — try again", 3600);
    };
    // Legacy chain when the URL is NOT synchronously available (anonymous:
    // the compressed segment must be built async) or write() was refused:
    // the iOS-hardened execCommand textarea first (strict webviews), then
    // the async Clipboard API as backup, then the watchdog.
    const legacyThenManual = () => {
      urlPromise.then((url) => {
        const res = copyTextSync(url);
        if (res.legacyOk) { finish("Copied"); return; }
        // Task 285 r11: a hung asyncOk promise (iOS stale-activation class)
        // must not leave the button silent — the watchdog surfaces the
        // manual-copy notice instead. A late settle after the watchdog is
        // harmless (it only upgrades the notice back to "Copied").
        const settled = { v: false };
        res.asyncOk.then((ok) => { settled.v = true; if (ok) finish("Copied"); else manualFallback(); }, () => { settled.v = true; manualFallback(); });
        window.setTimeout(() => { if (!settled.v) manualFallback(); }, 2000);
      }).catch(() => finish("Tap the button again to copy", 2200));
    };
    // Reference-site pattern for the ANONYMOUS path only: on mobile Safari/Chrome
    // any await between the click and clipboard.writeText drops the user
    // activation. Passing a PROMISE into ClipboardItem is the documented
    // workaround — write() itself runs synchronously in the click handler
    // while the URL (compressed) resolves a tick later.
    if (overviewInstallUrl) {
      let res = null;
      try { res = copyTextSync(overviewInstallUrl); } catch { res = null; }
      if (res && res.legacyOk) { finish("Copied"); return; }
      if (res && res.asyncOk) {
        // copyTextSync already issued writeText INSIDE the gesture — iOS
        // evaluates activation at call time, so this path copies even where
        // execCommand was refused.
        const settled = { v: false };
        res.asyncOk.then((ok) => { settled.v = true; if (ok) finish("Copied"); else manualFallback(); }, () => { settled.v = true; manualFallback(); });
        window.setTimeout(() => { if (!settled.v) manualFallback(); }, 2000);
        return;
      }
      manualFallback();
      return;
    }
    const urlPromise = manifestPath(buildConfig()).then((path) => new URL(path, window.location.origin).href);
    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      try {
        // Task 285 r11: a HUNG write() promise (iOS stale-activation class —
        // the same root cause as the stuck UUID / Install-URL copy icons)
        // never reaches .then or .catch, so the button used to go silent
        // forever; the watchdog falls back to the gesture-safe chain.
        // A late settle after the fallback is harmless — both paths write
        // the SAME url into the clipboard.
        const settled = { v: false };
        navigator.clipboard
          .write([new ClipboardItem({ "text/plain": urlPromise.then((url) => new Blob([url], { type: "text/plain" })) })])
          .then(() => { settled.v = true; finish("Copied"); })
          .catch(() => { settled.v = true; legacyThenManual(); });
        window.setTimeout(() => { if (!settled.v) legacyThenManual(); }, 2500);
        return;
      } catch { legacyThenManual(); return; }
    }
    legacyThenManual();
  }

  // ── local config versions ──
  function persistVersions(list) {
    // Task 198: memory-only — the list reaches the server through the
    // saved config (buildConfig embeds it) on the next Save press.
    setLocalVersions(list);
  }
  // ── Task 235: the ACTIVATED version follows the saved draft ──
  // User contract ("i selected these 4 anime sources, and its showing
  // streams from cinewave and other soucres. Fix it properly"): a version
  // addon serves its durable LIBRARY snapshot — and the ONLY gesture that
  // used to refresh that snapshot was the version card's small "Save this
  // change" button on the Account tab. The real user flow (open the gear on
  // the Test addon → login → Test auto-activates → fix the sources → press
  // the ordinary Save Changes / just close the page) left the durable
  // library stale, every post-deploy seed resurrected the old all-sources
  // copy (prod-reproduced: the Test addon streamed 54 cinewave-class cards
  // while the UI showed 4 anime sources), and nothing told the user a
  // second, hidden save was missing. From now on the version the user
  // ACTIVATED follows the same gestures that already mean "this draft is
  // what I want":
  //   • Save Configuration (createConfiguration / saveToAccount) refreshes
  //     the activated version's snapshot from the draft BEFORE it saves —
  //     the payload carries the healed library and the server's Task-234
  //     bridge converges the version's own store sid, so the version addon
  //     serves the fixed whitelist on its very next round;
  //   • hiding/closing the page with an edited activated version publishes
  //     the draft into it too (version store POST + durable library PUT,
  //     keepalive) — REMOVED in Task 256: unsaved edits are session-ephemeral,
  //     a reload/login restores the last-saved bytes;
  //   • the explicit "Save this change" button keeps working unchanged.
  // With NO version activated nothing auto-publishes: the MAIN config
  // still syncs only on Save (Task 196 contract untouched). The compare is
  // the SAME restore-faithful one that drives "Save this change"
  // (canonicalSettingsForCompare, sync_id excluded) so the follow fires
  // exactly when that button would have been needed.
  // Task 241 (user: "if i change formatters, or any settings and do save
  // changes again, then it will reset to default automatically"): a SAVE
  // press IS a formatter press. buildConfig() ships the COMMITTED pair
  // (Task 170) — free-typed editor edits were silently dropped by every
  // save gesture, so the user's formatter change vanished (read back as the
  // old/default templates) even though the save reported success. Every
  // explicit save gesture now commits the live editor pair first (the
  // removed hide-follow never ships a draft — Task 256).
  // Non-save builds (install URLs, embeds, precomputes) keep Task 170's
  // committed-pair semantics — a half-typed draft never rides those.
  function applyLiveFormatterPair(config) {
    const live = { name: typeof formatterName === "string" ? formatterName : "", description: typeof formatterDescription === "string" ? formatterDescription : "" };
    if ((committedFormatter.name || "") !== live.name || (committedFormatter.description || "") !== live.description) {
      setCommittedFormatter(live);
      if (live.name.trim()) config.formatter_name = live.name; else delete config.formatter_name;
      if (live.description.trim()) config.formatter_description = live.description; else delete config.formatter_description;
    }
    // Task 508: the same commit law for the PREVIEW scenario — a save press
    // commits the live toggles, so “toggle on → save → reload” restores them
    // (the owner's exact complaint). Non-save builds keep shipping the
    // committed mirror from buildConfig, never the live draft.
    if (previewInput && previewInput !== committedPreviewInput) {
      setCommittedPreviewInput(previewInput);
      config.formatter_preview = JSON.stringify(previewInput);
    }
    return config;
  }
  function draftSnapshotForActivatedVersion() {
    if (!activatedVersionId || !sourcesReady) return null;
    // Task 236: the follow only publishes when THIS session applied the
    // version's settings to the draft (deep link / Activate / Save this
    // change). A login-restored marker with the MAIN draft is NOT a follow
    // candidate — publishing there reset the version to the main config on
    // every ordinary save (the Task 236 repro). Nothing else changes: an
    // armed session keeps following on every save/close exactly as before.
    if (!versionFollowArmed) return null;
    const version = localVersions.find((v) => v.id === activatedVersionId);
    if (!version) return null;
    const stableString = (cfg) => JSON.stringify(canonJson(cfg));
    // Task 241: compare + snapshot ship the LIVE editor pair (see
    // applyLiveFormatterPair) — a typed-but-uncommitted formatter edit
    // registers as dirty and lands in the version like every other change.
    const liveDraft = applyLiveFormatterPair(buildConfig());
    const live = canonicalSettingsForCompare(stripLibraries({ ...liveDraft })); delete live.sync_id;
    const saved = canonicalSettingsForCompare(stripLibraries({ ...version.config })); delete saved.sync_id;
    // Task 555: the pack is ACCOUNT-level state — never part of a version snapshot or its
    // diff (the server's normalizeLocalVersionsForEmbed strips it server-side too).
    delete live.badge_pack; delete saved.badge_pack;
    if (stableString(live) === stableString(saved)) return null; // draft matches — nothing to follow
    const snapshot = { ...stripLibraries(liveDraft), sync_id: version.id };
    delete snapshot.badge_pack; // Task 555: snapshots stay pack-free
    return {
      version,
      snapshot,
      nextList: localVersions.map((v) => (v.id === version.id ? { ...v, config: snapshot } : v)),
    };
  }
  // The durable half of a follow: the version's own store entry (its addon
  // resolves every stream through it) + the account's durable library (what
  // gear auto-activation and post-deploy seeds read). The library PUT
  // patches ONLY local_versions/activated_version_id server-side — the
  // account's settings stay Save-only (Task 196/233 contracts). The PUT
  // response carries the bumped configVersion — rebased into
  // accountBaseRef exactly like persistLibraryToServer, so the NEXT save's
  // baseVersion never goes stale (a missed rebase would 409 every later
  // save after any library write).
  async function publishVersionFollow(follow, { keepalive } = {}) {
    // Task 285 r6: the store write is no longer fire-and-forget — the unsaved
    // banner baselines the version from THIS write landing, so "Saved into X"
    // with a dead store POST must keep the banner honestly showing. Retried
    // through fetchResilient like every account call (cold-start 5xx class).
    let storeOk = false;
    try {
      // Task 384: snapshots ride the gzip transport (an unlimited-template
      // version snapshot is exactly the multi-MB class the raw wire could
      // not carry — keepalive bodies especially, browsers cap those hard).
      const storeReq = await buildJsonRequest(JSON.stringify({ ...follow.snapshot, ...versionStoreAuthFields() }));
      if (storeReq.bytes > MAX_REQUEST_CONFIG_BYTES) { storeOk = false; }
      else {
        const r = await fetchResilient(`/api/config/${follow.version.id}`, {
          method: "POST", headers: storeReq.headers,
          body: storeReq.body, keepalive: !!keepalive,
        });
        storeOk = !!r && r.ok;
      }
    } catch { storeOk = false; }
    const uuid = accountRef.current?.uuid;
    if (!uuid) return { storeOk, libOk: false };
    try {
      // Task 384: the library PUT carries every version snapshot — the same
      // gzip transport as the durable save (multi-MB snapshot lists were the
      // raw-413 class that broke sync).
      // Task 388 (P3 hunt): this PUT now carries baseVersion like its
      // persistLibraryToServer sibling (r19) — without it the server's
      // stale-write guard (409 when the stored configVersion is newer than
      // this tab's base) was silently bypassed on the armed-save path, so a
      // device that last saved BEFORE another device's rename/delete could
      // last-write-wins the older library back and rebase its own base (no
      // later 409 either). The 409 propagates as { stale: true } so the
      // callers show the honest reload-and-re-apply message.
      const libReq = await buildJsonRequest(JSON.stringify({
        local_versions: follow.nextList.slice(-LIB_VERSION_CAP).map((v) => ({ id: v.id, label: v.label || "", createdAt: v.createdAt, config: stripLibraries(v.config || {}) })),
        activated_version_id: activatedVersionId || null,
        baseVersion: accountBaseRef.current || undefined,
        password: account.password,
      }));
      if (libReq.bytes > MAX_REQUEST_CONFIG_BYTES) return { storeOk, libOk: false };
      const res = await fetchResilient(`/api/config/library/${encodeURIComponent(uuid)}`, {
        method: "PUT", headers: libReq.headers,
        body: libReq.body,
        keepalive: !!keepalive,
      });
      if (res.ok) {
        const j = await res.json().catch(() => ({}));
        if (Number(j.configVersion)) accountBaseRef.current = Number(j.configVersion);
        return { storeOk, libOk: true };
      }
      return { storeOk, libOk: false, stale: res.status === 409 };
    } catch { return { storeOk, libOk: false }; }
  }
  // Task 240: returns the durable half's result so the armed Save can tell
  // "saved everywhere" from "store-only" honestly.
  // Task 285 r6: a landed store write also re-scopes THIS version's unsaved-
  // banner baseline to the snapshot just published — "Saved into <label>" now
  // clears the Subtitles tab banner for that version (the user's "after
  // saving also its showing this warning" report). A failed store write
  // leaves the stale baseline in place, so the banner keeps truthfully
  // saying the version's addon copy does not match the screen.
  async function applyVersionFollow(follow) {
    if (!follow) return false;
    persistVersions(follow.nextList);
    const { storeOk, libOk, stale } = await publishVersionFollow(follow);
    if (storeOk) {
      versionSubBaselineRef.current = { ...versionSubBaselineRef.current, [follow.version.id]: subStateFromConfigMap(follow.snapshot) };
    }
    // The embed-URL changed with the config — drop the stale cached link
    // (same refresh as saveChangesToVersion).
    versionUrlsRef.current.delete(follow.version.id);
    manifestPath(follow.snapshot)
      .then((path) => versionUrlsRef.current.set(follow.version.id, new URL(path, window.location.origin).href))
      .catch(() => {});
    setSavedVersionFlash(follow.version.id);
    window.setTimeout(() => setSavedVersionFlash((c) => (c === follow.version.id ? null : c)), 2400);
    setVersionNote({ text: `"${follow.version.label || "Version"}" now follows the saved configuration — its addon serves these settings.`, at: Date.now() });
    // Task 388: the armed-save caller distinguishes the stale-409 case (the
    // library changed in another session) from a generic transport failure —
    // return the structured result instead of the bare libOk boolean.
    return { storeOk, libOk, stale };
  }
  // The save payload with the followed version's healed snapshot in place
  // of the stale library copy (buildConfig() closed over the old state).
  function withFollowedLibrary(config, follow) {
    if (!follow) return config;
    return {
      ...config,
      local_versions: follow.nextList.slice(-LIB_VERSION_CAP).map((v) => ({ id: v.id, label: v.label || "", createdAt: v.createdAt, config: stripLibraries(v.config || {}) })),
    };
  }
  // Task 233: library STRUCTURE changes (Delete / Rename / Save-as-new) must
  // be durable IMMEDIATELY — persistVersions() is memory-only, so a deleted
  // version silently came back after a reload+login unless the user happened
  // to press Save Configuration (the exact "i removed the movies series
  // config version and reloaded the page still showing" report). This PUTs
  // ONLY the library keys; the server patches the STORED config's
  // local_versions/activated_version_id and never touches its settings, so
  // the Task 196 "server touched only by Save" contract still holds for
  // settings (a delete here can never publish draft settings). On success the
  // saved baseline's library keys are re-based, so the Sync card stays honest
  // (a config that only differed by this deletion is clean again; unsaved
  // SETTINGS edits stay dirty exactly as they should). Fail-soft: on an error
  // the old draft behavior remains and the next Save Configuration still
  // persists everything. Returns true when the server accepted the change.
  async function persistLibraryToServer(list, activatedId) {
    const uuid = accountRef.current?.uuid;
    if (!uuid) return false; // signed out → draft-only (unchanged behavior)
    const payload = {
      local_versions: list.slice(-LIB_VERSION_CAP).map((v) => ({
        id: v.id, label: v.label || "", createdAt: v.createdAt, config: stripLibraries(v.config || {}),
      })),
      activated_version_id: activatedId || null,
      // r19 audit fix: stale-write guard — the library PUT was last-write-wins,
      // so two tabs/devices renaming or deleting versions silently clobbered
      // each other. The server now 409s when its stored configVersion is newer
      // than the base this tab signed in / last saved against.
      baseVersion: accountBaseRef.current || undefined,
    };
    try {
      // Task 384: the library PUT carries every version snapshot — the same
      // gzip transport as the durable save.
      const libReq = await buildJsonRequest(JSON.stringify({ ...payload, password: account.password }));
      if (libReq.bytes > MAX_REQUEST_CONFIG_BYTES) {
        setAccountMsg({ kind: "err", text: "The version library is too large to save — trim the snapshots stored in your config versions, then try again." });
        return false;
      }
      const res = await fetchResilient(`/api/config/library/${encodeURIComponent(uuid)}`, {
        method: "PUT", headers: libReq.headers,
        body: libReq.body,
      });
      if (res.status === 409) {
        // The library changed elsewhere (another tab/device saved first).
        // Refuse THIS write (the other tab's versions survive) and tell the
        // user honestly — their settings draft is untouched and a full Save
        // Configuration still publishes everything once they reload.
        setAccountMsg({ kind: "warn", text: "Version library changed in another tab or device — reload the page to pick up the latest versions, then press Save Configuration to apply your changes." });
        return false;
      }
      if (!res.ok) return false;
      const j = await res.json().catch(() => ({}));
      if (Number(j.configVersion)) accountBaseRef.current = Number(j.configVersion);
      const canonList = canonJson(payload.local_versions);
      // Task 387 (P2 hunt): the baseline is a stableConfigJson STRING at every
      // other writer — the old object spread corrupted it into a char-indexed
      // object, and the string-vs-object dirty compare then read "always
      // dirty" after EVERY signed-in library write (the sync-trust card's
      // false alarm). Re-base in the same string form.
      setSavedBaseline((base) => {
        let parsed = {};
        try { parsed = JSON.parse(base || "{}") || {}; } catch { parsed = {}; }
        if (canonList.length) parsed.local_versions = canonList; else delete parsed.local_versions;
        if (activatedId) parsed.activated_version_id = activatedId; else delete parsed.activated_version_id;
        return stableConfigJson(parsed);
      });
      return true;
    } catch { return false; }
  }
  // ── Task 237: Import / Export Configuration (aiometadata-parity) ────────
  // Export shape mirrors the reference engine byte-for-byte:
  //   { version, exportedAt, config, metadata: { apiKeysExcluded, … } }
  // The config is the FULL buildConfig() output — every setting, every
  // quality/format/timeout/subtitle option, every saved formatter template
  // and every config version (with its activated marker). API keys: the
  // option ships NOW so the upcoming API-based settings flow through it —
  // known key-shaped fields (and any stashed import) are stripped when
  // "Exclude API keys" is on and kept when it is off.
  const API_KEY_FIELD_NAMES = new Set([
    "api_key", "apikey", "tmdb_api_key", "gemini_api_key", "tvdb_api_key", "fanart_api_key",
    "rpdb_api_key", "topposter_api_key", "mdblist_api_key", "openrouter_api_key",
    "trakt_token", "trakt_token_id", "simkl_token", "simkl_token_id", "anilist_token", "anilist_token_id",
  ]);
  function isApiKeyField(key) {
    const k = String(key || "").toLowerCase();
    return API_KEY_FIELD_NAMES.has(k) || /_api_?key$/.test(k) || /_token(_id)?$/.test(k);
  }
  function exportConfigurationFile() {
    setImpexExporting(true);
    try {
      const base = buildConfig();
      delete base.sync_id; // identity rides the session/device, not the file
      // Merge the stashed API-key fields of a previous import (subject to
      // the same switch below) so a round-trip keeps them.
      const withStashed = { ...(importedApiKeysRef.current || {}), ...base };
      const configToExport = {};
      for (const [k, v] of Object.entries(withStashed)) {
        if (impexExcludeApiKeys && isApiKeyField(k)) continue;
        configToExport[k] = v;
      }
      // run-6 security-audit mirror fix: the server's manifest-config strip
      // now walks ARRAYS (version snapshots carry the account's real keys in
      // local_versions[i].config) — the exporter's "Exclude API keys" claim
      // must be true for the same shapes.
      if (impexExcludeApiKeys) {
        for (const v of (Array.isArray(configToExport.local_versions) ? configToExport.local_versions : [])) {
          if (v && typeof v === "object" && v.config && typeof v.config === "object") {
            for (const k of Object.keys(v.config)) {
              if (isApiKeyField(k)) delete v.config[k];
            }
          }
        }
      }
      const versions = Array.isArray(base.local_versions) ? base.local_versions : [];
      const templates = Array.isArray(base.formatter_templates) ? base.formatter_templates : [];
      const sourcesOn = Object.entries(base).filter(([k, v]) => k.startsWith("source_") && (v === "on" || v === true)).length;
      const exportData = {
        version: addonVersion || "unknown",
        exportedAt: new Date().toISOString(),
        config: configToExport,
        metadata: {
          app: "phoenix",
          apiKeysExcluded: impexExcludeApiKeys,
          versions: versions.length,
          templates: templates.length,
          sourcesOn,
        },
      };
      const stamp = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `phoenix-config-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      logChange("Exported configuration"); // r25 Recent changes
      setImpexMsg({ ok: true, text: impexExcludeApiKeys
        ? `Exported ${versions.length} version${versions.length === 1 ? "" : "s"}, ${templates.length} format${templates.length === 1 ? "" : "s"} and every setting — API keys were excluded.`
        : `Full configuration exported (API keys included) — ${versions.length} version${versions.length === 1 ? "" : "s"}, ${templates.length} format${templates.length === 1 ? "" : "s"}.` });
    } catch (e) {
      setImpexMsg({ ok: false, text: "Export failed: " + (e?.message || e) });
    } finally {
      setImpexExporting(false);
    }
  }
  // Import core: validates the shape, warns on a version mismatch, applies
  // EVERYTHING (settings + libraries) into the live draft. The server is
  // NOT touched — the imported configuration becomes the current draft and
  // reaches the server (and every device) only through Save Configuration
  // (Task 196 contract). A login-restored/activated marker inside the file
  // never arms the version-follow (Task 236 gate — an import is not an
  // activation gesture).
  function importConfigurationData(data, sourceLabel, opts = {}) {
    suppressChangeLog(); // r25: the applied import is one "Imported" entry
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Not a PhoeniX configuration file");
    const hasConfigKey = !!(data.config && typeof data.config === "object" && !Array.isArray(data.config));
    const config = hasConfigKey ? data.config : data;
    if (!config || typeof config !== "object") throw new Error("Invalid configuration file format");
    // Task 245: reference-parity shape gate (the reference requires a config
    // object). A bare non-config JSON — an addon manifest, sources.json, any
    // random link's payload — used to be accepted as "the config itself" and
    // silently WIPED the draft (applyServerConfig with no source_ keys = every
    // source off). Accept a bare object ONLY when it actually looks like a
    // PhoeniX config (source keys / formatter / a library array / sync_id);
    // anything else is refused honestly, exactly like the reference engine.
    const looksLikeConfig = typeof config.sync_id !== "undefined"
      || Array.isArray(config.local_versions)
      || Array.isArray(config.formatter_templates)
      || typeof config.formatter_name === "string"
      || Object.keys(config).some((k) => k.startsWith("source_"));
    if (!looksLikeConfig) throw new Error("Invalid configuration file format");
    // Task 445 (owner: "make sure when user import settings and options using
    // manifest url make sure no Any APIs key and any febbox cookies imports
    // using the manifest ur in account section, make sure only settngs and
    // options are imported not APIs key or febbox cookie"): URL-sourced
    // imports (the /stremio/<uuid>/manifest.json bridge, the /<segment>/
    // manifest.json install URL, any fetched configuration link) carry
    // SETTINGS ONLY — every key-shaped field and the febbox cookie is
    // deleted here before anything reaches the draft, top level AND inside
    // every local_versions[i].config snapshot. This is defense in depth
    // beside the server-side strip in /api/manifest-config (Task 321/run-6):
    // even a URL that DID carry credentials can never plant them. File and
    // pasted-JSON imports keep their keys (an explicit export's round-trip).
    if (opts.stripCredentials) {
      for (const k of Object.keys(config)) {
        if (isApiKeyField(k) || k === "febbox_ui_token") delete config[k];
      }
      // Task 555: a URL-sourced import carries SETTINGS ONLY — never another account's
      // badge pack (the pack is per-account editor state; the file/import round-trip
      // of one's OWN export keeps it, same as the API keys above).
      delete config.badge_pack;
      for (const v of (Array.isArray(config.local_versions) ? config.local_versions : [])) {
        if (v && typeof v === "object" && v.config && typeof v.config === "object") {
          for (const k of Object.keys(v.config)) {
            if (isApiKeyField(k) || k === "febbox_ui_token") delete v.config[k];
          }
          delete v.config.badge_pack;
        }
      }
    }
    // Task 354 rider (measured on the one-shot-import battery): the manifest
    // vocabulary passes this gate (source_ prefix) but reads as NEITHER "on"
    // nor true in applyServerConfig — a Stremio-native manifest-config file
    // (source_x: "checked"/"unchecked") imported "successfully" and silently
    // ZEROED every selection. Normalize that vocabulary into booleans before
    // the apply; the app's own export shape ("on"/true) is untouched.
    for (const k of Object.keys(config)) {
      if ((k.startsWith("source_") || k.startsWith("res_") || k === "subtitles_disabled")
        && (config[k] === "checked" || config[k] === "unchecked")) {
        config[k] = config[k] === "checked";
      }
    }
    const fileVersion = typeof data.version === "string" ? data.version : "";
    const keysExcluded = !!(data.metadata && data.metadata.apiKeysExcluded);
    // Stash key-shaped fields the file carried (future API-based settings)
    // so re-exports can keep them; nothing unknown reaches the draft state.
    const stash = {};
    for (const [k, v] of Object.entries(config)) {
      if (isApiKeyField(k) && v != null && v !== "") stash[k] = v;
    }
    importedApiKeysRef.current = keysExcluded ? (importedApiKeysRef.current || null) : (Object.keys(stash).length ? stash : null);
    // Version mismatch is a WARNING, not a blocker (aiometadata-parity).
    const mismatch = fileVersion && addonVersion && fileVersion !== addonVersion;
    applyServerConfig(config, { libraries: true });
    // The import is a draft-level restore of ANOTHER config: the follow must
    // not ride it (the restored activated marker is data, not a gesture).
    setVersionFollowArmed(false);
    setSavedBaseline(null); // nothing was saved — the Sync card must read "Unsaved changes"
    const versions = Array.isArray(config.local_versions) ? config.local_versions.length : 0;
    const templates = Array.isArray(config.formatter_templates) ? config.formatter_templates.length : 0;
    const keysNote = keysExcluded ? " API keys were not in the file — re-enter them after import."
      : opts.stripCredentials ? " API keys and the FebBox cookie are never imported from a link — settings only (paste the exported JSON or use Import File to move keys)."
      : "";
    logChange("Imported configuration"); // r25 Recent changes
    setImpexMsg({ ok: true, text: `Imported from ${sourceLabel}: ${versions} version${versions === 1 ? "" : "s"}, ${templates} format${templates === 1 ? "" : "s"} and every setting.${mismatch ? ` (File was exported from v${fileVersion}; this addon runs v${addonVersion} — check your settings.)` : ""}${keysNote} Press Save Configuration to store it on the server.` });
  }
  function importConfigurationFile() {
    // Task 346 (img 5257): opener only — the real input is ref-mounted in
    // the DOM (impex card, impexImportFileRef). The old detached-input build
    // dropped the FIRST selection on iOS Safari (change never fired on the
    // detached node); the ref-mounted template-library import never had that
    // bug. value is reset in the handler, so picking the SAME file again
    // still re-fires change.
    impexImportFileRef.current?.click();
  }
  async function handleImpexImportFileChange(event) {
    const file = event.target?.files?.[0];
    event.target.value = ""; // reset BEFORE any await — a same-file re-pick always re-fires
    if (!file) return;
    setImpexImporting(true);
    /* Task 537: same older-iOS FileReader fallback here. */
    const readText = (f) => new Promise((resolve, reject) => {
      if (typeof f.text === "function") { f.text().then(resolve, reject); return; }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("read failed"));
      reader.readAsText(f);
    });
    try {
      const parsed = JSON.parse(await readText(file));
      importConfigurationData(parsed, `the file "${file.name}"`);
    } catch (e) {
      setImpexMsg({ ok: false, text: e?.message === "Not a PhoeniX configuration file" || e?.message === "Invalid configuration file format" ? e.message : `Could not import "${file.name}": not valid JSON.` });
    } finally {
      setImpexImporting(false);
    }
  }
  async function readJsonTarget(target) {
    /* Task 537: bounded lane — a hung host left the import stuck on "…" forever. 20s abort,
       honest timeout copy (every other lane here is bounded). */
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), 20000);
    /* Task 541 bug hunt: the 20s abort covered only the CONNECTION phase — the timer was
       cleared in the finally the moment headers arrived, and `response.text()` hung
       unbounded on a host that stalls its body. The fetch AND the body read now share the
       one 20s lane (the abort rejects text() with the same honest timeout copy). */
    let response;
    let body;
    try {
      response = await fetch(target, { cache: "no-store", signal: ac.signal });
      body = await response.text();
    } catch (e) {
      if (ac.signal.aborted) throw new Error("The link took too long to answer (20s)");
      throw e;
    } finally {
      window.clearTimeout(timer);
    }
    if (!response.ok) {
      let message = `The link returned ${response.status}`;
      try { message = JSON.parse(body)?.error || message; } catch {}
      throw new Error(message);
    }
    try {
      const parsed = JSON.parse(body);
      return typeof parsed === "string" ? JSON.parse(parsed) : parsed;
    } catch {
      throw new Error("That link did not return JSON");
    }
  }
  async function importConfigurationFromUrl() {
    const raw = impexUrl.trim();
    // r32 (img 5212, user: "even if i put this whole json copy and pasted it
    // its not working"): the box accepts the PASTED EXPORT ITSELF — a config
    // JSON copy no longer trips the "has to start with http://" URL gate.
    if (raw.startsWith("{")) {
      try {
        importConfigurationData(JSON.parse(raw), "the pasted JSON");
        setImpexUrl("");
      } catch (e) {
        setImpexMsg({ ok: false, text: e?.message === "Not a PhoeniX configuration file" || e?.message === "Invalid configuration file format" ? e.message : "That paste is not valid JSON — copy the whole configuration export (it starts with { and ends with })." });
      }
      return;
    }
    // r32 (img 5211, user: the /stremio/<uuid>/manifest.json paste answered
    // "Invalid configuration file format"): the addon's OWN install URL is
    // generated FROM the stored account configuration — bridge to the new
    // /api/manifest-config/<uuid> (export-shaped JSON, keys stripped
    // server-side; same trust level as the manifest itself) instead of
    // failing the shape gate on the manifest document.
    const stremioMatch = raw.match(/^(https?:\/\/[^/]+)\/stremio\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:\.manifest\.json|\/manifest\.json)\/?$/i);
    if (stremioMatch) {
      setImpexImporting(true);
      try {
        const bridgeUrl = `${stremioMatch[1]}/api/manifest-config/${stremioMatch[2].toLowerCase()}`;
        let data;
        try {
          data = await readJsonTarget(bridgeUrl);
        } catch (error) {
          // Cross-origin dashboard → bridge: the same proxy ladder as the
          // generic flow (CORS refuses the direct fetch, the server-side
          // proxy fetches it instead).
          if (!(error instanceof TypeError)) throw error;
          data = await readJsonTarget(`/api/proxy-config?url=${encodeURIComponent(bridgeUrl)}`);
        }
        importConfigurationData(data, "the addon URL", { stripCredentials: true });
        setImpexUrl("");
      } catch (e) {
        setImpexMsg({ ok: false, text: "Could not import from that link: " + (e?.message || e) });
      } finally {
        setImpexImporting(false);
      }
      return;
    }
    // r32: the COMPACT install URL form — /<segment>/manifest.json carries
    // the configuration embedded in the segment; decode it locally (no
    // server round-trip) exactly like the addon boot does.
    const segMatch = raw.match(/^https?:\/\/[^/]+\/([^/?#]+)\/manifest\.json\/?$/i);
    if (segMatch && !/^stremio$/i.test(segMatch[1])) {
      /* Task 541 bug hunt: decodeURIComponent threw a URIError on a segment carrying a bare
         '%' (…/abc%zz/manifest.json) OUTSIDE every try/catch — an unhandled rejection, the
         press died silently, no message, the button never even showed busy. An honest
         import error now covers the whole decode lane. */
      let decoded = null;
      try {
        decoded = await decodeInstallSegmentJson(decodeURIComponent(segMatch[1]));
      } catch (e) {
        setImpexMsg({ ok: false, text: "That install URL is malformed (its segment is not valid URL-encoded text), so it could not be imported." });
        return;
      }
      if (decoded) {
        try {
          importConfigurationData(decoded, "the install URL", { stripCredentials: true });
          setImpexUrl("");
        } catch (e) {
          setImpexMsg({ ok: false, text: e?.message || "That install URL did not carry a usable configuration." });
        }
        return;
      }
      // not a decodable segment — fall through to the generic fetch flow
    }
    try {
      const { protocol } = new URL(raw);
      if (protocol !== "http:" && protocol !== "https:") throw new Error("unsupported protocol");
    } catch {
      setImpexMsg({ ok: false, text: "Enter a valid link — it has to start with http:// or https:// (or paste the exported JSON itself)." });
      return;
    }
    setImpexImporting(true);
    try {
      let data;
      try {
        data = await readJsonTarget(raw);
      } catch (error) {
        // CORS/network blocks fall back to the server-side proxy (same
        // ladder as the reference engine's proxy-manifest fallback).
        if (!(error instanceof TypeError)) throw error;
        data = await readJsonTarget(`/api/proxy-config?url=${encodeURIComponent(raw)}`);
      }
      importConfigurationData(data, "the configuration URL", { stripCredentials: true });
      setImpexUrl("");
    } catch (e) {
      // r32: a plain MANIFEST document pasted as a generic link gets an
      // honest pointer instead of the bare shape-gate error.
      const shapeMsg = String(e?.message || e);
      setImpexMsg({ ok: false, text: shapeMsg === "Invalid configuration file format"
        ? "That link returned an addon manifest, not a configuration export — paste YOUR addon's /stremio/<uuid>/manifest.json link, its /<segment>/manifest.json install URL, or the exported JSON itself."
        : "Could not import from that link: " + shapeMsg });
    } finally {
      setImpexImporting(false);
    }
  }
  // ── Task 237: Danger Zone ────────────────────────────────────────────────
  // Reset: EVERY user gets it (fresh + signed-in). It resets the working
  // configuration — every setting, both libraries and the activated marker —
  // back to the defaults. The SERVER copy is only ever touched by Save
  // (Task 196): a signed-in user who resets and then presses Save
  // Configuration publishes the reset; who closes instead loses nothing on
  // the server. Delete: signed-in users only; the password is asked again
  // (irreversible), the final warning confirms, and the server removes the
  // account and every stored byte of it.
  function requestResetConfiguration() {
    setResetConfirmOpen(true);
  }
  function confirmResetConfiguration() {
    suppressChangeLog(); // r25: the bulk default reset is one "Reset" entry
    setResetConfirmOpen(false);
    // Same reset shape as accountSignOut's "back to the default
    // configuration" block, minus the session teardown — Reset keeps the
    // user signed in (their saved configuration is one Load away).
    setSelectedSources(Object.fromEntries(providers().map((p) => [p.key, true])));
    setSelectedQualities(initialSelectedQualities);
    setSubtitlesDisabled(true); // Task 285 r14: the DEFAULT is now subtitles off (new-configuration parity)
    resetSubtitleDraftSettings(); // Task 267: a defaults reset includes the whole Subtitles draft
    /* Task 537: the FebBox ui cookie is account-scoped CREDENTIAL data — the card copy
       promises "every setting", and sign-out already clears it for the exact
       cross-contamination reason; Reset-to-defaults must not leave it loaded either. */
    setFebboxToken("");
    setDisableDirect(false);
    setQualityLimits({});
    setGroupBy("none");
    setSortBy("quality");
    setProviderOrder([]);
    setMaxTimeout(15);
    setMinSizeGb("");
    setMaxSizeGb("");
    const defPair = { name: DEFAULT_FORMATTER_TEMPLATES.name, description: DEFAULT_FORMATTER_TEMPLATES.description };
    setFormatterName(defPair.name);
    setFormatterDescription(defPair.description);
    setCommittedFormatter(defPair);
    setFormatterPreset(detectFormatterPreset(defPair.name, defPair.description));
    /* Task 541 bug hunt: same preview-scenario reset as sign-out — Reset-to-defaults must
       not leave a committed Preview scenario (or its input) in the "default" draft. */
    setPreviewInput(applyScenarioInput("movie"));
    setCommittedPreviewInput(null);
    setActiveTemplateId(null);
    rememberEditingSaved(null);
    setEditorBaseline(defPair);
    setSavedTemplates([]); // Task 198: libraries reset — the server copy comes back with the next login/Load
    setLocalVersions([]);
    clearActivatedVersion();
    setVersionFollowArmed(false); // Task 236: nothing is armed on a fresh default draft
    setInstallHints(null);
    setSavedBaseline(null);
    importedApiKeysRef.current = null;
    // Task 285 r5: a deliberate reset discards the draft — a pending-save
    // stash (r5 recovery slot) must never re-publish the discarded config on
    // the next signed-in open.
    clearPendingAccountSave();
    setAccountTick((t) => t + 1);
    logChange("Reset to defaults"); // r25 Recent changes
    setImpexMsg({ ok: true, text: "Configuration reset to defaults. Press Save Configuration to publish the reset to your saved configuration on the server — or Load your saved configuration to get everything back." });
  }
  function requestDeleteAccount() {
    if (!accountRef.current?.uuid) { setImpexMsg({ ok: false, text: "You must be signed in to delete your account." }); return; }
    setDeletePw(""); setDeleteAddonPw(""); setDeletePwShow(false);
    setImpexMsg(null);
    setDeletePwOpen(true);
  }
  function confirmDeletePassword() {
    if (!deletePw.trim()) return;
    if (requiresAddonPassword && !deleteAddonPw.trim()) return;
    setDeletePwOpen(false);
    setDeleteFinalOpen(true);
  }
  async function confirmDeleteAccountFinal() {
    const uuid = accountRef.current?.uuid;
    if (!uuid || deletingAccount) return;
    setDeletingAccount(true);
    try {
      // Task 285 r4: cold-start resilient like every other account call — a
      // render-router 502 means the request never executed, so the retry is
      // safe for this destructive op too.
      const res = await fetchResilient(`/api/config/delete-user/${encodeURIComponent(uuid)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: deletePw, addonPassword: deleteAddonPw || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || `Delete failed (${res.status}).`);
      // The account is gone server-side: forget the LEGACY local registry
      // keys (r30: boot-purged anyway — these lines only serve browsers that
      // still carried them) and return the page to a clean anonymous default
      // (accountSignOut's reset).
      try { localStorage.removeItem(LS.savedAccounts); } catch {}
      // Task 285 r14: the deleted account must not come back as a
      // reload-resume prompt — clear the pointer when it names this uuid.
      try { localStorage.removeItem(LS.lastAccount); } catch {}
      accountSignOut();
      setDeleteFinalOpen(false); setDeletePw(""); setDeleteAddonPw("");
      setAccountMsg({ kind: "ok", text: "Account permanently deleted — your saved configuration and every setting were removed from the server." });
    } catch (e) {
      // Honest recovery: a rejected delete (wrong password / gate) returns
      // to the password step with the server's error — the final warning
      // never lingers as a dead end.
      setDeleteFinalOpen(false);
      setDeletePwOpen(true);
      setImpexMsg({ ok: false, text: "Delete failed: " + (e?.message || e) });
    } finally {
      setDeletingAccount(false);
    }
  }
  // Task 130: versions get the formatter section's save UX — the SAME naming
  // dialog handles Save (empty name) and Rename (prefilled).
  function openVersionSaveDialog() {
    setVersionRenameId(null);
    setVersionDialogName("");
    setVersionDialogError("");
    setVersionDialogOpen(true);
  }
  function openVersionRenameDialog(id) {
    const version = localVersions.find((v) => v.id === id);
    if (!version) return;
    setVersionRenameId(id);
    setVersionDialogName(version.label);
    setVersionDialogError("");
    setVersionDialogOpen(true);
  }
  function confirmVersionSaveDialog() {
    const label = versionDialogName.trim();
    if (!label) {
      setVersionDialogError("Give this version a name first.");
      versionDialogInputRef.current?.focus();
      return;
    }
    if (versionRenameId) {
      const entry = localVersions.find((v) => v.id === versionRenameId);
      if (entry) {
        const next = localVersions.map((v) => (v.id === versionRenameId ? { ...v, label } : v));
        persistVersions(next);
        // Task 233: renames survive a reload immediately too.
        void persistLibraryToServer(next, activatedVersionId).then((ok) => {
          if (!ok) setVersionError("Renamed here — press Save Configuration to store the new name on the server copy too.");
          // Task 541 bug hunt: a SUCCESSFUL version action clears the note — a stale
          // fallback message used to linger on the Account tab through later actions.
          else setVersionError("");
        });
        logChange(`Renamed version to "${label}"`); // r25 Recent changes
      }
      setVersionRenameId(null);
      setVersionDialogOpen(false);
      return;
    }
    const config = buildConfig();
    // Task 198: the snapshot strips the LIBRARY fields — versions nest
    // inside versions otherwise, growing the payload on every save.
    const version = {
      // Task 239: +2 chars of entropy — the id is the capability token for
      // the version's store sid (streams resolve through it), so a longer
      // random tail keeps timestamp-adjacent ids from being enumerable.
      id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      label,
      createdAt: new Date().toISOString(),
      config: stripLibraries(config),
    };
    // Task 124 semantics kept: the version's OWN sync id, so its install
    // link live-syncs to that version's config, cross-device.
    version.config.sync_id = version.id;
    try {
      fetch(`/api/config/${version.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...version.config, ...versionStoreAuthFields() }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
    persistVersions([...localVersions, version]);
    // Task 233: a newly saved version is durable immediately — a reload right
    // after saving must not lose it (same report class as Delete).
    void persistLibraryToServer([...localVersions, version], activatedVersionId).then((ok) => {
      if (!ok) setVersionError("Saved here — press Save Configuration to store this version on the server copy too.");
    });
    logChange(`Saved a config version "${label}"`); // r25 Recent changes (reference wording)
    setVersionDialogOpen(false);
  }
  function installVersionLink(id) {
    setVersionError("");
    const version = localVersions.find((v) => v.id === id);
    if (!version) { setVersionError("Could not build that version's link."); return; }
    // Task 241: the copy/install store-POST previously wrote the version's
    // LIBRARY embed over its own store entry on EVERY gesture — a stale or
    // historically-poisoned embed (the pre-238 all-on era) silently
    // re-poisoned a healthy store copy and the addon went back to serving
    // off-list sources. Signed-in installs resolve through the version URL,
    // whose middleware seeds the store ABSENT-ONLY/STALE-ONLY (Task 239) —
    // the gesture POST is redundant there and only ever harmful. Version
    // CREATION (confirmVersionSaveDialog), the armed save and "Save this
    // change" remain the writers of fresh bytes. Anonymous installs (the
    // embedded-segment URL) keep the POST — their store entry drives live-sync.
    if (!accountRef.current?.uuid) {
      try {
        fetch(`/api/config/${version.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...(version.config || {}), sync_id: version.id }),
          keepalive: true,
        }).catch(() => {});
      } catch {}
    }
    // Task 231 (direct user order, superseding the Task 230 alias): every
    // version installs ITS OWN addon — the per-version install URL
    // /stremio/<uuid>-<versionId>/manifest.json — running THAT version's
    // saved settings, so separate versions can sit side by side in the app
    // instead of "That addon is already installed". The gear button on any
    // of them still opens the MAIN account dashboard (main uuid login).
    // Anonymous falls back to the embedded segment (no account exists to
    // hang the version URL on).
    // Task 267: version installs honor the Platform control too — WEBAPP
    // opens the version's manifest on web.stremio.com, APP deep-links the app.
    const versionUrl = (path) => `${window.location.origin}${path}`;
    if (accountRef.current?.uuid) {
      const u = `/stremio/${accountRef.current.uuid}-${version.id}/manifest.json`;
      if (subPlatform === "webapp") window.location.href = `https://web.stremio.com/#/addons?addon=${encodeURIComponent(versionUrl(u))}`;
      else window.location.href = `stremio://${window.location.host}${u}`;
      return;
    }
    manifestPath({ ...(version.config || {}), sync_id: version.id }).then((path) => {
      if (subPlatform === "webapp") window.location.href = `https://web.stremio.com/#/addons?addon=${encodeURIComponent(versionUrl(path))}`;
      else window.location.href = `stremio://${window.location.host}${path}`;
    }).catch(() => setVersionError("Could not build that version's link."));
  }
  async function copyVersionLink(id) {
    setVersionError("");
    const version = localVersions.find((v) => v.id === id);
    if (!version) { setVersionError("Could not build that version's link."); return; }
    const done = () => {
      setCopiedVersion(id);
      window.setTimeout(() => setCopiedVersion((current) => (current === id ? null : current)), 1600);
    };
    // Task 124: gesture-safe copy — precompute at save time, copy
    // synchronously from the click, async clipboard as backup.
    // Task 241: the store POST here is now ANONYMOUS-ONLY — same reasoning
    // as installVersionLink above (a stale embed must never overwrite the
    // version's own store copy on a mere copy gesture).
    if (!accountRef.current?.uuid) {
      try {
        fetch(`/api/config/${version.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...(version.config || {}), sync_id: version.id }),
          keepalive: true,
        }).catch(() => {});
      } catch {}
    }
    // Task 231 (direct user order, superseding the Task 230 alias):
    // signed-in → the VERSION'S OWN install URL /stremio/<uuid>-<versionId>/
    // manifest.json — installs as a separate addon running this version's
    // saved settings (distinct addon id), gear still opens the main account
    // dashboard. The store POST above still refreshes the version's own
    // entry (the addon resolves its snapshot through it).
    if (accountRef.current?.uuid) {
      const shortUrl = new URL(`/stremio/${accountRef.current.uuid}-${version.id}/manifest.json`, window.location.origin).href;
      const res = copyTextSync(shortUrl);
      if (res.legacyOk) { done(); return; }
      const ok = await res.asyncOk.catch(() => false);
      if (ok) { done(); return; }
      setVersionError("Could not copy — long-press the URL box to copy it.");
      return;
    }
    const cached = versionUrlsRef.current.get(id);
    if (cached) {
      const res = copyTextSync(cached);
      if (res.legacyOk) { done(); return; }
      const ok = await res.asyncOk.catch(() => false);
      if (ok) { done(); return; }
      setVersionError("Could not copy — long-press the URL box to copy it.");
      return;
    }
    try {
      const path = await manifestPath({ ...(version.config || {}), sync_id: version.id });
      const url = new URL(path, window.location.origin).href;
      versionUrlsRef.current.set(id, url);
      const res = copyTextSync(url);
      if (res.legacyOk) { done(); return; }
      const ok = await res.asyncOk.catch(() => false);
      if (ok) { done(); return; }
      setVersionError("Could not copy — long-press the URL box to copy it.");
    } catch {
      setVersionError("Could not build that version's link.");
    }
  }
  // Task 196 (replacing Task 131's activation multi-push): push one config
  // payload into the store under SEVERAL sync ids. Reserved for explicit
  // per-version publish gestures (version-row copy/install links) — never
  // used by the live configuration anymore: nothing syncs outside an
  // explicit Save Configuration press. (Task 537: pushConfigToSyncIds removed —
  // zero callers; the reserved publish gesture never shipped.)
  // Task 242: version-store writes made by the SIGNED-IN dashboard carry the
  // account credentials — the server proves the password and marks the entry
  // VERIFIED (the user's own durable write). Verified entries win over the
  // durable library embed until the account itself moves past them; anything
  // unverified (old clients, stale tabs, anonymous copy gestures) is
  // re-aligned to the library by the version-install path — the sticky-poison
  // leak class (img_5109: a 7-source version serving all 74) is dead.
  function versionStoreAuthFields() {
    if (!accountRef.current?.uuid || !account.password) return {};
    return { auth_uuid: accountRef.current.uuid, auth_password: account.password };
  }
  // Activate = restore EVERY saved option/source/format into the live UI as
  // the current draft. Task 196: activation NO LONGER syncs anything — no
  // store push under the device id or version ids. Like every other edit,
  // the activated snapshot reaches the server (and installed addons) ONLY
  // when the user presses Save Configuration. The marker + in-session
  // "Save this change" affordance below are unchanged.
  // Task 238 — ONE activation path for the gear deep link AND the card's
  // Activate button. Resolution: stable version id → stamped label slug
  // (&label=, the delete+re-create class) → param-as-label-slug (Task 226-era
  // links). WYSIWYG: the applied snapshot is the version's OWN STORE entry —
  // the exact bytes its addon resolves every stream through (GET
  // /api/config/<id>) — falling back to the account's library embed when the
  // store misses (fresh account, purged entry). The old code applied the
  // LIBRARY embed, so a diverged dual copy made the dashboard disagree with
  // the addon's real behavior ("opened test, got aio"): the library is what
  // logins/seeds read, the store is what streams read — the gear must mirror
  // the streams. Divergence between the two copies is then healed by the
  // armed follow (Task 235/236): the applied draft differs from the library
  // embed, so the next save/close publishes the store bytes into BOTH.
  // Task 241: activations are SERIALIZED. The login path can legitimately
  // trigger two in sequence (the durable marker restore, then the
  // ADD-gesture hint when the hints response lands) and both are async
  // (the WYSIWYG store read) — without the chain, interleaved applies made
  // the FINAL draft depend on network timing (the marker's bytes could land
  // after the hint's). Chained: strictly the LAST-REQUESTED activation
  // wins, the earlier one is transient. All callers ride the same chain
  // (deep link, card Activate, marker restore, add-gesture hint).
  const activationChainRef = useRef(Promise.resolve());
  async function resolveAndActivateVersion(keyRaw, { fromDeepLink } = {}) {
    const run = async () => {
    suppressChangeLog(); // r25: the snapshot restore is one "Activated" entry
    const key = String(keyRaw || "").trim().toLowerCase();
    if (!key) return false;
    const labelKey = urlVersionLabel ? String(urlVersionLabel).trim().toLowerCase() : "";
    const version = localVersions.find((v) => String(v.id || "").toLowerCase() === key)
      || (labelKey ? localVersions.find((v) => versionLabelSlug(v.label) === labelKey) : null)
      || localVersions.find((v) => versionLabelSlug(v.label) === key);
    if (!version || !version.config) {
      if (fromDeepLink) setVersionNote({ text: "This version link doesn't match a saved version — your saved configuration stays active.", at: Date.now() });
      return false;
    }
    // WYSIWYG store read — bounded so a stalled request can't hang the
    // activation; any failure falls back to the library embed.
    let appliedConfig = version.config;
    let storeReadOk = false;
    try {
      const storeRead = await Promise.race([
        fetch(`/api/config/${encodeURIComponent(version.id)}`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json().catch(() => null) : null))
          .catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
      if (storeRead && storeRead.config && storeRead.config.sync_id === version.id) {
        appliedConfig = storeRead.config;
        storeReadOk = true;
      }
    } catch { /* library fallback */ }
    // Task 285 r5: WYSIWYG subtitle inheritance — a pre-subtitle-era snapshot
    // (no sub_* fields, no sub_era marker) keeps the dashboard's current
    // subtitle settings, exactly mirroring what the server bridge writes into
    // the version's store entry. The editor therefore shows what the addon
    // will serve instead of an empty Subtitles tab over a serving addon.
    appliedConfig = withInheritedSubsClient(appliedConfig);
    // Task 242 ACTIVATION HEAL: when the store read failed, 404'd (wiped by a
    // deploy/spin-down) or carried a mismatched sync_id, the bytes the addon
    // would serve are NOT the bytes being applied — publish the applied bytes
    // into the version's own store entry right now (with account verification
    // when signed in), so the dashboard and the addon agree from this very
    // session on. Fire-and-forget: the activation never blocks on it.
    if (!storeReadOk && accountRef.current?.uuid) {
      try {
        fetch(`/api/config/${encodeURIComponent(version.id)}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...(appliedConfig || {}), sync_id: version.id, ...versionStoreAuthFields() }),
          keepalive: true,
        }).catch(() => {});
      } catch {}
    }
    // Task 240: the FIRST activation of a session snapshots the current
    // draft (the main configuration) so Deactivate restores exactly those
    // bytes. Switching versions keeps the ORIGINAL main snapshot.
    if (!versionFollowArmed) mainDraftBeforeActivationRef.current = buildConfig();
    applyServerConfig(appliedConfig);
    // r22 security-audit run-1 (sid-holder-reads-api-keys): the store GET now
    // redacts provider key VALUES. The WYSIWYG activation needs them live in
    // the Subtitles tab — restore from the password-verified account load
    // (the same authority that authored them), so a subsequent "Save this
    // change" can never strip the account's keys out of the version snapshot.
    // Best-effort: if the account session is unavailable the inputs stay
    // blank and the user re-enters keys — never a broken save, only an
    // explicit one.
    if (storeReadOk && accountRef.current?.uuid && account.password) {
      try {
        const keyRescue = await Promise.race([
          fetchResilient(`/api/config/load/${encodeURIComponent(accountRef.current.uuid)}`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: account.password }),
          }).then((r) => (r.ok ? r.json().catch(() => null) : null)).catch(() => null),
          new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
        ]);
        const kc = keyRescue && typeof keyRescue.config === "object" ? keyRescue.config : null;
        if (kc) {
          /* Task 537: Subs.ro rides the rescue too — the Task-426 fifth provider was never
             added here, so after a version activation its box came up blank (the server
             redacts subsro_api_key like every other key) and the next "Save this change"
             silently stripped the credential from the version snapshot. */
          const rescued = {
            subsource: typeof kc.subsource_api_key === "string" ? kc.subsource_api_key : "",
            subdl: typeof kc.subdl_api_key === "string" ? kc.subdl_api_key : "",
            wyzie: typeof kc.wyzie_api_key === "string" ? kc.wyzie_api_key : "",
            jimaku: typeof kc.jimaku_api_key === "string" ? kc.jimaku_api_key : "",
            subsro: typeof kc.subsro_api_key === "string" ? kc.subsro_api_key : "",
          };
          if (rescued.subsource || rescued.subdl || rescued.wyzie || rescued.jimaku || rescued.subsro) {
            setSubKeys((prev) => ({
              subsource: prev.subsource || rescued.subsource,
              subdl: prev.subdl || rescued.subdl,
              wyzie: prev.wyzie || rescued.wyzie,
              jimaku: prev.jimaku || rescued.jimaku,
              subsro: prev.subsro || rescued.subsro,
            }));
            suppressChangeLog(); // r25: the rescue belongs to the activation entry
          }
          // Task 321 (security audit run-1, config-sid-get-echo-misses-febbox-
          // ui-token-redaction client half): the server-side sid-read redaction
          // now covers febbox_ui_token too — without this rescue the activation
          // flow would populate a BLANK token box and "Save this change" (which
          // emits only non-empty values) would silently strip the credential
          // from re-saved version snapshots. Same contract as the sub keys:
          // restore from the password-verified account load when blank.
          if (typeof kc.febbox_ui_token === "string" && kc.febbox_ui_token) {
            setFebboxToken((prev) => prev || kc.febbox_ui_token);
          }
        }
      } catch { /* keys stay blank — an explicit re-entry or account load covers it */ }
    }
    // Task 285 r6: the version's own snapshot is now BOTH the screen and the
    // unsaved-banner baseline — activating a version whose subtitles differ
    // from main no longer shows a false "NOT saved yet" (the banner compares
    // the ACTIVE target, and this target is exactly in sync right here).
    versionSubBaselineRef.current = { ...versionSubBaselineRef.current, [version.id]: subStateFromConfigMap(appliedConfig) };
    setVersionFollowArmed(true); // Task 236: a real activation gesture arms the draft-follow
    setActivatedVersionId(version.id);
    logChange(`Activated "${version.label}"`); // r25 Recent changes (reference wording)
    if (fromDeepLink) setVersionNote({ text: `Opened from the "${version.label}" addon — its saved settings are now the active draft.`, at: Date.now() });
    return true;
    };
    const chained = activationChainRef.current.then(run, run);
    activationChainRef.current = chained.catch(() => {});
    return chained;
  }
  // Task 240: the explicit way back to the main configuration. Clears the
  // Activated marker (memory + durable library), restores the session's main
  // bytes into the draft and disarms the follow — Save Changes then edits
  // the main config again. The version keeps serving its own saved settings.
  async function deactivateVersion() {
    const markerId = activatedVersionId;
    if (!markerId) return;
    const label = (localVersions.find((v) => v.id === markerId) || {}).label || "version";
    const mainBytes = mainDraftBeforeActivationRef.current;
    clearActivatedVersion();
    if (mainBytes && typeof mainBytes === "object") applyServerConfig(mainBytes);
    logChange(`Deactivated "${label}"`); // r25 Recent changes
    setVersionNote({ text: `Deactivated "${label}" — the editor is back to your main configuration. Save Configuration stores changes into it. The version keeps serving its own saved settings.`, at: Date.now() });
    const uuid = accountRef.current?.uuid;
    if (uuid) {
      const ok = await persistLibraryToServer(localVersions, null);
      if (!ok) setVersionError("Deactivated here — the Activated marker clears on the server copy after your next Save Configuration.");
    }
  }
  function activateVersion(id) {
    setVersionError("");
    const version = localVersions.find((v) => v.id === id);
    if (!version || !version.config) { setVersionError("That version is gone."); return; }
    void resolveAndActivateVersion(version.id);
  }
  // Task 132: "Save this change" — offered ONLY on the activated version's
  // card while the live settings differ from its snapshot. Saves the current
  // settings INTO that version as its new full snapshot, updates its store
  // entry (so installs made from its link serve the update too), refreshes
  // the cached copy link, and keeps the Activated marker on it.
  // Task 234 (user: "test source also returning streams from cinewave,
  // 4khdhub ... its still not selected to test, its selected to aio"): the
  // old path updated the CLIENT list and the version's own STORE entry but
  // never the account's DURABLE library (server local_versions) — the two
  // copies diverged and the gear's auto-activation + the install seeds kept
  // serving the stale library snapshot (all-sources) while streams ran the
  // fresh one. persistLibraryToServer() (Task 233 machinery) makes the save
  // durable immediately; fail-soft keeps the Save-Configuration fallback.
  function saveChangesToVersion(id) {
    setVersionError("");
    /* Task 541 bug hunt: the version card's "Save this change" was the ONE publish path that
       bypassed the Task-423 subtitle wipe guard (requestSave and the armed "Save into" both
       consult it) — a draft with a cleared Subtitles tab published into the version with no
       confirmation, then re-baselined the banner so the erase looked intentional. The same
       guard now blocks the card button too; the message names the "Save anyway" confirmation
       on the main Save press, which consumes the wipe signature for any later publish. */
    let wipeGate = null;
    try { wipeGate = ensureSubtitleWipeGuard(); } catch { wipeGate = null; }
    if (wipeGate && wipeGate.block) { setVersionError(wipeGate.block); return; }
    const version = localVersions.find((v) => v.id === id);
    if (!version) return;
    if (activatedVersionId !== id) return; // safety: activated card only
    setVersionFollowArmed(true); // Task 236: an explicit save INTO the version owns the draft
    const config = applyLiveFormatterPair(buildConfig());
    // Task 198: snapshots never carry the library fields (no recursive
    // nesting — see confirmVersionSaveDialog).
    const updated = { ...version, config: { ...stripLibraries(config), sync_id: version.id } };
    // Task 285 r6: the card's flash says "Saved ✓" — the unsaved banner must
    // agree with it. Baseline this version's subtitle state from the exact
    // snapshot that was just written.
    versionSubBaselineRef.current = { ...versionSubBaselineRef.current, [id]: subStateFromConfigMap(updated.config) };
    const nextList = localVersions.map((v) => (v.id === id ? updated : v));
    persistVersions(nextList);
    try {
      fetch(`/api/config/${version.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...updated.config, ...versionStoreAuthFields() }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
    // Task 234: the durable library copy must follow — the gear auto-activation
    // and the server's post-deploy seeds read the library, not this store POST.
    void persistLibraryToServer(nextList, activatedVersionId).then((ok) => {
      if (!ok) setVersionError("Saved here — press Save Configuration to store this version's new settings on the server copy too.");
    });
    // The embed-URL changed with the config — drop the stale cached link.
    versionUrlsRef.current.delete(version.id);
    manifestPath(updated.config)
      .then((path) => versionUrlsRef.current.set(version.id, new URL(path, window.location.origin).href))
      .catch(() => {});
    logChange(`Saved changes into "${version.label}"`); // r25 Recent changes
    setSavedVersionFlash(id);
    window.setTimeout(() => setSavedVersionFlash((current) => (current === id ? null : current)), 2200);
  }
  // Task 130: deleting a version always asks first (same rule as templates).
  function requestDeleteVersion(id) {
    const version = localVersions.find((v) => v.id === id);
    if (!version) return;
    setVersionDeleteConfirm({ id, label: version.label });
  }
  function confirmDeleteVersion() {
    if (!versionDeleteConfirm) return;
    const delId = versionDeleteConfirm.id;
    const delLabel = versionDeleteConfirm.label;
    logChange(`Deleted "${delLabel}"`); // r25 Recent changes
    const nextActivated = activatedVersionId === delId ? null : activatedVersionId;
    // Task 131: deleting the ACTIVE version clears the Activated marker too.
    if (activatedVersionId === delId) clearActivatedVersion();
    const next = localVersions.filter((v) => v.id !== delId);
    persistVersions(next);
    setVersionDeleteConfirm(null);
    // Task 233: the deletion is durable immediately — no Save Configuration
    // detour, so a reload+login can never resurrect the version.
    void persistLibraryToServer(next, nextActivated).then((ok) => {
      if (ok) setVersionNote({ text: `"${delLabel}" deleted — removed from the saved configuration on the server too.`, at: Date.now() });
      else setVersionError("Deleted here — press Save Configuration to remove it from the server copy too.");
    });
  }

  // Apply a flat config map (a saved version) back into UI state — the local
  // equivalent of the reference page's server-config restore.
  // Task 198: opts.libraries — ONLY the login path (loadConfiguration) passes
  // it, and when it does the SAVED CONFIG'S libraries (formatter templates,
  // versions, activated marker) replace the in-memory ones — that is the ONE
  // restore path. Version activation deliberately omits it: activating a
  // snapshot restores SETTINGS, never wipes your library.
  function applyServerConfig(config, opts = {}) {
    if (!config || typeof config !== "object") return;
    suppressChangeLog(); // r25: restores (login/activation/import/deactivate) are never per-setting entries
    // Task 555: seed the Stream Badge pack from the restored configuration — DB-first (the
    // server merges badge_pack from its own column at /api/config/load), with the legacy
    // localStorage chip:v1 as the ONE-TIME migration bridge when the server has no pack yet
    // (this deploy's pre-555 packs survive; the bridge key is deleted the moment the DB pack
    // is adopted or the next Save commits — "don't keep any kinds of cache in local
    // browser"). Restored bytes win over this session's staged edits — the same law every
    // other section follows on login/activation (unsaved edits yield to the restore).
    try {
      const pb = window.__phoenixBadges;
      if (pb) {
        const fromDb = typeof config.badge_pack === "string" && config.badge_pack.startsWith("{") ? config.badge_pack : null;
        if (fromDb) {
          if (pb.committed !== fromDb) {
            pb.committed = fromDb; pb.staged = null;
            // Task 557: the prewarm law mounts the chip embed at the dashboard's FIRST tick —
            // often BEFORE this restore lands (a manual login on a fresh device: the chip
            // booted factory defaults and never re-read `committed`). Tell the live embed to
            // re-read now, so the owner's Task-555 law ("after login show the configured
            // settings and options in stream badge as well") holds on EVERY login path, not
            // only when the boot race happens to win. The chip re-reads committed (staged
            // edits die with the restore — the same law every other section follows).
            try {
              for (const fr of document.querySelectorAll(".badges-embed-host iframe")) {
                try { fr?.contentWindow?.postMessage({ type: "phoenix-badge-pack-reset" }, window.location.origin); } catch { /* frame not ready */ }
              }
            } catch { /* no embed mounted — the chip boots with the seed when it mounts */ }
          }
          try { window.localStorage.removeItem("chip:v1"); } catch (e) { /* storage unavailable */ }
        } else if (!pb.committed) {
          try {
            const legacy = window.localStorage.getItem("chip:v1");
            if (legacy && legacy.startsWith("{")) pb.committed = legacy; // bridge until the first Save reaches the DB
          } catch (e) { /* storage unavailable */ }
        }
      }
    } catch (e) { /* the pack must never break a restore */ }
    const sources = {};
    for (const provider of providers()) {
      sources[provider.key] = config[provider.key] === "on" || config[provider.key] === true;
    }
    setSelectedSources(sources);
    const selectedQualitiesObj = {};
    for (const quality of qualities) {
      // Task 521: mirror the SERVER's own absent-key laws (addonConfig.cjs) so a legacy
      // config's checkboxes display its REAL resolver behavior — otherwise a pre-521
      // config (no res_576/res_240/res_144/res_unknown keys) shows the new tiers OFF
      // while the server keeps unknowns and 576p (inherit/fail-open laws), and one
      // silent Save would flip the user's actual behavior.
      //   res_576 absent  → inherit res_480 (576p rode the 480p tier before Task 521)
      //   res_unknown absent → ON (absent = the legacy fail-open keep — unknowns kept)
      //   res_240/res_144 absent → OFF (heights <360p had no tier — dropped whenever a
      //     whitelist was active, which is every config saved through any UI)
      let raw = config[quality.key];
      if (raw == null) {
        if (quality.key === "res_576") raw = config.res_480;
        // Task 621 audit (run-16, F1): the res_1440 inherit law was missing from
        // the restore mirror — the SERVER (addonConfig.cjs) treats an absent
        // res_1440 as inheriting res_1080 (QHD rode the 1080p tier before the
        // 1440p option existed), but the dashboard showed the checkbox OFF and
        // one silent Save emitted res_1440:"off" — silently flipping legacy
        // configs from serving QHD to dropping it. Mirror the server law.
        else if (quality.key === "res_1440") raw = config.res_1080;
        else if (quality.key === "res_unknown") raw = "on";
      }
      selectedQualitiesObj[quality.key] = raw === "on" || raw === true;
    }
    setSelectedQualities(selectedQualitiesObj);
    // Task 609: restore the quality-metadata filter ladders with the SAME
    // absent-key law the res_* restore mirrors (the UI must display the
    // server's REAL behavior): a legacy config carries no stype_*/vcodec_*/
    // hdr_*/bitrate keys at all — the server's filters are INACTIVE (fail-
    // open, everything passes) — so absent keys restore as SELECTED (all-on),
    // which is exactly the posture that reproduces that behavior after a
    // silent Save re-emits them explicitly.
    const restoreClassGroup = (options, pick) => {
      const out = {};
      for (const opt of options) {
        const raw = config[opt.key];
        out[opt.key] = raw == null ? true : (pick(raw));
      }
      return out;
    };
    const onRaw = (v) => v === "on" || v === true;
    setSelectedSourceTypes(restoreClassGroup(sourceTypeOptions, onRaw));
    setSelectedCodecs(restoreClassGroup(codecOptions, onRaw));
    setSelectedHdr(restoreClassGroup(hdrOptions, onRaw));
    setMinBitrateMbps(config.min_bitrate_mbps != null && Number(config.min_bitrate_mbps) > 0 ? String(config.min_bitrate_mbps) : "");
    setMaxBitrateMbps(config.max_bitrate_mbps != null && Number(config.max_bitrate_mbps) > 0 ? String(config.max_bitrate_mbps) : "");
    // Task 610: the Unknown-bitrate toggle — absent (legacy config) = ON (the
    // historical fail-open keep), "off"/false = the explicit drop.
    setKeepUnknownBitrate(config.keep_unknown_bitrate !== "off" && config.keep_unknown_bitrate !== false);
    setSubtitlesDisabled(config.subtitles_disabled === "on" || config.subtitles_disabled === true);
    // Task 266: restore the subtitle provider settings (same flat-map shape
    // they were emitted with).
    setSubKeys({
      subsource: typeof config.subsource_api_key === "string" ? config.subsource_api_key : "",
      subdl: typeof config.subdl_api_key === "string" ? config.subdl_api_key : "",
      wyzie: typeof config.wyzie_api_key === "string" ? config.wyzie_api_key : "",
      jimaku: typeof config.jimaku_api_key === "string" ? config.jimaku_api_key : "",
      subsro: typeof config.subsro_api_key === "string" ? config.subsro_api_key : "",
    });
    // Task 318: restore the febbox credential with the same flat-map shape.
    setFebboxToken(typeof config.febbox_ui_token === "string" ? config.febbox_ui_token : "");
    setSubPrimaryLangs(
      (Array.isArray(config.sub_langs_primary) ? config.sub_langs_primary : String(config.sub_langs_primary || "").split(","))
        .map((c) => String(c || "").trim().toLowerCase())
        .filter((c) => SUB_LANG_TABLE.some((l) => l.code === c))
    );
    setSubSecondaryLangs(
      (Array.isArray(config.sub_langs_secondary) ? config.sub_langs_secondary : String(config.sub_langs_secondary || "").split(","))
        .map((c) => String(c || "").trim().toLowerCase())
        .filter((c) => SUB_LANG_TABLE.some((l) => l.code === c))
    );
    setSubDual(config.sub_dual === "on" || config.sub_dual === true);
    // Task 267: the subsource-reference preference trio restores exactly like
    // the rest of the subtitle settings (all config sync paths share this).
    setSubTypes((() => {
      const csv = Array.isArray(config.sub_types) ? config.sub_types : String(config.sub_types || "").split(",");
      const ids = csv.map((s) => String(s || "").trim().toLowerCase()).filter((s) => ["translated", "retail", "machine", "forced"].includes(s));
      const next = { translated: false, retail: false, machine: false, forced: false };
      for (const id of ids) next[id] = true;
      // Absent/empty → all four (subsource type:0 semantics — the server's
      // sanitizeSubTypes does the same for installs).
      return ids.length ? next : { translated: true, retail: true, machine: true, forced: true };
    })());
    setSubHi(["exclude", "only"].includes(String(config.sub_hi || "")) ? String(config.sub_hi) : "include");
    setSubPlatform(String(config.sub_platform || "") === "webapp" ? "webapp" : "app");
    // ── Task 426: restore the AI translation state (always full-shape —
    // absent fields are the defaults, mirroring the sub-keys restore).
    setTrEnabled(config.tr_enabled === "on" || config.tr_enabled === true);
    setTrProvider(TR_PROVIDER_IDS_UI.includes(String(config.tr_provider || "")) ? String(config.tr_provider) : "gemini");
    // Task 428: the multi-provider tick + extras csv restore; the removed
    // settings (targets/model/workflow/secondary/source/learn/bypass) no
    // longer restore — their keys are gone from the surface entirely.
    setTrMulti(config.tr_multi === "on" || config.tr_multi === true);
    setTrProviders(
      (Array.isArray(config.tr_providers) ? config.tr_providers : String(config.tr_providers || "").split(","))
        .map((s) => String(s || "").trim().toLowerCase())
        .filter((s) => TR_PROVIDER_IDS_UI.includes(s) && s !== String(config.tr_provider || "").trim().toLowerCase())
    );
    setTrKeys((() => {
      const next = {};
      for (const p of TR_PROVIDERS_UI) {
        if (p.configKey && typeof config[p.configKey] === "string" && config[p.configKey].trim()) next[p.id] = config[p.configKey].trim().slice(0, 400);
      }
      return next;
    })());
    setTrCustomUrl(typeof config.tr_custom_url === "string" ? config.tr_custom_url : "");
    setTrCustomModel(typeof config.tr_custom_model === "string" ? config.tr_custom_model : "");
    // Task 466: the per-provider model picks restore with the AI state —
    // a saved pick re-selects itself in the model dropdown (catalog lists
    // re-load lazily; the pick itself needs no catalog).
    setTrModels((() => {
      const next = {};
      for (const p of TR_PROVIDERS_UI) {
        const v = typeof config[`tr_model_${p.id}`] === "string" ? config[`tr_model_${p.id}`].trim().slice(0, 120) : "";
        if (v) next[p.id] = v;
      }
      return next;
    })());
    // Task 429: the learn pair restores with the AI state (same full-shape
    // rule — absent fields are the defaults; codes filter against the table).
    setTrLearnEnabled(config.tr_learn_enabled === "on" || config.tr_learn_enabled === true);
    setTrLearnLangs(
      (Array.isArray(config.tr_learn_langs) ? config.tr_learn_langs : String(config.tr_learn_langs || "").split(","))
        .map((c) => String(c || "").trim().toLowerCase())
        .filter((c) => SUB_LANG_TABLE.some((l) => l.code === c))
    );
    // Task 432: the explicit target picks restore the same full-shape rule
    // (array-or-csv, table-filtered; capped at 6 since Task 433 — admission
    // re-caps anyway).
    setTrTargets(
      (Array.isArray(config.tr_target_langs) ? config.tr_target_langs : String(config.tr_target_langs || "").split(","))
        .map((c) => String(c || "").trim().toLowerCase())
        .filter((c) => SUB_LANG_TABLE.some((l) => l.code === c))
        .slice(0, 6)
    );
    setTrTest({});     // stale verdicts never survive a restore
    setTrTesting(null);
    setSubTest(null); // stale verdicts never survive a restore
    setSubTestSig("");
    /* Task 541 bug hunt: the verdict MAPS died here but the tested-SIGNATURE refs lived on —
       a restored config whose key equals a previously tested value skipped the hydration
       re-test (the ref said "already tested") while the fresh verdict map showed Untested.
       The refs follow their maps now. */
    subTestedSigsRef.current = {};
    trTestedSigsRef.current = {};
    // Task 285 r4: login restores are the one place the SERVER's own bytes
    // enter the screen — snapshot their subtitle summary so the banner
    // compares the live UI against what the account actually carries (version
    // activations without opts.libraries deliberately don't touch this).
    if (opts.libraries) serverSubStateRef.current = subStateFromConfigMap(config);
    setDisableDirect(config.disable_direct === "on" || config.disable_direct === true);
    setGroupBy(config.group_by || "none");
    setSortBy(config.sort_by || "quality");
    setProviderOrder(
      typeof config.provider_order === "string" && config.provider_order.trim()
        ? config.provider_order.split(",").map((id) => id.trim()).filter(Boolean)
        : []
    );
    setMaxTimeout(Number(config.max_timeout) || 15); // Task 537: a stored "30" must hydrate as the number the segmented row compares
    setMinSizeGb(config.min_size_gb != null && config.min_size_gb !== "" ? String(config.min_size_gb) : "");
    setMaxSizeGb(config.max_size_gb != null && config.max_size_gb !== "" ? String(config.max_size_gb) : "");
    // Task 549: the badge_pack_url restore (Task 548) is GONE with the option.
    // Task 169: a version activation IS an apply path for the formatter pair —
    // it re-bases the editor's dirty baseline (the stale one would light the
    // Modified pill against a pair the user never touched).
    // Task 604 (owner: "after active and reload the page and logging in again …
    // doesnot show the activated box and does not properly activated" + "if i do
    // changes for formats again without pressing it again it doesn't shows modify
    // the saved"): the settings-only apply NO LONGER blind-wipes the applied-format
    // marker and its provenance. The pair's VALUE decides (the Task-169 law the
    // editor already follows): when the applied pair's bytes exactly match a saved
    // template's bytes, THAT template is what's applied — the marker and the
    // "Save modified" provenance re-derive to it. Every settings-only path rides
    // this branch (the login's Task-240 version reactivation, a version-card
    // activation, Deactivate, gear deep links), so a reload+login keeps the
    // activated format activated — its ✓ and the modify pill return without the
    // user re-tapping the row. A pair no template matches stays unmarked: honest,
    // no saved format owns bytes the snapshot overwrote. (On the login path this
    // re-derivation runs against the PRE-LOGIN library and the libraries branch
    // below immediately overrides it with the persisted marker.)
    const pair = normaliseFormatterPair(config.formatter_name, config.formatter_description);
    const fmtName = pair.name;
    const fmtDesc = pair.description;
    const matchedSaved = savedTemplates.find((t) => t.name === fmtName && t.description === fmtDesc) || null;
    setFormatterName(fmtName);
    setFormatterDescription(fmtDesc);
    setCommittedFormatter({ name: fmtName, description: fmtDesc }); // Task 170: activation IS a press — the snapshot's pair becomes live
    setFormatterPreset(detectFormatterPreset(fmtName, fmtDesc));
    setActiveTemplateId(matchedSaved ? matchedSaved.id : null);
    rememberEditingSaved(matchedSaved ? matchedSaved.id : null);
    setEditorBaseline({ name: fmtName, description: fmtDesc });
    // Task 508: the saved PREVIEW scenario restores on every apply path
    // (boot/login/version activation) — the committed mirror re-bases too,
    // so the activation IS a press (the Task-170 mirror law).
    const restoredPreview = parsePreviewInputConfig(config.formatter_preview);
    if (restoredPreview) {
      setPreviewInput(restoredPreview);
      setCommittedPreviewInput(restoredPreview);
    }
    const limits = {};
    for (const [key, value] of Object.entries(config)) {
      if (key.startsWith("quality_limit_")) {
        const providerId = key.slice("quality_limit_".length);
        limits[providerId] = Number(value);
      }
    }
    setQualityLimits(limits);
    // r24 THEMES: a saved config's look restores on every load/activation
    // path (login, version activate, gear deep link) — the durable copy is
    // the saved config. r30: the base light/dark choice rides the same JSON
    // (uiTheme) and restores with it; everything else stays memory-only.
    const restoredLook = parseLookConfig(config.look);
    setLook(restoredLook);
    if (restoredLook.uiTheme === "light" || restoredLook.uiTheme === "dark") setTheme(restoredLook.uiTheme);
    // Task 198: the login path restores THIS uuid's libraries from its saved
    // config — formatter templates, config versions and the activated marker
    // all come from the server, never from localStorage. Legacy
    // configs without library fields restore EMPTY libraries (the saved
    // truth owns everything), and a template exactly matching the loaded
    // formatter pair starts as the applied one (old boot parity).
    if (opts.libraries) {
      const libs = sanitizeLibraries(config);
      setSavedTemplates(libs.templates);
      setLocalVersions(libs.versions);
      if (libs.activeVersionId) setActivatedVersionId(libs.activeVersionId);
      else setActivatedVersionId(null);
      // Task 386: the persisted applied-format marker WINS (the applied
      // format stays applied until the user picks another one, exactly as
      // saved); the exact-match compare remains only as the fallback for
      // configs saved before the marker existed.
      // Task 604: the "Save modified" provenance rides the restored marker —
      // after reload+login an edit to the applied format offers the modify
      // pill immediately, without the user re-tapping the row first (the
      // exact report). The exact-match fallback re-derives it the same way.
      if (libs.activeTemplateId) { setActiveTemplateId(libs.activeTemplateId); rememberEditingSaved(libs.activeTemplateId); }
      else {
        const hit = libs.templates.find((t) => t.name === fmtName && t.description === fmtDesc);
        if (hit) { setActiveTemplateId(hit.id); rememberEditingSaved(hit.id); }
      }
    }
  }

  const statusById = useMemo(() => {
    const map = {};
    for (const [id, p] of Object.entries(statusData?.providers || {})) map[id] = p;
    return map;
  }, [statusData]);

  const tabs = [
    { id: "overview", label: "Overview", icon: LayoutDashboard, badge: null },
    { id: "sources", label: "Sources", icon: Film, badge: String(selectedProviderCount) },
    { id: "filtering", label: "Filtering", icon: FilterIcon, badge: activeFilterCount || null },
    // Task 103: the formatter is its own section, right after Filtering (the
    // reference page's menu order), migrated out of Playback.
    { id: "formatter", label: "Formatter", icon: WandIcon, badge: savedTemplates.length ? String(savedTemplates.length) : null },
    { id: "playback", label: "Playback", icon: SlidersHorizontal, badge: null },
    // Task 266: Subtitles gets its own tab, after Playback and before Status
    // (user order), carrying the official provider keys, the Test API key
    // button and the language/dual settings. The master switch lives at the
    // TOP of the Sources tab (renamed from the old Playback "Hide subtitles").
    { id: "subtitles", label: "Subtitles", icon: CaptionsIcon, badge: null },
    // Task 510 (user order): the Stream Badges tab — the Chip badge-pack
    // editor (github.com/aljaz-h/chip, integrated verbatim at /chip/) — sits
    // directly BELOW Subtitles and ABOVE Themes, exactly as ordered. The
    // editor rides the Task-471 persistent-embed law (mounted once, shown/
    // hidden — a keyed-pane mount would remount it on every tab switch and
    // destroy the in-progress pack design), the same way the Status embed
    // lives outside .content.
    // Task 512 (user order): the section is named "Stream Badge" (singular);
    // the internal id stays "streambadges" — no URL/hash contract, but the
    // stable id keeps the pane/condition code and any saved state intact.
    { id: "streambadges", label: "Stream Badge", icon: BadgeIcon, badge: null },
    // r24 THEMES (user order): the reference page's Look section, renamed
    // Themes, as its own tab right before Status.
    { id: "themes", label: "Themes", icon: LookIcon, badge: null },
    // r24 (user order: "change the icon of status section same to same from
    // that website"): the Status tab now carries the reference's pulse icon.
    { id: "status", label: "Status", icon: ActivityPulse, badge: null },
    { id: "account", label: "Account", icon: Settings2, badge: localVersions.length ? String(localVersions.length) : null },
  ];

  // Task 576 (lantern nav): the lantern indexes items positionally, React
  // state keys them by id — map here, and keep the latest selection callback
  // reachable from the mount-once bridge effect. Task 579: drag picks and
  // click picks now take DIFFERENT paths — a DRAG pick only switches the
  // section (the bar never shrinks under the owner's hand), a CLICK pick
  // still funnels through pickSection so the full→mini shrink + lantern-hold
  // law applies ("if user select the full extended slide bar and changes
  // from any section to other section then make it shrink …").
  const nlActiveIndex = tabs.findIndex((t) => t.id === activeTab);
  nlSelectRef.current = (i, viaDrag) => {
    const t = tabs[i];
    if (!t) return;
    // Task 579 (owner: "after user selects the section then only move to
    // small mini slider bar, not when user is sliding/dragging the lantern
    // or scrolling down. after user open any section then only show the mini
    // slider bar when user uses extended slider bar"): a lantern DRAG pick
    // changes the section but must NOT play the full→mini shrink — the bar
    // stays as it is; ONLY a real click pick (tap on a section) moves the
    // bar down to mini. Scrolling never picks at all.
    if (viaDrag) setActiveTab(t.id);
    else pickSection(t.id);
  };

  const textareaStyle = {
    width: "100%",
    boxSizing: "border-box",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.8rem",
    lineHeight: 1.5,
    padding: "10px",
    borderRadius: "8px",
    border: "1px solid var(--line)",
    background: "var(--surface)",
    color: "var(--text)",
    resize: "vertical",
  };
  // Task 107: naming dialog input (Save-beside-Export flow).
  const inputModalStyle = {
    width: "100%",
    boxSizing: "border-box",
    padding: "9px 12px",
    fontSize: "0.9rem",
    border: "1px solid var(--line)",
    borderRadius: "8px",
    background: "var(--surface)",
    color: "var(--text)",
    font: "inherit",
  };

  // ── Task 627: the Task-393/395 consent gate + 404 landing page are GONE
  // (owner: the disclaimer must not block the configuration UI any more —
  // it lives in the footer's Privacy Policy / Disclaimer notices). The
  // first thing an unauthenticated visitor sees is the loading gate below.

  // ── loading gate (sources registry) ──
  // Task 388 (P3 hunt): a TERMINAL registry failure is honest — the user gets
  // what happened, a Retry button (sourcesRetryTick re-runs the load effect),
  // and the manual-reload escape hatch — never an eternal spinner. The page
  // still cannot render editable with an empty registry (see the fetch effect:
  // a save under an empty registry would silently re-enable turned-OFF
  // sources via the server's fail-open default).
  if (!sourcesReady || !selectedSources) {
    if (sourcesError) {
      return h("div", { style: { minHeight: "100vh", display: "grid", placeItems: "center", background: "var(--bg)", color: "var(--muted)", gap: "12px", padding: "24px", textAlign: "center" } },
        h(AlertTriangleIcon, { size: 28 }),
        h("span", { style: { fontSize: "0.95rem", fontWeight: 600, color: "var(--text)" } }, "Couldn't load the source registry"),
        h("p", { style: { margin: 0, fontSize: "0.82rem", lineHeight: 1.5, maxWidth: "420px" } }, "The server did not respond after several retries — it may be waking up or offline. Your saved configuration is safe on the server; nothing was changed."),
        h("button", { className: "button", type: "button", onClick: () => { setSourcesError(false); setSourcesReady(false); setSourcesRetryTick((t) => t + 1); } }, "Try again"),
      );
    }
    return h("div", { style: { minHeight: "100vh", display: "grid", placeItems: "center", background: "var(--bg)", color: "var(--muted)", gap: "12px" } },
      h("div", { style: { width: "36px", height: "36px", border: "3px solid var(--line)", borderTopColor: "var(--accent)", borderRadius: "999px", animation: "spin 0.7s linear infinite" } }),
      h("span", { style: { fontSize: "0.88rem", fontWeight: 600 } }, "Loading sources…"),
      h("style", null, "@keyframes spin{to{transform:rotate(360deg)}}"),
    );
  }

  const subtitleFor = (tabId) => tabId === "overview" ? "Install status & your settings"
    : tabId === "sources" ? `${selectedProviderCount} sources · ${selectedQualityCount} qualities`
    : tabId === "filtering" ? "Resolutions, quality & stream filters"
    : tabId === "formatter" ? "Templates, saved formats & live preview"
    : tabId === "playback" ? "Grouping & timeouts"
    : tabId === "themes" ? "Looks, colors & motion"
    : tabId === "streambadges" ? "Badge pack editor" // Task 513: this tab had no branch — it fell through to the account fallback
    : tabId === "subtitles" ? "Subtitle sources, keys & AI translation" // Task 537: the Subtitles tab fell through to the Account fallback ("Versions & session")
    : tabId === "status" ? "Provider health"
    : "Versions & session";

  return h("div", { className: `app-layout${navBar === "mini" ? " is-collapsed" : ""}${navBar === "hidden" ? " is-hidden" : ""}${navFx ? ` is-${navFx}` : ""}` },
    // r24 THEMES: the aurora glow layer (fixed, behind everything; opacity
    // driven by --lk-aur, 0 = invisible at our defaults).
    // r34 (user img_5215): the fixed gradient layer — the reference paints
    // its background IMAGE on a position:fixed inset:0 element (#bg,
    // z-index:-3) with the body carrying only the SOLID colour, so the
    // gradient is always viewport-sized and the Angle slider reads instantly.
    // Painting it on the body box stretched it over the whole document and
    // the visible slice barely moved (the reported "angle not working").
    h("div", { className: "look-bg", "aria-hidden": "true" }),
    h("div", { className: "look-aur", "aria-hidden": "true" }, h("i"), h("i"), h("i")),
    // ── sidebar ──
    h("aside", { className: `sidebar${navBar !== "hidden" ? " is-open" : ""}` },
      h("div", { className: "sidebar-head" },
        h("a", { className: "sidebar-brand", href: "/" },
          h("img", { src: ICON, alt: "" }),
          h("span", { className: "sidebar-brand-text" },
            h("span", { className: "brand-name" }, "PhoeniX"),
            h("span", { className: "brand-subtitle" }, "Source control"),
          ),
        ),
        // Task 578: the three-dot rides IN the bar. full → mini (shrink/fade
        // right-to-left), mini → full (fade-open from the logo). The topbar
        // three-dot reopens a hidden bar at mini.
        h("button", { className: "collapse-btn", onClick: () => {
          const cur = navBarRef.current;
          if (cur === "full") {
            setNavFx("shrinking");
            setNavBar("mini");
            clearTimeout(navFxTimer.current);
            navFxTimer.current = setTimeout(() => setNavFx(null), 640);
          } else if (cur === "mini") {
            setNavFx("expanding");
            setNavBar("full");
            clearTimeout(navFxTimer.current);
            navFxTimer.current = setTimeout(() => setNavFx(null), 700);
          } else {
            setNavBar("mini");
          }
        }, "aria-label": navBar === "full" ? "Shrink sidebar" : "Extend sidebar", title: navBar === "full" ? "Shrink" : "Extend" },
          h(Menu, { size: 16 }),
        ),
      ),
      h("nav", { className: "sidebar-nav", "aria-label": "Dashboard sections", ref: navRef },
        // Task 581 (owner: "Remove the configuration text from the extended slider
        // bar and move the overview on top and all other, remove the gap from
        // top"): the CONFIGURE heading strip is GONE — Overview is the first
        // thing in the bar under the brand head, and the only top space left is
        // the demo's own lantern-hang headroom (the formula padding).
        tabs.map((tab) => h("button", {
          key: tab.id, className: `nav-item${activeTab === tab.id ? " is-active" : ""}`,
          onClick: () => pickSection(tab.id),
          "aria-current": activeTab === tab.id ? "page" : undefined,
          title: navBar === "mini" ? tab.label : undefined,
        },
          h(tab.icon, { size: 18, strokeWidth: 2 }),
          h("span", null, tab.label),
          tab.badge ? h("span", { className: "nav-badge" }, tab.badge) : null,
          // Task 576: the lantern's per-item lit dot — glows only while the
          // lantern is hooked on THIS item (driven by aria-current + the nav's
          // data-nl-hooked state in CSS).
          h("i", { className: "nl-dot", "aria-hidden": "true" }),
        )),
        // Task 576: React owns the empty lantern layer; the lantern module
        // fills it imperatively (rail, wall hooks, light pool, lamp).
        h("div", { className: "nl-layer", "aria-hidden": "true", ref: nlLayerRef }),
        h(NavLanternBridge, { navRef, layerRef: nlLayerRef, activeIndex: nlActiveIndex, onSelectRef: nlSelectRef, holdRef: nlHoldRef }),
      ),
      h("div", { className: "sidebar-foot" },
        // Task 198 (user img 5052): the corner chip is the Save Configuration
        // shortcut — a NEW configuration opens the exact same create-password
        // dialog the Overview button opens, an ALREADY CONFIGURED session
        // saves in place to its uuid (requestSave already branches exactly
        // that way). Buttons, not divs: keyboard + screen-reader reachable.
        accountRef.current?.uuid
          ? h("button", {
              type: "button", className: "account-chip is-clickable", style: { borderStyle: "dashed", width: "100%" },
              onClick: requestSave, disabled: savingCfg,
              title: savingCfg ? "Saving…" : "Save Configuration to this UUID",
              "aria-label": "Save Configuration to this UUID",
            },
              h("span", { className: "account-avatar", style: { background: "var(--surface-3)", color: "var(--success)" } }, h(AccountIcon, { size: 16 })),
              h("div", { className: "account-meta" },
                h("span", { className: "account-name" }, armedVersion ? `Saving into "${armedVersion.label}"` : "Saved configuration"),
                h("span", { className: "account-sub", style: !savingCfg && chipNote ? { color: chipNote.kind === "err" ? "var(--danger, #ef4444)" : chipNote.kind === "warn" ? "var(--warn, #d97706)" : chipNote.kind === "ok" ? "var(--success)" : "var(--subtle)" } : undefined },
                  savingCfg ? "Saving…" : chipNote ? chipNote.text : armedVersion ? `Tap to save this version — main config untouched` : `${String(accountRef.current.uuid).slice(0, 8)}… · Stored on server · tap to save`),
              ),
            )
          : h("button", {
              type: "button", className: "account-chip is-clickable", style: { borderStyle: "dashed", width: "100%" },
              onClick: requestSave, disabled: savingCfg,
              title: "Save Configuration — opens the create-password dialog",
              "aria-label": "Save Configuration — opens the create-password dialog",
            },
              h("span", { className: "account-avatar", style: { background: "var(--surface-3)", color: "var(--subtle)" } }, h(Settings2, { size: 16 })),
              h("div", { className: "account-meta" },
                h("span", { className: "account-name" }, "Default configuration"),
                h("span", { className: "account-sub" }, "Not saved — tap to save it"),
              ),
            ),
      ),
    ),
    h("div", { className: `drawer-backdrop${navBar !== "hidden" ? " is-open" : ""}`, onClick: () => setNavBar("hidden"), "aria-hidden": "true" }),

    // ── main column ──
    h("div", { className: "main-col" },
      // Task 516 (owner: "Also remove this small gap above of stream badge, badge and regex
      // options"): on the Stream Badge pane the topbar's 16px bottom margin reads as a
      // floating dead strip above the FULL-BLEED embed box (every other pane has its own
      // padding there, so the margin is invisible elsewhere — the Status pane is untouched).
      // The flush class only zeroes the margin while THIS pane is active; every other tab
      // renders the topbar byte-identically.
      h("header", { className: "topbar" + (activeTab === "streambadges" ? " topbar-flush" : "") },
        h("div", { className: "topbar-left" },
          h("button", { className: "topbar-hamburger", onClick: () => setNavBar(navBarRef.current === "hidden" ? "mini" : (window.innerWidth <= 980 ? "hidden" : "mini")), "aria-label": "Open navigation", "aria-expanded": navBar !== "hidden" },
            h(Menu, { size: 18 }),
          ),
          h("div", { className: "topbar-title" },
            h("h1", null, tabs.find((t) => t.id === activeTab)?.label || "Overview"),
            h("p", null, subtitleFor(activeTab)),
          ),
        ),
        h("div", { className: "top-actions" },
          // r24 THEMES: quickTheme — when a look preset is active the toggle
          // switches between the last dark/light PRESETS (the reference's
          // behavior); on the stock design it keeps the plain dark/light flip.
          IconButton({
            label: effectiveLookTone(look, theme) === "dark" ? "Use light mode" : "Use dark mode",
            onClick: () => {
              // Task 473 INSTANT FLIP: write the theme to the document THIS
              // TICK, before React schedules anything. Measured on 1.9.263
              // (task473_measure): the engine-level flip is ~2ms, but the
              // attr write lives in the [theme] effect — AFTER the whole-tree
              // commit — so on a loaded phone the visible canvas waits on the
              // full render. The pre-write paints the flip on the same frame
              // as the tap; the [theme] effect then re-writes the exact same
              // values (idempotent: same dataset value, same meta colors as
              // the effect at the theme section below).
              const paintNow = (t) => {
                try {
                  document.documentElement.dataset.theme = t;
                  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#101114" : "#f4f6fa");
                  // The canvas may be look-governed (html[data-look] body reads
                  // --lk-bgc, not --bg) — pre-apply the SAME applier the
                  // [look, theme] effect runs, with the NEW tone. Idempotent:
                  // the post-commit effect re-publishes identical values.
                  applyLookToDom(look, t);
                } catch { /* nothing to skip — the setState path still applies */ }
              };
              // Task 477 REVERT of Task 475: the flip writes the REAL
              // look/theme states again (pre-475 law — the volatile override
              // yanked the canvas back to dark on any pane edit and painted
              // non-adopted geometry). A flip lights "Unsaved changes" until
              // Save — the behavior the owner chose back. Stock design first
              // (no preset AND no canvas override): the plain dark/light flip
              // — byte-identical to the pre-Task-463 behavior.
              if (!look.theme && look.bg === "theme") {
                const next = theme === "dark" ? "light" : "dark";
                paintNow(next);
                setTheme(next);
                return;
              }
              // Preset or canvas override active: the r24 quickTheme contract —
              // flip to the LAST look of the opposite tone (this session's
              // memory), or synthesize one. The decision rides the EFFECTIVE
              // canvas tone (bgTone wins over preset/base — the same math
              // applyLookToDom publishes), so a bg override can no longer pin
              // the page while the state flips uselessly underneath it.
              const nxt = quickThemeNext(look, theme, quickThemeMemRef.current);
              quickThemeMemRef.current = nxt.mem;
              paintNow(nxt.uiTheme);
              setLook(nxt.look, { ok: true, text: nxt.msg });
              setTheme(nxt.uiTheme);
            },
            // Task 411: one Edison-bulb glyph for both states (user request) —
            // the label below still announces the action; the fill adapts by theme.
            children: h(Bulb, { size: 18 }),
          }),
          IconButton({ label: sweepRunning ? "Live re-check running…" : "Refresh status (live re-check of every source)", onClick: forceRefreshStatus, spinning: statusRefreshing || sweepRunning, disabled: sweepRunning, children: h(Zap, { size: 17 }) }),
          // Task 194: same-to-same with the reference header — Log in (→]) opens
          // the Load Saved Configuration dialog; an open session switches it to Sign out.
          accountRef.current?.uuid
            ? IconButton({ label: "Sign out (the saved configuration stays on the server)", onClick: accountSignOut, children: h(LogOutIcon, { size: 17 }) })
            : IconButton({ label: "Log in with a saved configuration's UUID + password", onClick: () => openLogin(""), children: h(LogInIcon, { size: 17 }) }),
        ),
      ),
      h("div", { className: "content", key: `pane-${activeTab}-${animNonce}`, "data-look-anim": look.anim, style: activeTab === "streambadges" ? { flex: "0 0 auto", padding: 0 } : activeTab === "status" ? { flex: "0 0 auto", paddingBottom: 0 } : undefined },

        activeTab === "overview" ? h("div", null,
          h("div", { className: "kpi-grid" },
            h("div", { className: "kpi-card" }, h("span", { className: "kpi-label" }, "Sources"), h("span", { className: "kpi-value" }, String(selectedProviderCount)), h("span", { className: "kpi-hint" }, `${providers().length} available`)),
            h("div", { className: "kpi-card" }, h("span", { className: "kpi-label" }, "Resolutions"), h("span", { className: "kpi-value" }, String(selectedQualityCount)), h("span", { className: "kpi-hint" }, "4K → UNKNOWN")),
            h("div", { className: "kpi-card" },
              h("span", { className: "kpi-label" }, "Sync"),
              h("span", { className: "kpi-value", style: { fontSize: "1rem", display: "flex", alignItems: "center", gap: "7px" } },
                h("span", { style: { color: !accountRef.current?.uuid ? "var(--muted)" : (armedVersion ? activatedVersionDirty : configDirty) ? "#d97706" : "var(--success)", fontWeight: 700 } },
                  !accountRef.current?.uuid ? "•" : (armedVersion ? activatedVersionDirty : configDirty) ? "!" : "✓"),
                h("span", { style: { color: "var(--muted)", fontSize: "0.92rem" } },
                  !accountRef.current?.uuid ? "Draft — not saved" : (armedVersion ? activatedVersionDirty : configDirty) ? "Unsaved changes" : "All changes saved"),
              ),
              h("span", { className: "kpi-hint" }, !accountRef.current?.uuid ? "Save Configuration to store it"
                : armedVersion
                  ? (activatedVersionDirty ? `Press Save into "${armedVersion.label}" — the version's addon gets these settings` : `Saved into "${armedVersion.label}" — its addon serves these settings`)
                : configDirty ? "Press Save Configuration to sync" : "Stored on server"),
            ),
          ),
          h("div", { className: "overview-grid", style: { gridTemplateColumns: "1fr" } },
            h("div", { className: "stack" },
              // ── Task 194: Configuration Status (same-to-same with the reference) ──
              // The ONLY card shown on a fresh load — the install box is hidden
              // until a configuration is saved/loaded (the reference flow).
              h("section", { className: "section" },
                h("div", { className: "summary-title" }, h(KeyIcon, { size: 14 }), "Configuration Status"),
                h("p", { style: { margin: "0 0 10px", color: "var(--muted)", fontSize: "0.88rem" } },
                  "Check your configuration status and save it to the server"),
                h("div", { style: { display: "grid", gap: "6px", fontSize: "0.88rem" } },
                  h("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
                    h("span", { style: { color: canGenerate ? "var(--success)" : "#d97706", display: "flex" } }, canGenerate ? h(Check, { size: 16 }) : h(Zap, { size: 16 })),
                    h("span", { style: { color: "var(--text)", fontWeight: 600 } }, canGenerate ? "All required settings are configured" : "Pick at least one source and one quality"),
                  ),
                  h("div", { style: { color: "var(--muted)", paddingLeft: "24px" } },
                    `Ready: ${selectedProviderCount} sources · ${selectedQualityCount} qualities`),
                ),
                h("div", { style: { borderTop: "1px solid var(--line)", marginTop: "12px", paddingTop: "12px", display: "grid", gap: "10px" } },
                  h("p", { style: { margin: 0, textAlign: "center", color: "var(--muted)", fontSize: "0.86rem" } },
                    armedVersion
                      ? `Stores these settings into the activated "${armedVersion.label}" version — your main configuration is not changed.`
                      : accountRef.current?.uuid
                        ? "Updates your saved configuration on the server."
                        : "You'll create a password, then get a UUID and install URL."),
                  h("button", { className: "button primary", type: "button", style: { width: "100%", justifyContent: "center", padding: "12px 16px", fontSize: "0.98rem" }, disabled: !canGenerate || savingCfg || subGateChecking, onClick: requestSave },
                    savingCfg
                      ? "Saving…"
                      : subGateChecking
                        ? "Checking subtitle keys…"
                        : h("span", { style: { display: "inline-flex", alignItems: "center", gap: "8px" } }, h(SaveIcon, { size: 17 }), armedVersion ? `Save into "${armedVersion.label}"` : "Save Configuration")),
                  accountMsg ? h("p", { style: { margin: 0, fontSize: "0.86rem", color: accountMsg.kind === "err" ? "var(--danger)" : accountMsg.kind === "warn" ? "var(--warn, #d97706)" : "var(--success)" } }, accountMsg.text) : null,
                  // Task 285 r5: the login found an all-empty server row while
                  // this device held configured subtitle settings — offer the
                  // one-click restore+save instead of silent data loss.
                  subRescueCard(),
                ),
              ),
              // ── Task 194: Your Configuration (appears after save or load) ──
              // The native install box moved in here VERBATIM (user: keep our
              // Install PhoeniX + Copy Addon URL + Clear, same to same).
              accountRef.current?.uuid ? h("section", { className: "section" },
                h("div", { className: "summary-title" }, h(AccountIcon, { size: 14 }), "Your Configuration"),
                h("p", { style: { margin: "0 0 10px", color: "var(--muted)", fontSize: "0.88rem" } },
                  "Save these credentials to access your configuration later"),
                h("div", { style: { display: "grid", gap: "10px" } },
                  h("div", null,
                    h("div", { style: { fontSize: "0.82rem", fontWeight: 600, marginBottom: "4px" } }, "Your UUID"),
                    h("div", { style: { display: "flex", gap: "8px" } },
                      h("input", { readOnly: true, value: accountRef.current.uuid, onFocus: (e) => e.target.select(), spellCheck: false, "aria-label": "Your UUID", style: { ...inputModalStyle, flex: 1, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "0.85rem" } }),
                      h("button", { className: "button", type: "button", onClick: () => copyPlain(accountRef.current.uuid, "uuid"), "aria-label": "Copy UUID", style: { flex: "0 0 auto" } },
                        copiedField === "uuid" ? h(Check, { size: 15 }) : h(Clipboard, { size: 15 })),
                    ),
                  ),
                  h("div", null,
                    h("div", { style: { fontSize: "0.82rem", fontWeight: 600, marginBottom: "4px" } }, "Install URL"),
                    h("div", { style: { display: "flex", gap: "8px" } },
                      // Task 226: the SAME manifest URL Install PhoeniX opens —
                      // your account URL, reconfigurable with your uuid +
                      // password. Never the anonymous embedded segment.
                      h("input", { readOnly: true, value: overviewInstallUrl, onFocus: (e) => e.target.select(), spellCheck: false, "aria-label": "Install URL", style: { ...inputModalStyle, flex: 1, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "0.85rem" } }),
                      h("button", { className: "button", type: "button", onClick: () => copyPlain(overviewInstallUrl, "url"), "aria-label": "Copy install URL", style: { flex: "0 0 auto" } },
                        copiedField === "url" ? h(Check, { size: 15 }) : h(Clipboard, { size: 15 })),
                    ),
                    // R14-27: the honest note — anonymous install links carry NO
                    // credential values (they were stripped from the URL
                    // segment; the addon rides the instance env token for the
                    // febbox family until you sign in).
                    !accountRef.current?.uuid ? h("p", { style: { margin: "6px 0 0", color: "var(--subtle)", fontSize: "0.74rem", lineHeight: 1.5 } },
                      "Anonymous install links never carry credential values (API keys, febbox token) — those stay out of the URL on purpose. Sign in and press Save Configuration to bind them to your account.") : null,
                  ),
                  h("div", { style: { border: "1px solid rgba(96,145,250,0.45)", background: "rgba(96,145,250,0.08)", borderRadius: "10px", padding: "10px 12px", fontSize: "0.85rem", color: "var(--muted)" } },
                    h("strong", { style: { color: "var(--text)" } }, "Important: "), "Save your UUID and password. You'll need both to access your configuration later."),
                  h("div", { className: "action-row", style: { flexWrap: "wrap" } },
                    h("button", { className: "button", type: "button", disabled: loadingCfg, onClick: () => openLogin(accountRef.current.uuid) }, "Load Configuration"),
                  ),
                  h("p", { className: status === "Configuration ready." ? "status-line" : "status-line is-warning", style: { marginTop: 0 } }, status),
                  h("div", { className: "action-row" },
                    h("button", { className: "button primary", type: "button", disabled: !canGenerate, onClick: installAddon }, h(Play, { size: 17, fill: "currentColor" }), "Install PhoeniX"),
                    h("div", { style: { display: "flex", gap: "8px" } },
                      h("button", { className: "button", type: "button", disabled: !canGenerate, onClick: copyAddonUrl, style: { flex: 1 } }, h(Clipboard, { size: 16 }), copyState),
                      h("button", { className: "button ghost", type: "button", onClick: clearAll, title: "Clear all selections" }, "Clear"),
                    ),
                  ),
                ),
              ) : null,
              // ── r25: Recent changes (ported same-to-same from the reference
              // page's overview) — sits BELOW Save Configuration for fresh
              // (no-uuid) visitors, BELOW the Install PhoeniX + Copy Addon URL
              // box once a UUID session exists, and ALWAYS above Quick stats.
              // Rows are the exact changes of settings and options: a diff of
              // every loggable setting (700ms settled) + named action presses,
              // capped at 8 with the last 5 shown, relative times exactly like
              // the reference's ago() ("just now" → "5m ago" → "3h ago").
              h("section", { className: "section", "data-recent-changes": "1" },
                h("div", { className: "section-header" },
                  h("h3", { className: "section-title" }, h(HistoryIcon, { size: 14 }), "Recent changes"),
                  changeLog.length ? h("span", { className: "section-meta" }, `${changeLog.length} recent`) : null,
                ),
                changeLog.length ? h("div", { style: { marginTop: "8px" } },
                  changeLog.slice(0, CHANGE_LOG_SHOW).map((entry, i) => h("div", {
                    key: `${entry.t}-${i}`,
                    style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "14px", padding: "9px 0", borderBottom: "1px solid var(--line)" },
                  },
                    h("span", { style: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, entry.m),
                    h("span", { className: "mut", style: { flex: "none", fontSize: "0.8rem" } }, agoLabel(entry.t)),
                  )),
                ) : h("p", { style: { margin: 0, padding: "8px 0", color: "var(--muted)", fontSize: "0.86rem" } },
                  "Nothing yet. Change a source or a setting and it shows up here."),
              ),
              h("section", { className: "section" },
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(SlidersHorizontal, { size: 14 }), "Quick stats")),
                h("div", { style: { display: "grid", gap: "8px", fontSize: "0.88rem", color: "var(--muted)" } },
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Grouping"), h("strong", { style: { color: "var(--text)" } }, groupBy === "none" ? "Off" : groupBy)),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Timeout"), h("strong", { style: { color: "var(--text)" } }, `${maxTimeout}s`)),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Subtitles"), h("strong", { style: { color: "var(--text)" } }, subtitlesDisabled ? "Built-in (keyless)" : "Built-in + API keys")),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Non-seekable Files"), h("strong", { style: { color: "var(--text)" } }, disableDirect ? "Filtered" : "Allowed")),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "File size"), h("strong", { style: { color: "var(--text)" } }, fileSizeLabel)),
                ),
              ),
            ),
          ),
        ) : null,

        activeTab === "sources" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Sources"), h("p", null, "Select providers. The dot on each card is its live status.")),
            h("div", { className: "tab-actions" }, h("button", { className: "clear-button", onClick: clearAll }, "Clear all")),
          ),
          // Task 268 (user): the extra Subtitles on/off switch that sat here
          // in the Sources section is REMOVED COMPLETELY — the one master
          // switch now lives ONLY at the top of the Subtitles tab (bare,
          // no written title). div-not-label wrapping and the Task 150
          // switch-only tap rule still govern the surviving switch.
          h("section", { className: "section" },
            h("div", { className: "section-header" },
              h("h3", { className: "section-title" }, h(MonitorPlay, { size: 14 }), "Providers"),
              // Task 408: the meta now also answers the owner's 4K question at a
              // glance — how many of the registry's providers can deliver up to
              // 4K (same tags the "4K Cinema" preset matches; single source of
              // truth, auto-follows the registry).
              h("span", { className: "section-meta" }, `${selectedProviderCount} selected · ${providers().filter((p) => (p.tags || []).includes("4K")).length} can deliver 4K`),
            ),
            h("div", { className: "preset-bar" },
              presets().map((preset) => h("button", { key: preset.id, className: `preset-chip${isPresetActive(preset) ? " is-active" : ""}`, title: `${preset.ids.length} source${preset.ids.length === 1 ? "" : "s"}${typeof preset.match === "function" ? " — follows the registry tags, so new matching sources join automatically" : ""}`, onClick: () => applyPreset(preset.ids, preset.label) }, preset.label)),
            ),
            // Task 347 (img 5258): search + scoped select/deselect for the
            // provider grid. The actions touch ONLY the cards the filter
            // currently shows, each guarded so it flips just the cards that
            // still need flipping (idempotent per card).
            // Task 360 (img 5265): the search row sat 2px above the provider
            // grid — raised to 12px for a small breathing gap (user ask: "a
            // little bit of space… not too much").
            h("div", { style: { display: "flex", gap: "8px", margin: "10px 0 12px", flexWrap: "wrap", alignItems: "center" } },
              h("input", { type: "search", value: providerSearch, onChange: (e) => setProviderSearch(e.target.value), placeholder: "Search providers (name or tag)…", "aria-label": "Search providers", style: { flex: "1 1 170px", minWidth: "130px" } }),
              providerSearchQ ? h(React.Fragment, null,
                h("button", { className: "clear-button", type: "button", title: "Select every provider matching the search", onClick: () => filteredProviders.forEach((p) => { if (!selectedSources[p.key]) toggleSource(p.key); }) }, `Select ${filteredProviders.length} shown`),
                h("button", { className: "clear-button", type: "button", title: "Deselect every provider matching the search", onClick: () => filteredProviders.forEach((p) => { if (selectedSources[p.key]) toggleSource(p.key); }) }, "Deselect shown"),
                h("button", { className: "clear-button", type: "button", "aria-label": "Clear provider search", onClick: () => setProviderSearch("") }, "Clear"),
              ) : null,
            ),
            filteredProviders.length
              ? h("div", { className: "provider-grid" },
                  filteredProviders.map((provider) => h(ProviderCard, {
                    key: provider.key, provider,
                    selected: Boolean(selectedSources[provider.key]),
                    status: statusById[provider.id]?.status,
                    onToggle: () => toggleSource(provider.key),
                  })),
                )
              : h("p", { style: { margin: "10px 0", color: "var(--subtle)", fontSize: "0.84rem" } }, `No providers match "${providerSearch.trim()}" — clear the search to see all ${providers().length}.`),
            h("div", { style: { marginTop: "12px", color: "var(--subtle)", fontSize: "0.78rem" } }, "Tip: pick 4–7 sources for best speed vs coverage. Add more if you watch regional or anime."),
          ),
          // Task 609 (owner: "move the resolution selection and per source
          // resolution selection options and settings from sources section to
          // filter section"): the Resolutions grid + the per-source caps drawer
          // now LIVE at the top of the Filtering tab (above the file-size and
          // bitrate range options). The section that sat here is gone — the
          // states (selectedQualities / qualityLimits / qualityDrawerOpen) and
          // their buildConfig/restore wiring are untouched by the move.
          // Task 318: deployment-level source credentials — the febbox ui
          // cookie powers the Aether / 2Peckle / cinecat-FEB class. Same
          // febbox_ui_token config key the native Stremio screen and the
          // owner-sync fallback feed; saved/RESTORED with the config so it
          // syncs across devices and versions.
          h("section", { className: "section", style: { marginTop: "16px" } },
            h("div", { className: "section-header" },
              h("h3", { className: "section-title" }, h(KeyRound, { size: 14 }), "Source credentials"),
              h("span", { className: "section-meta" }, String(febboxToken || "").trim() ? "FebBox cookie set" : "optional"),
            ),
            h("div", { style: { display: "grid", gap: "6px", padding: "10px 12px", border: "1px solid var(--line)", borderRadius: "10px", background: "var(--surface)" } },
              h("span", { style: { fontSize: "0.9rem", color: "var(--text)", fontWeight: 600 } }, "FebBox ui cookie"),
              h("input", {
                type: "text",
                value: febboxToken || "",
                placeholder: "Paste your FebBox ui cookie (the eyJ… JWT)",
                "aria-label": "FebBox ui cookie",
                onChange: (e) => setFebboxToken(e.target.value),
              }),
              h("span", { style: { color: "var(--subtle)", fontSize: "0.74rem" } }, "Powers Aether, 2Peckle and Cinecat's febbox leg (the febbox/MovieBox app class, 4K incl.). Log in at febbox.com, copy the ui cookie value from your browser, paste it here, Save. Saved once, synced to every install and version."),
            ),
          ),
        ) : null,

        activeTab === "filtering" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Filtering"), h("p", null, "Drop streams you never want to see — resolutions, source types, codecs, HDR formats, bitrate and file size.")),
          ),
          // Task 609 (owner: "move the resolution selection and per source
          // resolution selection options and settings from sources section to
          // filter section, move and place the option on top above of file size
          // settings and option"): the Resolutions grid + the per-source caps
          // drawer MOVED here from the Sources tab — the render is byte-equal,
          // the states (selectedQualities / qualityLimits / qualityDrawerOpen)
          // and their buildConfig/restore wiring untouched by the move.
          h("section", { className: "section" },
            h("div", { className: "section-header" },
              h("h3", { className: "section-title" }, h(Gauge, { size: 14 }), "Resolutions"),
              h("button", { className: "clear-button", type: "button", onClick: () => { const noQ = {}; for (const q of qualities) noQ[q.key] = false; setSelectedQualities(noQ); } }, "Clear"),
            ),
            h("div", { className: "provider-grid", style: { gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))" } },
              qualities.map((quality) => h(QualityOption, { key: quality.key, quality, selected: Boolean(selectedQualities[quality.key]), onToggle: () => setSelectedQualities((v) => ({ ...v, [quality.key]: !v[quality.key] })) })),
            ),
            selectedProvidersList.length ? h(React.Fragment, null,
              h("button", { className: "quality-drawer-toggle", onClick: () => setQualityDrawerOpen((v) => !v) },
                qualityDrawerOpen ? "Hide per-source caps" : "Per-source caps",
                h(ChevronDown, { size: 14, style: { transform: qualityDrawerOpen ? "rotate(180deg)" : "none", transition: "transform 160ms var(--ease)" } }),
                qualityDrawerOpen && Object.keys(qualityLimits).length ? h("span", { className: "count" }, "\u00b7 " + String(Object.keys(qualityLimits).length) + " set") : null,
              ),
              h(QualityDrawer, { open: qualityDrawerOpen, providers: selectedProvidersList, qualityLimits, onChange: handleQualityLimitChange }),
            ) : h("p", { style: { marginTop: "12px", color: "var(--subtle)", fontSize: "0.84rem" } }, "Select at least one source to set per-source caps."),
          ),
          // Task 609: the pengu.uk quality-metadata FILTER groups — Source
          // types / Codecs / HDR formats — sit ABOVE the file size and bitrate
          // range options (owner placement: "Put these options above of the
          // file size and bitrate selection options"). The semantics are the
          // resolution whitelist law, NOT ranking preferences: an unselected
          // class means that stream is never returned (owner: "if user doesn't
          // select the blueray and webdl then don't show the streams which is
          // blueray and webdl ... if user selects all options then returns
          // all"), and each ladder's Unknown option governs the cards whose
          // metadata carries no tag of that ladder (owner: "if user selects
          // unknown then return all streams which doesn't provide those
          // metadata").
          h("div", { className: "overview-grid", style: { marginTop: "16px" } },
            h("div", { className: "stack" },
              h("section", { className: "section" },
                h("div", { className: "section-header" },
                  h("h3", { className: "section-title" }, h(FilterIcon, { size: 14 }), "Source types"),
                  h("button", { className: "clear-button", type: "button", onClick: () => { const noT = {}; for (const o of sourceTypeOptions) noT[o.key] = false; setSelectedSourceTypes(noT); } }, "Clear"),
                ),
                h("div", { className: "provider-grid", style: { gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))" } },
                  sourceTypeOptions.map((opt) => h(QualityOption, { key: opt.key, quality: opt, selected: Boolean(selectedSourceTypes[opt.key]), onToggle: () => setSelectedSourceTypes((v) => ({ ...v, [opt.key]: !v[opt.key] })) })),
                ),
                h("p", { style: { margin: "10px 0 0", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Unselected types are hidden from every source. Unknown covers streams whose metadata names no source type."),
              ),
              h("section", { className: "section", style: { marginTop: "16px" } },
                h("div", { className: "section-header" },
                  h("h3", { className: "section-title" }, h(CpuIcon, { size: 14 }), "Codecs"),
                  h("button", { className: "clear-button", type: "button", onClick: () => { const noC = {}; for (const o of codecOptions) noC[o.key] = false; setSelectedCodecs(noC); } }, "Clear"),
                ),
                h("div", { className: "provider-grid", style: { gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))" } },
                  codecOptions.map((opt) => h(QualityOption, { key: opt.key, quality: opt, selected: Boolean(selectedCodecs[opt.key]), onToggle: () => setSelectedCodecs((v) => ({ ...v, [opt.key]: !v[opt.key] })) })),
                ),
                h("p", { style: { margin: "10px 0 0", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Unselected codecs are hidden from every source. Unknown covers streams whose metadata names no video codec."),
              ),
              h("section", { className: "section", style: { marginTop: "16px" } },
                h("div", { className: "section-header" },
                  h("h3", { className: "section-title" }, h(SunIcon, { size: 14 }), "HDR formats"),
                  h("button", { className: "clear-button", type: "button", onClick: () => { const noH = {}; for (const o of hdrOptions) noH[o.key] = false; setSelectedHdr(noH); } }, "Clear"),
                ),
                h("div", { className: "provider-grid", style: { gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))" } },
                  hdrOptions.map((opt) => h(QualityOption, { key: opt.key, quality: opt, selected: Boolean(selectedHdr[opt.key]), onToggle: () => setSelectedHdr((v) => ({ ...v, [opt.key]: !v[opt.key] })) })),
                ),
                h("p", { style: { margin: "10px 0 0", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Unselected formats are hidden from every source — untick HDR and no HDR-tagged stream comes back. Unknown covers streams whose metadata carries no HDR tag; a multi-format card (DV + HDR10+) passes when any of its formats is selected."),
              ),
              h("section", { className: "section", style: { marginTop: "16px" } },
                // Task 610 (owner: "remove this text keep streams in between from
                // the bitrate option"): the label text is gone — the (?) tooltip
                // rides the section title instead, the fields speak for themselves.
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(ActivityPulse, { size: 14 }), "Bitrate", h("span", { className: "help-icon", "data-tooltip": "Hides streams whose measured bitrate (the HLS master BANDWIDTH, or size ÷ runtime when only bytes are known) falls outside this range." }, "?"))),
                h("div", { className: "option-block" },
                  h("div", { className: "size-fields" },
                    h("div", { className: "size-field" },
                      h("label", { htmlFor: "min-bitrate-mbps" }, "Min (Mbps)"),
                      h("input", { id: "min-bitrate-mbps", type: "number", min: "0", step: "any", inputMode: "decimal", placeholder: "No minimum", value: minBitrateMbps, onChange: (e) => setMinBitrateMbps(e.target.value) }),
                    ),
                    h("div", { className: "size-field" },
                      h("label", { htmlFor: "max-bitrate-mbps" }, "Max (Mbps)"),
                      h("input", { id: "max-bitrate-mbps", type: "number", min: "0", step: "any", inputMode: "decimal", placeholder: "No maximum", value: maxBitrateMbps, onChange: (e) => setMaxBitrateMbps(e.target.value) }),
                    ),
                  ),
                ),
                // Task 610 (owner: "add this option keep streams with unknown
                // bitrates together with bitrate option" — pengu parity): the
                // explicit Unknown tier. ON keeps cards with no measurable
                // bitrate (no HLS BANDWIDTH and no size/runtime estimate);
                // OFF hides them even when the range fields are empty.
                // div-not-label option-row (Task 150): the switch responds ONLY
                // to taps on the switch itself.
                h("div", { className: "option-row" },
                  h("span", { className: "option-label" }, "Keep streams with unknown bitrate", h("span", { className: "help-icon", "data-tooltip": "Streams without a measurable bitrate (no HLS BANDWIDTH and no size/runtime estimate) are shown when this is on and hidden when it is off." }, "?")),
                  h("button", { type: "button", role: "switch", "aria-checked": keepUnknownBitrate, className: `switch${keepUnknownBitrate ? " is-on" : ""}`, onClick: () => setKeepUnknownBitrate((v) => !v) }),
                ),
              ),
              h("section", { className: "section", style: { marginTop: "16px" } },
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(FilterIcon, { size: 14 }), "File size")),
                h("div", { className: "option-block" },
                  h("span", { className: "option-label" }, "Keep streams between", h("span", { className: "help-icon", "data-tooltip": "Hides streams whose reported file size falls outside this range. Streams without a known size are always shown." }, "?")),
                  h("div", { className: "size-fields" },
                    h("div", { className: "size-field" },
                      h("label", { htmlFor: "min-size-gb" }, "Min (GB)"),
                      h("input", { id: "min-size-gb", type: "number", min: "0", step: "any", inputMode: "decimal", placeholder: "No minimum", value: minSizeGb, onChange: (e) => setMinSizeGb(e.target.value) }),
                    ),
                    h("div", { className: "size-field" },
                      h("label", { htmlFor: "max-size-gb" }, "Max (GB)"),
                      h("input", { id: "max-size-gb", type: "number", min: "0", step: "any", inputMode: "decimal", placeholder: "No maximum", value: maxSizeGb, onChange: (e) => setMaxSizeGb(e.target.value) }),
                    ),
                  ),
                ),
              ),
              h("section", { className: "section", style: { marginTop: "16px" } },
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(Zap, { size: 14 }), "Seekability")),
                // div, not <label>: a wrapping label would forward clicks on the
                // option name / (?) icon to the switch (implicit label-control
                // association) — the toggle must respond ONLY to taps on the
                // switch itself (Task 150 user fix).
                h("div", { className: "option-row" },
                  h("span", { className: "option-label" }, "Filter non-seekable files", h("span", { className: "help-icon", "data-tooltip": "Hides streams that open a web page instead of playing inline — a player cannot seek inside those." }, "?")),
                  h("button", { type: "button", role: "switch", "aria-checked": disableDirect, className: `switch${disableDirect ? " is-on" : ""}`, onClick: () => setDisableDirect((v) => !v) }),
                ),
                h("p", { style: { margin: "0", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Hides external player-page streams — you won't be able to scrub or seek inside them."),
              ),
            ),
            h("div", { className: "stack" },
              h("section", { className: "section" },
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(Gauge, { size: 14 }), "Active filters")),
                h("div", { style: { display: "grid", gap: "8px", fontSize: "0.86rem" } },
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", { style: { color: "var(--muted)" } }, "Resolutions"), h("strong", { style: { color: "var(--text)" } }, `${selectedQualityCount} / ${qualities.length}`)),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", { style: { color: "var(--muted)" } }, "Source types"), h("strong", { style: { color: "var(--text)" } }, filterGroupLabel(sourceTypeOptions, selectedSourceTypes))),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", { style: { color: "var(--muted)" } }, "Codecs"), h("strong", { style: { color: "var(--text)" } }, filterGroupLabel(codecOptions, selectedCodecs))),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", { style: { color: "var(--muted)" } }, "HDR formats"), h("strong", { style: { color: "var(--text)" } }, filterGroupLabel(hdrOptions, selectedHdr))),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", { style: { color: "var(--muted)" } }, "Bitrate"), h("strong", { style: { color: "var(--text)" } }, bitrateLabel)),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", { style: { color: "var(--muted)" } }, "File size"), h("strong", { style: { color: "var(--text)" } }, fileSizeLabel)),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", { style: { color: "var(--muted)" } }, "Non-seekable files"), h("strong", { style: { color: "var(--text)" } }, disableDirect ? "Hidden" : "Allowed")),
                ),
              ),
            ),
          ),
        ) : null,

        // ── Task 103: Formatter — its own section right after Filtering (the
        // reference page's menu order); the Editor / Saved / Preview sub-tabs
        // migrated out of Playback unchanged in capability. ──
        activeTab === "formatter" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Formatter"), h("p", null, "Pick a preset, tune its templates, save your own, and preview the result.")),
          ),
          // Task 106: full-width like the other sections — the single-stack
        // grid kept the formatter squeezed into the 1.2fr column with an
        // empty 0.8fr column beside it (Editor + Preview looked narrow).
        h("div", { className: "overview-grid", style: { gridTemplateColumns: "1fr" } },
            h("div", { className: "stack" },
              h("section", { className: "section" },
                h("div", { className: "section-header" },
                  h("h3", { className: "section-title" }, h(WandIcon, { size: 14 }), "Formatter selection"),
                  // Task 306 (user img 5226): .formatter-tabs grows the tool
                  // box — bigger touch targets, the box stretches beside the
                  // section title (full-width row on phones), and the Preview
                  // tab owns the widest share via data-tab. Order stays:
                  // Editor first, Saved in the middle, Preview last.
                  h("div", { className: "segmented formatter-tabs", role: "tablist", "aria-label": "Formatter sections" },
                    [
                      ["editor", "Editor"],
                      // Task 110: the count suffix ("Saved (2)") is noise — the
                      // numbered rows in the tab itself already show how many
                      // formats exist. Plain "Saved" at all times.
                      ["saved", "Saved"],
                      ["preview", "Preview"],
                    ].map(([tabId, label]) => h("button", { type: "button", key: tabId, role: "tab", "data-tab": tabId, "aria-selected": formatterUiTab === tabId, className: `segmented-btn${formatterUiTab === tabId ? " is-active" : ""}`, onClick: () => setFormatterUiTab(tabId) }, label)),
                  ),
                ),
                // ── Editor tab — Task 140 layout (user-ordered): the
                // Import / Export / Save / Reset row sits at the TOP of the
                // tab (one horizontal line), the formatter templates row
                // (Default, Prisms, …) sits directly below it, and BOTH sit
                // above the Name box. Import opens the DEVICE file picker
                // (Task 136) filtered to .json — the picked file is read and
                // applied right away; the old paste-a-shared-formatter
                // textarea is gone. ──
                formatterUiTab === "editor" ? h("div", null,
                  // Task 149: the four actions became real toolbar buttons —
                  // neutral hover (the old red hover read as destructive),
                  // icons on every action, Save promoted to the accent
                  // primary, and an inline "Modified" pill when the editor
                  // diverges from the applied template.
                  // Task 150: user report — the actions could wrap onto two
                  // lines (flexWrap + the pill crowding the row). The four
                  // buttons now live in a dedicated .editor-toolbar-actions
                  // line that NEVER wraps (nowrap + tightened padding), and
                  // the Modified pill owns its own line below it.
                  h("div", { className: "editor-toolbar" },
                    h("div", { className: "editor-toolbar-actions" },
                    h("button", { className: "tool-button", type: "button", onClick: () => formatterImportRef.current?.click(), title: "Open your device's file picker and import a formatter .json file — it is applied to the editor right away; press Save to keep it in Saved formats" }, h(Upload, { size: 13 }), "Import"),
                    h("input", { ref: formatterImportRef, type: "file", multiple: true, accept: "application/json,.json", style: { display: "none" }, "aria-hidden": "true", tabIndex: -1, onChange: importFormatterFiles }),
                    h("button", { className: "tool-button", type: "button", onClick: exportFormatterFile, title: "Download the current templates as formatter.json" }, h(Download, { size: 13 }), "Export"),
                    // Task 169: when the editor pair belongs to a saved format
                    // and diverges from it, Save writes the modification into
                    // THAT saved format (one tap, no dialog) — the saved
                    // format itself is kept, only its templates are replaced.
                    // Editor templates (preset chips / Default / free-typing)
                    // keep the naming-dialog flow via openSaveDialog.
                    h("button", { className: "tool-button is-primary", type: "button", onClick: savedEditDirty ? updateSavedTemplateInPlace : openSaveDialog, title: savedEditDirty ? `Update "${editingSaved?.label}" with your modified templates — the saved format itself is kept, only its templates are replaced` : "Save these templates to your Saved formats — you'll pick a name" }, h(Bookmark, { size: 13 }), savedEditDirty ? "Save modified" : "Save"),
                    h("button", { className: "tool-button", type: "button", onClick: handleUseDefaultFormatter, title: "Reset to the built-in PhoeniX format — replaces the templates in the editor" }, h(RotateCcw, { size: 13 }), "Reset"),
                    ),
                    // Task 169: the pill is a real button now (it used to be
                    // a passive span) and shows ONLY for an edited saved
                    // format — tapping it saves the modification into that
                    // actual saved format. Reverting the pair to the saved
                    // templates removes it, exactly like the config version's
                    // "Save this change".
                    savedEditDirty ? h("div", { className: "editor-toolbar-status" }, h("button", { type: "button", className: "dirty-pill", onClick: updateSavedTemplateInPlace, title: `The templates in the editor differ from "${editingSaved?.label}" — tap to save your changes into that saved format, or re-apply it from the Saved tab to discard them` }, "Modified — Save to keep")) : null,
                  ),
                  formatterImportMsg ? h("p", { style: { margin: "8px 0 0", color: formatterImportOk ? "var(--accent)" : "var(--danger)", fontSize: "0.78rem" } }, formatterImportMsg) : null,
                  h("div", { className: "preset-bar", role: "group", "aria-label": "Formatter template", style: { marginTop: "10px" } },
                    h("button", { type: "button", className: `preset-chip${formatterPreset === "default" ? " is-active" : ""}`, title: "The built-in PhoeniX format — the same card look as before the formatter UI", onClick: handleUseDefaultFormatter }, "Default"),
                    Object.entries(FORMATTER_PRESETS).map(([presetKey, preset]) => h("button", { key: presetKey, type: "button", className: `preset-chip${formatterPreset === presetKey ? " is-active" : ""}`, title: FORMATTER_PRESET_DETAILS[presetKey] || "", onClick: () => applyFormatterPreset(presetKey) }, preset.label)),
                  ),
                  h("div", { style: { margin: "12px 0 4px" } },
                    h("label", { style: { display: "block", fontSize: "0.8rem", color: "var(--muted)" } }, "Name Template"),
                    // Task 610 (owner: "fix it to stay selected and editable without
                    // removing the selected formats until i change to other formats
                    // or other templates or if i import other formats"): typing NO
                    // LONGER un-marks the applied saved format — the check mark
                    // stays while the user edits (the committed pair the addon
                    // actually runs only changes on an apply/Save press, Task 170).
                    // Presets/Default/import/other saved rows keep their own
                    // un-mark/switch law unchanged.
                    h("textarea", { value: formatterName, onChange: (e) => { setFormatterName(e.target.value); setFormatterPreset(null); setFormatterPreview(null); }, rows: 8, spellCheck: false, placeholder: "Enter a template for the stream name", style: textareaStyle }),
                  ),
                  h("div", { style: { margin: "12px 0 4px" } },
                    h("label", { style: { display: "block", fontSize: "0.8rem", color: "var(--muted)" } }, "Description Template"),
                    h("textarea", { value: formatterDescription, onChange: (e) => { setFormatterDescription(e.target.value); setFormatterPreset(null); setFormatterPreview(null); }, rows: 10, spellCheck: false, placeholder: "Enter a template for the stream description", style: textareaStyle }),
                  ),
                  // Task 230 (user order): the long syntax paragraph is
                  // collapsed out of the editor — a one-line "Template syntax
                  // help" summary, expandable on demand, so the editor stays
                  // clean (user img 5095).
                  h("details", { style: { margin: "10px 0 0", color: "var(--subtle)", fontSize: "0.78rem" } },
                    h("summary", { style: { cursor: "pointer", color: "var(--muted)", fontSize: "0.78rem", userSelect: "none" } }, "Template syntax help"),
                    h("span", { style: { display: "block", marginTop: "6px", lineHeight: 1.5 } },
                      "Type {debug.jsonf} to see the variables filled on this card. Template syntax: {stream.resolution}, {addon.name} (the source that returned the stream: 4KHDHub, UHDMovies, HDHub4u, CineWave…) / {config.addonName} (this addon's instance name), {stream.indexer} (server: FSL, Pixeldrain, R2, MegaPlay…), {stream.title} / {stream.year} (parsed title and year), {stream.season} / {stream.episode} (series S/E), {stream.mediaInfoQuality} (probed quality), {stream.size::bytes}, conditionals like {field::exists[\"A\"||\"B\"]}, chains with ::and::/::or::/::xor::, track lists {stream.audioTracks::where('forced')::pluck('lang')}, user lists ::in({user.languages}), optional groups {? … ?}, and {tools.newLine}. The Default preset renders the built-in PhoeniX format.")),
                  formatterPreviewLoading ? h("p", { style: { margin: "10px 0 0", color: "var(--subtle)", fontSize: "0.76rem" }, role: "status", "aria-live": "polite" }, "Rendering preview…") : null,
                  formatterPreview != null && typeof formatterPreview === "object" && formatterPreview.ok && Array.isArray(formatterPreview.samples)
                    ? h("div", { className: "formatter-preview" },
                        formatterPreset === "default"
                          ? h("p", { style: { margin: "0 0 8px", color: "var(--muted)", fontSize: "0.78rem" } }, "Default PhoeniX format — rendered by the built-in card formatter.")
                          : null,
                        formatterPreview.samples.map((sample) =>
                          h("div", { key: sample.label, className: "stream-card" },
                            h("div", { className: "stream-card-head" },
                              h("span", { className: "stream-card-badge" }, sample.label),
                              sample.error ? h("span", { className: "stream-card-error" }, sample.error) : null,
                            ),
                            sample.name ? h("div", { className: "stream-card-name" }, sample.name) : null,
                            sample.description ? h("div", { className: "stream-card-desc" }, sample.description) : null,
                          ),
                        ),
                      )
                    : typeof formatterPreview === "string"
                      ? h("p", { style: { margin: "10px 0 0", color: "var(--danger)", fontSize: "0.78rem" } }, formatterPreview)
                      : null,
                ) : null,
                // ── Saved tab — unlimited personal formats. Task 107: the
                // list is SELECTABLE — the applied format carries an active
                // highlight, and selecting one applies it to the editor AND
                // the addon config (formatter_name/description ride the
                // autosave + install URL). ──
                formatterUiTab === "saved" ? h("div", null,
                  h("div", { style: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px", flexWrap: "wrap", marginTop: "12px" } },
                    h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5, flex: "1 1 240px", minWidth: 0 } }, /* Task 537: honest copy — the silent 100-slot count cap is real */ "Save as many formats as you like — the library keeps your most recent 100. Select one to apply it to your addon; each row can be renamed, exported to a file, or deleted."),
                    h("button", { type: "button", className: "clear-button", onClick: () => importFileRef.current?.click() }, "Import"),
                    h("input", { ref: importFileRef, type: "file", accept: "application/json,.json", style: { display: "none" }, "aria-hidden": "true", onChange: importTemplatesFile }),
                  ),
                  savedTemplates.length
                    ? h("div", { role: "listbox", "aria-label": "Saved formats", "aria-activedescendant": activeTemplateId || undefined, style: { display: "grid", gap: "6px", marginTop: "10px" } },
                        savedTemplates.map((t, i) => {
                          const isActive = activeTemplateId === t.id;
                          const rowBtn = { padding: "4px 10px", fontSize: "0.82rem" };
                          /* Task 537: the listbox's aria-activedescendant needs the option id */ return h("div", { key: t.id, id: t.id, role: "option", "aria-selected": isActive, "aria-label": `${t.label}${isActive ? " (applied)" : ""}`, style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "8px 12px", border: isActive ? "1px solid var(--accent)" : "1px solid var(--line)", borderRadius: "8px", background: isActive ? "var(--surface-3)" : "var(--surface-2)" } },
                            h("button", { type: "button", title: isActive ? "Applied — this format is active" : "Apply this format", onClick: () => loadTemplate(t.id), style: { flex: "1 1 auto", minWidth: 0, textAlign: "left", background: "none", border: "none", padding: 0, color: "var(--text)", fontSize: "0.9rem", cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: isActive ? 700 : 500 } }, `${i + 1}. ${isActive ? "✓ " : ""}${t.label}`),
                            h("span", { style: { display: "flex", gap: "4px", flexShrink: 0 } },
                              h("button", { type: "button", className: "clear-button", style: { ...rowBtn, opacity: i === 0 ? 0.4 : 1 }, disabled: i === 0, "aria-label": `Move ${t.label} up`, title: "Move up", onClick: () => moveTemplate(t.id, -1) }, "↑"),
                              h("button", { type: "button", className: "clear-button", style: { ...rowBtn, opacity: i === savedTemplates.length - 1 ? 0.4 : 1 }, disabled: i === savedTemplates.length - 1, "aria-label": `Move ${t.label} down`, title: "Move down", onClick: () => moveTemplate(t.id, 1) }, "↓"),
                              h("button", { type: "button", className: "clear-button", style: rowBtn, "aria-label": `Rename ${t.label}`, title: "Rename", onClick: () => openRenameDialog(t.id) }, "✎"),
                              h("button", { type: "button", className: "clear-button", style: rowBtn, "aria-label": `Export ${t.label}`, title: "Export this format as a JSON file", onClick: () => exportTemplateFile(t.id) }, h(Download, { size: 14 })),
                              h("button", { type: "button", className: "clear-button", style: rowBtn, "aria-label": `Delete ${t.label}`, title: "Delete", onClick: () => deleteTemplate(t.id) }, "✕"),
                            ),
                          );
                        }),
                      )
                    : h("p", { style: { margin: "8px 0 0", color: "var(--subtle)", fontSize: "0.76rem" } }, "No saved formats yet — set templates in the Editor tab and press Save, or Import a file."),
                  templateLibraryMsg ? h("p", { style: { margin: "6px 0 0", color: "var(--muted)", fontSize: "0.78rem" } }, templateLibraryMsg) : null,
                ) : null,
                // ── Preview tab — scenario configuration, same-to-same with
                // the reference page (no usenet scenario). Task 106: the
                // scenario selector sits on top and the format preview renders
                // BELOW it (only the selected scenario's card), so switching
                // options and reading the result is one glance away. ──
                formatterUiTab === "preview" ? h("div", null,
                  h("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", justifyContent: "space-between", marginTop: "12px", padding: "10px", border: "1px solid var(--line)", borderRadius: "8px", background: "var(--surface-2)" } },
                    h("div", { style: { display: "flex", alignItems: "center", gap: "8px", minWidth: 0 } },
                      h("span", { style: { fontSize: "0.72rem", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--subtle)" } }, "Scenario"),
                      // Task 376 (iOS two-tap): this select is UNCONTROLLED — React 18's
                      // controlled-select restore (updateOptions) rewrites option.selected
                      // on the live node right after the iOS picker commits, which makes
                      // Safari eat the NEXT tap (first tap only unwinds the committed
                      // focus state — the img_5294 "two presses to select a scenario").
                      // The DOM owns its value while the user drives it; sync happens
                      // ONLY on mismatch (Reset / external scenario swap).
                      // Task 377 (img_5295): Task 376 killed the value writes but the
                      // INLINE arrow ref was still detached+reattached by React on EVERY
                      // commit of this component, and the pick's own card render landed
                      // one debounced commit AFTER the pick — both ride the window where
                      // the next tap presents the iOS picker. The ref is now a stable
                      // useRef object (React never calls it after mount), the options
                      // vdom is a module constant (child diff bails), and the switch
                      // renders synchronously inside the pick's own commit — see
                      // applyScenario / renderScenarioCardSync.
                      // Task 378 (img_5296): iOS ALSO keeps the picked select as first
                      // responder — the stuck system focus ring (the "blue box") plus
                      // the eaten next tap. blurAfterCoarsePick resigns first
                      // responder once the picker dismissal settles (touch only).
                      // Task 379: data-phoenix-picker opts this select into the
                      // coarse-pointer OVERLAY picker — the native picker is no longer
                      // presented on touch at all (rounds 376/377/378 proved WebKit's
                      // picker-dismissal state eats the next tap no matter how clean
                      // the commit is). Fine pointers keep the untouched native select.
                      h("select", { defaultValue: previewInput.scenario, ref: previewScenarioSelectRef, "aria-label": "Preview scenario", "data-phoenix-picker": "1", onChange: (e) => { blurAfterCoarsePick(e.target); applyScenario(e.target.value); }, style: { padding: "7px 10px", border: "1px solid var(--line)", borderRadius: "6px", background: "var(--surface-3)", color: "var(--text)", fontSize: "0.86rem", width: "210px" } },
                        getPreviewScenarioOptions(),
                      ),
                    ),
                    h("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
                      h("button", { type: "button", className: `clear-button${onlyUsed ? " is-active" : ""}`, "aria-pressed": onlyUsed, onClick: () => setOnlyUsed((v) => !v), title: "Show only the fields this formatter reads" }, `Used only · ${usedFields.size}`),
                      h("button", { type: "button", className: "clear-button", onClick: resetPreview, disabled: previewIsDefault, title: "Reset all preview inputs", style: { opacity: previewIsDefault ? 0.45 : 1 } }, "Reset"),
                    ),
                  ),
                  scenarioPreview != null && typeof scenarioPreview === "object" && scenarioPreview.ok && Array.isArray(scenarioPreview.samples) && scenarioPreview.samples.length
                    ? h("div", { className: "formatter-preview" },
                        scenarioPreview.samples.map((sample) =>
                          h("div", { key: sample.label, className: "stream-card" },
                            h("div", { className: "stream-card-head" },
                              h("span", { className: "stream-card-badge" }, sample.label),
                              sample.error ? h("span", { className: "stream-card-error" }, sample.error) : null,
                            ),
                            sample.name ? h("div", { className: "stream-card-name" }, sample.name) : null,
                            sample.description ? h("div", { className: "stream-card-desc" }, sample.description) : null,
                          ),
                        ),
                      )
                    : typeof scenarioPreview === "string"
                      ? h("p", { style: { margin: "10px 0 0", color: "var(--danger)", fontSize: "0.78rem" } }, scenarioPreview)
                      : h("p", { style: { margin: "10px 0 0", color: "var(--subtle)", fontSize: "0.78rem" } }, "Rendering the selected scenario through the live engine with the selected format…"),
                  h("div", { className: "segmented", style: { marginTop: "10px" }, role: "tablist", "aria-label": "Scenario fields" },
                    visiblePreviewTabs
                      .map(([tabId, label]) => h("button", { type: "button", key: tabId, role: "tab", "aria-selected": previewFieldTab === tabId, className: `segmented-btn${previewFieldTab === tabId ? " is-active" : ""}`, onClick: () => setPreviewFieldTab(tabId) }, label)),
                  ),
                  h("div", { className: "scenario-grid", style: { marginTop: "10px" } },
                    previewFieldTab === "source" ? [
                      scenarioInput("", "filename", "Filename", "Feeds {stream.filename} — parsed for resolution and file facts", { always: true }),
                      scenarioInput("", "folderName", "Folder name", "Feeds {stream.folderName}", { always: true }),
                      h("p", { key: "srcnote", style: { gridColumn: "1 / -1", margin: "0", color: "var(--subtle)", fontSize: "0.76rem", overflowWrap: "anywhere" } }, "Both names are treated exactly as a real stream's file and folder names. Everything they and the parser produce is on the Parsed File tab."),
                    ]
                    : previewFieldTab === "stream" ? [
                      scenarioSelect("", "type", "Stream type", PREVIEW_STREAM_TYPES.map((t) => [t, t.charAt(0).toUpperCase() + t.slice(1)])),
                      scenarioSelect("", "serviceId", "Service", [["none", "None"], ...PREVIEW_SERVICES.map(([id, name]) => [id, name])], "Preview input only — the addon itself serves streams without a debrid service"),
                      scenarioInput("", "addonName", "Addon name", "{config.addonName} — this addon's instance name (ADDON_NAME)"),
                      scenarioInput("", "sourceLabel", "Source name", "{addon.name} — the provider that returned the stream (4KHDHub, UHDMovies, HDHub4u, CineWave, …)"),
                      scenarioInput("", "indexer", "Indexer", "{stream.indexer}"),
                      scenarioNumber("", "seeders", "Seeders", "{stream.seeders}"),
                      scenarioInput("", "age", "Age", "e.g. 30m, 12h, 10d, 2y — {stream.age} / {stream.ageHours}"),
                      scenarioNumber("", "duration", "Duration (seconds)", "{stream.duration::time}", { step: 60 }),
                      scenarioNumber("", "size", "Size (bytes)", "{stream.size::bytes} / ::sbytes", { step: 1000000000 }),
                      scenarioNumber("", "folderSize", "Folder size (bytes)", "{stream.folderSize::bytes}", { step: 1000000000 }),
                      scenarioInput("", "message", "Message", "{stream.message}"),
                      scenarioSwitch("", "cached", "Cached", "{service.cached}", previewInput.serviceId === "none"),
                      scenarioSwitch("", "library", "Library", "{stream.library}"),
                      scenarioSwitch("", "private", "Private", "{stream.private}"),
                      scenarioSwitch("", "freeleech", "Freeleech", "{stream.freeleech}"),
                      scenarioSwitch("", "proxied", "Proxied", "{stream.proxied}"),
                      scenarioSwitch("", "preloading", "Preloading", "{stream.preloading}"),
                      fieldVisible(["stream.infoHash"]) ? scenarioInput("", "infoHash", "Info hash", "Only sent for p2p streams — {stream.infoHash}") : null,
                      fieldVisible(["stream.bitrate", "stream.bitrateMbps"]) ? scenarioNumber("", "bitrate", "Bitrate (bps)", "Blank derives it from size and duration — {stream.bitrate::sbitrate} / {stream.bitrateMbps}", { step: 1000000 }) : null,
                      fieldVisible(["stream.bitDepth"]) ? scenarioSelect("", "bitDepth", "Bit depth", [["", "Unknown"], ["8-bit", "8-bit"], ["10-bit", "10-bit"]], "Parsed from the release title (10bit/8bit) — {stream.bitDepth}") : null,
                      fieldVisible(["stream.specialTags"]) ? scenarioInput("", "specialTags", "Special tags", "PROPER, REPACK, EXTENDED, IMAX — {stream.specialTags}") : null,
                      fieldVisible(["stream.resolutionLabel"]) ? scenarioSelect("", "resolutionLabel", "Resolution label", [["", "Unknown"], ["UHD", "UHD"], ["FHD", "FHD"], ["HD", "HD"]], "UHD / FHD / HD — {stream.resolutionLabel}") : null,
                      fieldVisible(["stream.subSource"]) ? scenarioInput("", "subSource", "Sub-source", "HubCloud, MegaPlay — the host behind the stream — {stream.subSource}") : null,
                      fieldVisible(["addon.presetId"]) ? scenarioInput("", "presetId", "Preset ID", "{addon.presetId}") : null,
                      fieldVisible(["addon.manifestUrl"]) ? scenarioInput("", "manifestUrl", "Manifest URL", "{addon.manifestUrl}") : null,
                    ].filter(Boolean)
                    : previewFieldTab === "parsed" ? [
                      scenarioInput("parsed", "title", "Title", "{stream.title}"),
                      scenarioInput("parsed", "year", "Year", "{stream.year}"),
                      scenarioInput("parsed", "quality", "Quality type", "BluRay Remux / WebDL — {stream.quality}"),
                      scenarioInput("parsed", "codec", "Video codec", "HEVC / AVC / x264 — {stream.encode}"),
                      scenarioInput("parsed", "audioCodec", "Audio codec", "TrueHD / DD+ / AAC — {stream.audioTags}"),
                      scenarioInput("parsed", "audioChannels", "Audio channels", "5.1 / 7.1 / 2.0 — {stream.audioChannels}"),
                      scenarioInput("parsed", "hdr", "HDR tags", "Dolby Vision,HDR10+ — {stream.visualTags}"),
                      scenarioInput("parsed", "releaseGroup", "Release group", "FRAM — {stream.releaseGroup}"),
                      scenarioSelect("parsed", "format", "Container", [["", "Unknown"], ["mp4", "MP4"], ["mkv", "MKV"], ["hls", "HLS"], ["ts", "TS"], ["webm", "WebM"]], "{stream.container}"),
                      scenarioInput("parsed", "network", "Network", "Netflix — {stream.network}"),
                      scenarioInput("parsed", "languages", "Languages", "en,hi — {stream.languages} + emoji variants"),
                      scenarioInput("parsed", "subtitles", "Subtitle languages", "en — {stream.subtitles} + emoji variants"),
                    ]
                    : previewFieldTab === "scoring" ? [
                      scenarioInput("", "regexMatched", "Regex matched", "e.g. 2160p — {stream.regexMatched}"),
                      scenarioNumber("", "regexScore", "Regex score", "{stream.regexScore}"),
                      scenarioNumber("", "maxRegexScore", "Highest regex score", "Normalises {stream.nRegexScore}"),
                      scenarioInput("", "seMatched", "Stream expression matched", "e.g. high-quality — {stream.seMatched}"),
                      scenarioNumber("", "seScore", "Stream expression score", "{stream.seScore}"),
                      scenarioNumber("", "maxSeScore", "Highest expression score", "Normalises {stream.nSeScore}"),
                      scenarioSwitch("", "seadex", "SeaDex", "{stream.seadex}"),
                      scenarioSwitch("", "seadexBest", "SeaDex best", "{stream.seadexBest}", !previewInput.seadex),
                      scenarioInput("", "rankedRegexMatched", "Ranked regexes matched", "Comma separated — {stream.rankedRegexMatched}"),
                      scenarioInput("", "rseMatched", "Ranked expressions matched", "Comma separated — {stream.rseMatched}"),
                    ]
                    : previewFieldTab === "tracks" ? [
                      scenarioInput("", "audioTracks", "Audio tracks", "lang:tag:channels:flags — flags: default/commentary/dub/original/visualImpaired — {stream.audioTracks}"),
                      scenarioInput("", "subtitleTracks", "Subtitle tracks", "lang:title:flags — flags: forced/hearingImpaired/default/commentary — {stream.subtitleTracks}"),
                      h("p", { key: "tracknote", style: { gridColumn: "1 / -1", margin: "0", color: "var(--subtle)", fontSize: "0.76rem", lineHeight: 1.5, overflowWrap: "anywhere" } },
                        "Track lists power ::where / ::pluck / ::each — e.g. {stream.subtitleTracks::where('forced')::pluck('lang')::languageEmoji::join(' ')} or {stream.audioTracks::each(\"{track.lang::languageCode} {track.tag} {track.channels}\")::join(' | ')}"),
                    ]
                    : previewFieldTab === "release" ? [
                      scenarioInput("", "site", "Site", "www.UIndex.org — {stream.site}"),
                      scenarioInput("", "country", "Country tag", "UK, US — {stream.country}"),
                      scenarioInput("", "date", "Date", "YYYY-MM-DD — {stream.date::date('%B %o, %Y')}"),
                      scenarioInput("", "episodeTitle", "Episode title", "Parsed from the release name — {stream.episodeTitle}"),
                      scenarioInput("", "editions", "Editions", "Director's Cut, Extended — {stream.editions}"),
                      scenarioSwitch("", "proper", "Proper", "{stream.proper}"),
                      scenarioSwitch("", "repack", "Repack", "{stream.repack}"),
                      scenarioSwitch("", "remastered", "Remastered", "{stream.remastered}"),
                      scenarioSwitch("", "regraded", "Regraded", "{stream.regraded}"),
                      scenarioSwitch("", "uncensored", "Uncensored", "{stream.uncensored}"),
                      scenarioSwitch("", "unrated", "Unrated", "{stream.unrated}"),
                      scenarioSwitch("", "upscaled", "Upscaled", "{stream.upscaled}"),
                      scenarioSwitch("", "hasChapters", "Has chapters", "{stream.hasChapters}"),
                      scenarioSwitch("", "idMatched", "ID matched", "{stream.idMatched}"),
                      scenarioSwitch("", "seasonPack", "Season pack", "{stream.seasonPack}"),
                      scenarioInput("", "seasons", "Seasons", "1,2 — {stream.seasons}"),
                      scenarioInput("", "formattedSeasons", "Formatted seasons", "S01-05 — {stream.formattedSeasons}"),
                      scenarioInput("", "folderSeasons", "Folder seasons", "{stream.folderSeasons}"),
                      scenarioInput("", "formattedFolderSeasons", "Formatted folder seasons", "{stream.formattedFolderSeasons}"),
                      scenarioInput("", "episodes", "Episodes", "1,2,3 — {stream.episodes}"),
                      scenarioInput("", "formattedEpisodes", "Formatted episodes", "E01-05 — {stream.formattedEpisodes}"),
                      scenarioInput("", "folderEpisodes", "Folder episodes", "{stream.folderEpisodes}"),
                      scenarioInput("", "formattedFolderEpisodes", "Formatted folder episodes", "{stream.formattedFolderEpisodes}"),
                      scenarioInput("", "seasonEpisode", "Season/episode strings", "S01,E05 — {stream.seasonEpisode}"),
                    ]
                    : previewFieldTab === "user" ? [
                      scenarioInput("", "userLanguages", "Languages", "Comma separated — {user.languages} — mixes with ::in({user.languages}) / ::where('lang={user.languages}')"),
                      scenarioInput("", "userSubtitles", "Subtitles", "Falls back to Languages when unset — {user.subtitles}"),
                      scenarioInput("", "userResolutions", "Resolutions", "{user.resolutions}"),
                      scenarioInput("", "userQualities", "Qualities", "{user.qualities}"),
                      scenarioInput("", "userVisualTags", "Visual tags", "Pairs with ::keep / ::remove — {user.visualTags}"),
                      scenarioInput("", "userAudioTags", "Audio tags", "{stream.audioTags::keep({user.audioTags})} — {user.audioTags}"),
                      scenarioInput("", "userAudioChannels", "Audio channels", "{user.audioChannels}"),
                      scenarioInput("", "userEncodes", "Encodes", "{user.encodes}"),
                      scenarioInput("", "userStreamTypes", "Stream types", "{user.streamTypes}"),
                      scenarioInput("", "userReleaseGroups", "Release groups", "{user.releaseGroups}"),
                      scenarioInput("", "userKeywords", "Keywords", "{user.keywords}"),
                    ]
                    : [
                      scenarioSelect("metadata", "type", "Type", [["movie", "Movie"], ["series", "Series"]]),
                      h("div", { key: "querytype", className: "scenario-field" },
                        h("span", { className: "scenario-field-label" }, "Query type"),
                        h("input", { value: `${(previewInput.metadata?.type || "") ? (previewInput.metadata?.isAnime ? `anime.${previewInput.metadata.type}` : previewInput.metadata.type) : ""}`, disabled: true, "aria-label": "Query type" }),
                        h("span", { className: "scenario-field-hint" }, "Derived from type and anime — {metadata.queryType}"),
                      ),
                      scenarioInput("metadata", "title", "Title", "{metadata.title}"),
                      scenarioNumber("metadata", "year", "Year", "{metadata.year}"),
                      scenarioNumber("metadata", "season", "Season", "{metadata.season}"),
                      scenarioNumber("metadata", "episode", "Episode", "{metadata.episode}"),
                      scenarioInput("metadata", "episodeTitles", "Episode titles", "Comma separated; the first is {metadata.episodeTitle}"),
                      scenarioInput("metadata", "genres", "Genres", "{metadata.genres}"),
                      scenarioNumber("metadata", "runtime", "Runtime (minutes)", "{metadata.runtime}"),
                      scenarioSwitch("metadata", "isAnime", "Anime", "{metadata.isAnime}"),
                      scenarioInput("metadata", "titles", "Titles", "Comma separated — {metadata.titles}"),
                      scenarioNumber("metadata", "yearEnd", "End year", "{metadata.yearEnd}"),
                      scenarioNumber("metadata", "episodeRuntime", "Episode runtime (minutes)", "{metadata.episodeRuntime}"),
                      scenarioNumber("metadata", "absoluteEpisode", "Absolute episode", "{metadata.absoluteEpisode}"),
                      scenarioNumber("metadata", "relativeAbsoluteEpisode", "Relative absolute episode", "{metadata.relativeAbsoluteEpisode}"),
                      scenarioInput("metadata", "originalLanguage", "Original language", "{metadata.originalLanguage}"),
                      scenarioInput("metadata", "country", "Country", "{metadata.country}"),
                      scenarioNumber("metadata", "latestSeason", "Latest season", "{metadata.latestSeason}"),
                      scenarioNumber("metadata", "daysSinceRelease", "Days since release", "{metadata.daysSinceRelease}"),
                      scenarioNumber("metadata", "daysSinceFirstAired", "Days since first aired", "{metadata.daysSinceFirstAired}"),
                      scenarioNumber("metadata", "daysSinceLastAired", "Days since last aired", "{metadata.daysSinceLastAired}"),
                      scenarioNumber("metadata", "daysUntilNextEpisode", "Days until next episode", "{metadata.daysUntilNextEpisode}"),
                      scenarioNumber("metadata", "anilistId", "AniList ID", "{metadata.anilistId}"),
                      scenarioNumber("metadata", "malId", "MyAnimeList ID", "{metadata.malId}"),
                      scenarioSwitch("metadata", "hasNextEpisode", "Has next episode", "{metadata.hasNextEpisode}"),
                      scenarioSwitch("metadata", "hasSeaDex", "Has SeaDex entry", "{metadata.hasSeaDex}"),
                    ],
                  ),
                ) : null,
              ),
            ),
          ),
        ) : null,

        activeTab === "playback" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Playback"), h("p", null, "Grouping and timeout settings for playback.")),
          ),
          h("div", { className: "overview-grid" },
            h("div", { className: "stack" },
              h("section", { className: "section" },
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(SlidersHorizontal, { size: 14 }), "Preferences")),
                h("div", { className: "option-block" },
                  h("span", { className: "option-label" }, "Group streams by", h("span", { className: "help-icon", "data-tooltip": "Cluster mirrors in Stremio's player: by Provider (one group per source) or by Quality (one group per resolution). Default keeps each provider's own grouping." }, "?")),
                  h("div", { className: "segmented", role: "group", "aria-label": "Group streams by" },
                    [{ value: "none", label: "Default" }, { value: "provider", label: "Provider" }, { value: "quality", label: "Quality" }].map((opt) => h("button", { type: "button", key: opt.value, className: `segmented-btn${groupBy === opt.value ? " is-active" : ""}`, "aria-pressed": groupBy === opt.value, onClick: () => setGroupBy(opt.value) }, opt.label)),
                  ),
                ),
                h("div", { className: "option-block" },
                  h("span", { className: "option-label" }, "Sort streams", h("span", { className: "help-icon", "data-tooltip": "Resolutions always stay grouped (4K first, then 1080p, …). Default uses the addon's quality-first ranking inside each group; Size puts the biggest files first inside each group. Streams without a known size keep their normal position." }, "?")),
                  h("div", { className: "segmented", role: "group", "aria-label": "Sort streams" },
                    [{ value: "quality", label: "Default" }, { value: "size", label: "Size" }].map((opt) => h("button", { type: "button", key: opt.value, className: `segmented-btn${sortBy === opt.value ? " is-active" : ""}`, "aria-pressed": sortBy === opt.value, onClick: () => setSortBy(opt.value) }, opt.label)),
                  ),
                ),
                h("div", { className: "option-block" },
                  h("span", { className: "option-label" }, "Load timeout", h("span", { className: "help-icon", "data-tooltip": "Maximum time to wait for sources. When the timeout is reached, results collected so far are returned. Nothing is discarded." }, "?")),
                  h("div", { className: "segmented", role: "group", "aria-label": "Load timeout" },
                    timeoutOptions.map((opt) => h("button", { type: "button", key: opt.value, className: `segmented-btn${maxTimeout === opt.value ? " is-active" : ""}`, "aria-pressed": maxTimeout === opt.value, onClick: () => setMaxTimeout(opt.value) }, opt.label)),
                  ),
                ),
              ),
              h("section", { className: "section", style: { marginTop: "16px" } },
                h("div", { className: "section-header" },
                  h("h3", { className: "section-title" }, h(SlidersHorizontal, { size: 14 }), "Provider order"),
                  providerOrder.length ? h("button", { className: "clear-button", type: "button", onClick: () => setProviderOrder([]) }, "Reset to default") : null,
                ),
                h("p", { style: { margin: "0 0 10px", color: "var(--subtle)", fontSize: "0.82rem" } }, "Within each resolution, providers appear in this order. All 4K first, then 1080p, and so on. The ranking only decides who goes first inside a group."),
                orderedProviders.length >= 2
                  ? h("div", { style: { display: "grid", gap: "6px" } },
                      orderedProviders.map((provider, index) =>
                        h("div", { key: provider.id, style: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 10px", border: "1px solid var(--line)", borderRadius: "8px" } },
                          h("span", { style: { fontSize: "0.86rem", color: "var(--text)" } }, `${index + 1}. ${provider.name}`),
                          h("span", { style: { display: "flex", gap: "4px" } },
                            h("button", { type: "button", className: "clear-button", "aria-label": `Move ${provider.name} up`, disabled: index === 0, style: { opacity: index === 0 ? 0.4 : 1 }, onClick: () => moveProviderOrder(provider.id, -1) }, "↑"),
                            h("button", { type: "button", className: "clear-button", "aria-label": `Move ${provider.name} down`, disabled: index === orderedProviders.length - 1, style: { opacity: index === orderedProviders.length - 1 ? 0.4 : 1 }, onClick: () => moveProviderOrder(provider.id, 1) }, "↓"),
                          ),
                        ),
                      ),
                    )
                  : h("p", { style: { color: "var(--subtle)", fontSize: "0.84rem" } }, "Select at least two sources to reorder them."),
              ),
            ),
            h("div", { className: "stack" },
              h("section", { className: "section" },
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(Gauge, { size: 14 }), "Status")),
                h("p", { className: status === "Configuration ready." ? "status-line" : "status-line is-warning", style: { marginTop: 0 } }, status),
                h("div", { style: { display: "grid", gap: "8px" } },
                  h("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "0.86rem" } }, h("span", { style: { color: "var(--muted)" } }, "Providers"), h("strong", null, `${selectedProviderCount} / ${providers().length}`)),
                  h("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "0.86rem" } }, h("span", { style: { color: "var(--muted)" } }, "Resolutions"), h("strong", null, `${selectedQualityCount} / ${qualities.length}`)),
                ),
              ),
            ),
          ),
        ) : null,

        // ── Task 266: Subtitles tab (after Playback, before Status) ──
        // Same UI primitives (section cards, option rows, switches, chips)
        // and the same color variables as every other tab. The master ON/OFF
        // switch lives HERE at the top of this tab (Task 269: inside the
        // tab-head row, beside the "Subtitles" title) and the whole tab
        // greys out while it is OFF — pointer events disabled so nothing is
        // configurable hidden (user contract: "After you press on then only
        // make it able to configure all the subtitles settings, if off then
        // make it grey out").
        activeTab === "subtitles" ? h("div", null,
          // Task 269 (user: "Keep this subtitle and toggle on and off on same
          // horizontal line, while toggle on and off is showing below of
          // subtitle"): the bare master ON/OFF switch now shares the tab-head
          // ROW with the "Subtitles" title — title left, switch right, ONE
          // line. The standalone switch row that used to hang below the title
          // is gone, so no extra line or gap. Still OUTSIDE the grey-out
          // wrapper so it stays pressable when OFF, and still label-free
          // (Task 268: no written "subtitle on/off" word).
          h("div", { className: "tab-head" },
            h("div", { style: { flex: 1, minWidth: 0 } },
              h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" } },
                h("h2", null, "Subtitles"),
                h("button", { type: "button", role: "switch", "aria-checked": !subtitlesDisabled, "aria-label": "API-key providers on/off", title: "API-key providers on/off — built-in keyless layers are always on", className: `switch${!subtitlesDisabled ? " is-on" : ""}`, onClick: () => setSubtitlesDisabled((v) => !v) }),
              ),
            ),
          ),
          // Task 267 save gate — the exact reason a Save was refused shows
          // here (the Overview save area shows the same text via accountMsg).
          // Task 423: a WIPE-gated save arms the one-press confirm here —
          // "Save anyway" consumes the divergence signature and re-runs the
          // save; Dismiss leaves the saved settings untouched.
          saveGateMsg ? h("div", { className: "auth-error", role: "alert", style: { marginBottom: "12px" } },
            saveGateMsg,
            saveGateWipe ? h("div", { style: { marginTop: "10px", display: "flex", gap: "8px", flexWrap: "wrap" } },
              h("button", { type: "button", className: "button", onClick: () => { subWipeConfirmRef.current = saveGateWipe; setSaveGateWipe(null); setSaveGateMsg(null); setAccountMsg(null); void requestSave(); } }, "Save anyway — erase the saved subtitle settings"),
              h("button", { type: "button", className: "button ghost", onClick: () => { setSaveGateWipe(null); setSaveGateMsg(null); setAccountMsg(null); } }, "Keep saved settings"),
            ) : null,
          ) : null,
          // Task 285 r4 (img_5164/5165 — "i already configured … still not
          // showing"): the unmissable unsaved-changes banner. The addon
          // serves the SAVED server copy — this screen's toggles are drafts
          // until Save Configuration runs. When the on-screen subtitle state
          // (keys / primary / secondary / dual) differs from the saved copy
          // of the ACTIVE edit target, this fires at the very top of the tab
          // where the user cannot miss it — the account that produced the
          // screenshots carried keys=0 / dual=0 while the screen showed 4
          // valid keys and dual ON.
          // Task 285 r6 (user: "after saving also its showing this warning …
          // if not uptodate and not yet saved then only show. For all main
          // version and config versions"): the compare baseline is now the
          // ACTIVE TARGET's saved copy — the main account row in main mode,
          // the armed version's own saved snapshot in version mode. Activating
          // or saving into a version re-scopes it, so the banner disappears
          // the moment the target is genuinely up to date (and only then).
          (() => {
            if (subtitlesDisabled) return null;
            const server = activeSubBaseline();
            if (!server) return null;
            const ui = { keys: SUB_KEY_IDS.filter((id) => String(subKeys?.[id] || "").trim()).length, primary: (subPrimaryLangs || []).map((c) => String(c).toLowerCase()), secondary: (subSecondaryLangs || []).map((c) => String(c).toLowerCase()), dual: !!subDual };
            if (subStatesEqual(server, ui)) return null;
            const armed = !!(versionFollowArmed && activatedVersionId);
            const vlabel = armed ? ((localVersions.find((v) => v.id === activatedVersionId) || {}).label || "version") : null;
            const copyNow = `${server.keys} key${server.keys === 1 ? "" : "s"} · primary ${server.primary.join(", ") || "none"} · secondary ${server.secondary.join(", ") || "none"} · dual ${server.dual ? "on" : "off"}`;
            return h("div", { className: "auth-error", role: "status", style: { marginBottom: "12px" } },
              armed
                ? `Subtitle settings changed — "${vlabel}" still serves its saved copy (currently: ${copyNow}). Press Save Configuration to publish these settings into "${vlabel}".`
                : "Subtitle settings changed — NOT saved yet. Your app can only see the saved copy (currently: " + copyNow + "). Press Save Configuration to publish these settings to your addon.");
          })(),
          // Task 285 r5: the same rescue card, in the tab where the user will
          // look first when subtitles are the reason they came here.
          subRescueCard(),
          // r19 (user): the subtitles toggle gates ONLY the four API-key
          // providers — the wrapper is ALWAYS enabled now, and the grey-out
          // moved onto the Providers section itself. Languages / dual / type
          // / HI stay active when the toggle is off: the always-on keyless
          // layers honor them on every install.
          h("div", { className: "subtitles-enabled" },
            // Single stack in the user's exact Task 268 order: the five
            // provider key boxes (+ Test API key) → Languages (Primary
            // language → Secondary language → Dual subtitle on/off, kept
            // together) → Subtitle Type → Hearing Impairment → Platform.
            h("div", { className: "stack" },
                // ── Providers: five official integrations, one key box each ──
                h("section", { className: subtitlesDisabled ? "section subtitles-disabled" : "section subtitles-enabled", "aria-disabled": subtitlesDisabled },
                  h("div", { className: "section-header" },
                    h("h3", { className: "section-title" }, h(CaptionsIcon, { size: 14 }), "Providers"),
                    h("span", { className: "section-meta" }, `${SUB_KEY_IDS.filter((id) => subKeys?.[id]).length}/${SUB_PROVIDERS_UI.length} keys set`),
                  ),
                  h("div", { style: { display: "grid", gap: "10px" } },
                    SUB_PROVIDERS_UI.map((p) =>
                      h("div", { key: p.id, style: { display: "grid", gap: "6px", padding: "10px 12px", border: "1px solid var(--line)", borderRadius: "10px", background: "var(--surface)" } },
                        // Task 474 (owner: valid/invalid must "show exactly in
                        // vertical line from providers name"): flex-START pins
                        // the badge cluster to the name's FIRST line — a long
                        // name that wraps no longer drags its chip half a row
                        // down — and the cluster never shrinks, so every chip
                        // sits on one clean vertical edge across all cards.
                        h("div", { style: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px" } },
                          h("span", { style: { display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.9rem", color: "var(--text)", fontWeight: 600, flex: "1 1 auto", minWidth: 0 } },
                            p.name,
                          ),
                          h("span", { style: { display: "inline-flex", alignItems: "center", gap: "8px", minWidth: 0, flexShrink: 0 } },
                            // Task 268 (user): the verdict lives HERE — beside
                            // Get key INSIDE the box. "Valid" only when the
                            // live test passed; "Invalid" when the key is
                            // wrong or not configured. The verdict rows that
                            // used to hang below the Test API key button are
                            // gone ("Don't show below of api key") — the long
                            // reason survives as the chip's hover title.
                            /* Task 537: Set membership */
                            (subTesting || subTestingId.has(p.id))
                              ? h("span", { className: "subkey-chip", style: { color: "var(--muted)", background: "color-mix(in srgb, var(--muted) 12%, transparent)" } }, "Testing…")
                              : subTest?.[p.id]?.valid
                                ? h("span", { className: "subkey-chip is-ok", title: `${subTest[p.id].message}${subTest[p.id].latencyMs ? ` · ${subTest[p.id].latencyMs}ms` : ""}` }, "Valid")
                                // Task 466: a set key with NO verdict yet reads
                                // honest grey "Untested" — the old shape
                                // headlined it red "Invalid" (a lie during
                                // the auto-test window and after any request
                                // hiccup); real verdicts now carry the
                                // server's own class (Invalid/Quota/Busy/
                                // Restricted/Error).
                                // Task 534 (owner: "make it only show valid or
                                // invalid after user adds the api key, until
                                // then show optional like other 4 providers"):
                                // the Task-476 `|| p.id === "wyzie"` escape is
                                // RETIRED — an EMPTY box reads grey Optional
                                // for ALL five providers, alike.
                                : ((subKeys?.[p.id] || "").trim())
                                ? (subTest?.[p.id]
                                  ? h("span", { className: `subkey-chip ${TR_CHIP_CLASS[trVerdictClass(subTest[p.id])] || "is-bad"}`, title: `${subTest[p.id].message || ""}${subTest[p.id].latencyMs ? ` · ${subTest[p.id].latencyMs}ms` : ""}` }, TR_CHIP_TEXT[trVerdictClass(subTest[p.id])] || "Invalid")
                                  : h("span", { className: "subkey-chip", style: { color: "var(--muted)", background: "color-mix(in srgb, var(--muted) 12%, transparent)" }, title: "Real-time test runs automatically (or press Test API key)" }, "Untested"))
                                : h("span", { className: "subkey-chip", style: { color: "var(--muted)", background: "color-mix(in srgb, var(--muted) 12%, transparent)" }, title: "Optional — the built-in keyless layers already serve every language; a key only deepens coverage" }, "Optional"),
                            h("a", { href: p.keyUrl, target: "_blank", rel: "noopener noreferrer", className: "subkey-link" }, "Get key"),
                          ),
                        ),
                        h("input", {
                          type: "text",
                          value: subKeys?.[p.id] || "",
                          placeholder: `${p.name} API key`,
                          "aria-label": `${p.name} API key`,
                          onChange: (e) => setSubKeys((prev) => ({ ...(prev || {}), [p.id]: e.target.value })),
                        }),
                        h("span", { style: { color: "var(--subtle)", fontSize: "0.74rem" } }, p.hint),
                      ),
                    ),
                  ),
                  // ── Task 466: the built-in KEYLESS layer as visible cards
                  // (owner: "integrate the their built in subtitles provider
                  // that doesn't need any api keys like the subtitles database
                  // and stremio community subs. Make sure it works and returns
                  // subtitles for all languages"). The engine has served these
                  // layers on every install since Task 426 — they now SHOW
                  // with honest real-time status (one REAL search per layer
                  // through the Check button) instead of riding silently.
                  // No key box — there is nothing to paste; the chip is the
                  // layer's live health.
                  h("div", { style: { display: "grid", gap: "10px", marginTop: "12px" } },
                    h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" } },
                      h("span", { style: { display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.8rem", color: "var(--subtle)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" } }, "Built-in keyless providers — no key needed"),
                      h("button", {
                        className: "button", type: "button", disabled: keylessChecking || subtitlesDisabled,
                        onClick: checkKeylessLayers,
                      }, keylessChecking ? "Checking layers…" : keylessCheck ? "Re-check layers" : "Check layers"),
                    ),
                    KEYLESS_PROVIDERS_UI.map((p) => {
                      const v = keylessCheck?.[p.id];
                      const cls = !v ? null : v.ok ? "is-ok" : "is-bad";
                      const text = !v ? "Ready" : v.ok ? (v.candidates > 0 ? `Ready · ${v.candidates}` : "Ready") : "Error";
                      return h("div", { key: p.id, style: { display: "grid", gap: "6px", padding: "10px 12px", border: "1px solid var(--line)", borderRadius: "10px", background: "var(--surface)" } },
                        h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" } },
                          h("span", { style: { display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.9rem", color: "var(--text)", fontWeight: 600 } }, p.name),
                          h("span", { style: { display: "inline-flex", alignItems: "center", gap: "8px", minWidth: 0 } },
                            h("span", {
                              className: `subkey-chip${cls ? ` ${cls}` : ""}`,
                              style: !v ? { color: "var(--muted)", background: "color-mix(in srgb, var(--muted) 12%, transparent)" } : undefined,
                              title: v ? (v.ok ? `upstream answered in ${v.latencyMs}ms — ${v.candidates} candidate(s) for the probe title` : v.message || "layer unreachable") : "Press Check layers for a live probe",
                            }, text),
                            h("a", { href: p.site, target: "_blank", rel: "noopener noreferrer", className: "subkey-link" }, "Site"),
                          ),
                        ),
                        h("span", { style: { color: "var(--subtle)", fontSize: "0.74rem" } }, p.hint),
                      );
                    }),
                    keylessCheck ? h("span", { style: { color: "var(--subtle)", fontSize: "0.72rem" } },
                      `Also riding every install: ${KEYLESS_GROUP_UI.map((g) => {
                        const v = keylessCheck[g.id];
                        return `${g.name} ${v ? (v.ok ? "up" : "down") : "…"}`;
                      }).join(" · ")}`,
                    ) : h("span", { style: { color: "var(--subtle)", fontSize: "0.72rem" } },
                      `Also riding every install: ${KEYLESS_GROUP_UI.map((g) => g.name).join(" · ")}`),
                  ),
                  // ── Test API key — after ALL provider key boxes, above the
                  // language lists (user order). Real-time verdicts: the
                  // server pings each provider with the pasted key live and
                  // the chips beside the Get keys update. Nothing renders
                  // below the button (Task 268: verdicts show ONLY beside
                  // Get key, never below the API key).
                  h("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginTop: "14px", flexWrap: "wrap" } },
                    h("button", {
                      className: "button primary",
                      type: "button",
                      disabled: subTesting || subtitlesDisabled,
                      onClick: async () => {
                        if (subTesting) return;
                        setSubTesting(true);
                        try {
                          const r = await fetchResilient("/api/subtitles/test-keys", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(Object.fromEntries(SUB_KEY_IDS.map((id) => [id, subKeys?.[id] || ""]))),
                          }, { attempts: 2, timeoutMs: 15000 }); // Task 466: bounded lane
                          if (!r.ok) throw new Error(`HTTP ${r.status}`); // Task 474: transport failure ≠ verdict
                          const data = await r.json();
                          setSubTest(data?.results || {});
                          setSubTestSig(subKeysSignature()); // Task 267: save gate freshness
                        } catch {
                          // Task 474: honest "Retry" chips — a failed probe never
                          // reads as a red Invalid/Error lie about the keys.
                          setSubTest(Object.fromEntries(SUB_KEY_IDS.map((id) => [id, { provider: id, valid: false, verdictClass: "retry", message: "Couldn't complete the live test (network or server busy) — try again", latencyMs: 0 }])));
                          // Task 537: the signature stays UNMARKED on a transport failure — the
                          // save-time background live test (the "every pasted key was rejected"
                          // safety net) must still fire after a batch whose probe never landed.
                        } finally {
                          setSubTesting(false);
                        }
                      },
                    }, subTesting ? "Testing keys…" : "Test API key"),
                  ),
                ),
                // ── Languages (Task 268 user order — kept together):
                // Primary language → Secondary language → Dual subtitle
                // on/off. Tapping a box opens the alphabetical country list;
                // every chosen row gets the accent tick; the box shows the
                // chosen languages. Unlimited multi-select. ──
                h("section", { className: "section", style: { marginTop: "16px" } },
                  h("div", { className: "section-header" },
                    h("h3", { className: "section-title" }, h(CaptionsIcon, { size: 14 }), "Languages"),
                    h("span", { className: "section-meta" }, `${subPrimaryLangs.length} primary · ${subSecondaryLangs.length} secondary`),
                  ),
                  h("div", { className: "option-block" },
                    h("span", { className: "option-label" }, "Primary language", h("span", { className: "help-icon", "data-tooltip": "Subtitle languages the addon fetches for every title, returned live for exactly the languages you pick. Tap the box to open the alphabetical country list, tap a row to choose or unchoose it — the tick marks the chosen ones. The first selection leads dual-subtitle pairing." }, "?")),
                    subLangDropdown({
                      selected: subPrimaryLangs,
                      onToggle: (code) => setSubPrimaryLangs((prev) => prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]),
                      // Task 285 r6 (img_5167): one tap beside the filter wipes
                      // the whole primary list — the user re-selects from scratch.
                      onClear: () => setSubPrimaryLangs([]),
                      open: subDdOpen.p,
                      setOpen: (v) => setSubDdOpen(() => ({ p: false, s: false, l: false, t: false, p: v })), // Task 541: exclusive open — one listbox at a time
                      query: subLangQueryP,
                      setQuery: setSubLangQueryP,
                      label: "Select primary languages",
                    }),
                  ),
                  h("div", { className: "option-block", style: { marginTop: "14px" } },
                    h("span", { className: "option-label" }, "Secondary language", h("span", { className: "help-icon", "data-tooltip": "Second languages for dual subtitles and extra single tracks — tap the box and pick from the same alphabetical country list. With dual subtitles on, EVERY primary×secondary pair that has subtitles for the title gets its own merged track — e.g. primary English + secondary Nepali and Korean gives 'English + Nepali (Dual)' AND 'English + Korean (Dual)'." }, "?")),
                    subLangDropdown({
                      selected: subSecondaryLangs,
                      onToggle: (code) => setSubSecondaryLangs((prev) => prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]),
                      // Task 285 r6 (img_5167): same one-tap wipe for the
                      // secondary list (Korean, Nepali → empty, panel stays
                      // open for re-selection).
                      onClear: () => setSubSecondaryLangs([]),
                      open: subDdOpen.s,
                      setOpen: (v) => setSubDdOpen(() => ({ p: false, s: false, l: false, t: false, s: v })), // Task 541: exclusive open — one listbox at a time
                      query: subLangQueryS,
                      setQuery: setSubLangQueryS,
                      label: "Select secondary languages",
                    }),
                  ),
                  // ── Task 429: LEARN MODE — directly below the Secondary
                  // language block (owner order "Add learn mode below of the
                  // secondary language"), visible ONLY while AI translation is
                  // enabled ("after they enable ai translation then only show
                  // that settings to toggle on for learn mode"); toggling it on
                  // reveals the learn language chooser ("show the language
                  // choose option" — the same alphabetical country list).
                  // Learn targets mint "Learn {Language} (AI)" picker entries
                  // whose output is dual-language cues — translation bold on
                  // top, the original line beneath.
                  // Task 431 (owner: "Keep the learn mode in same level of
                  // the secondary language and dual mode, its too inside"):
                  // the 18px inset is GONE — the toggle row and the chooser
                  // render at the SAME left edge as the Secondary language
                  // block above and the Dual subtitles row below (the exact
                  // same option-row / option-block patterns, no wrapper
                  // margin).
                  trEnabled ? h("div", { style: { marginTop: "14px" } },
                    h("div", { className: "option-row", style: { marginBottom: trLearnEnabled ? "10px" : "0" } },
                      h("span", { className: "option-label" }, "Learn mode", h("span", { className: "help-icon", "data-tooltip": "AI Learn Mode — mints Learn {Language} (AI) subtitle entries that show the translation bold on top with the original line beneath, for language learning. Pick the learn languages below; requires AI translation to be enabled." }, "?")),
                      h("button", { type: "button", role: "switch", "aria-checked": trLearnEnabled, "aria-label": "Learn mode on/off", className: `switch${trLearnEnabled ? " is-on" : ""}`, onClick: () => setTrLearnEnabled((v) => !v) }),
                    ),
                    trLearnEnabled ? h("div", { className: "option-block" },
                      h("span", { className: "option-label", style: { marginBottom: "8px" } }, "Learn languages"),
                      subLangDropdown({
                        selected: trLearnLangs,
                        onToggle: (code) => setTrLearnLangs((prev) => prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]),
                        onClear: () => setTrLearnLangs([]),
                        open: subDdOpen.l,
                        setOpen: (v) => setSubDdOpen(() => ({ p: false, s: false, l: false, t: false, l: v })), // Task 541: exclusive open — one listbox at a time
                        query: subLangQueryL,
                        setQuery: setSubLangQueryL,
                        label: "Select learn languages",
                      }),
                    ) : null,
                  ) : null,
                  h("div", { className: "option-row", style: { marginTop: "14px" } },
                    h("span", { className: "option-label" }, "Dual subtitles", h("span", { className: "help-icon", "data-tooltip": "Merges your primary and secondary languages into one track: primary bold on top, secondary italic beneath ('> line'). The secondary is auto-aligned to the primary's timeline first (constant offsets, fps drift and cut shifts), so both lines follow the same speech. Off = both languages still return as separate tracks you can switch between." }, "?")),
                    // Task 462 (owner: "remove the tag experimental from the
                    // dual subtitles, now its working"): the mark is retired —
                    // the switch stands alone, engine byte-identical.
                    h("span", { style: { display: "inline-flex", alignItems: "center", gap: "8px" } },
                      h("button", { type: "button", role: "switch", "aria-checked": subDual, "aria-label": "Dual subtitles on/off", className: `switch${subDual ? " is-on" : ""}`, onClick: () => setSubDual((v) => !v) }),
                    ),
                  ),
                  // Task 429 (owner: "remove these details explain completely"): the
                  // dual-mode state notes, the Task-424 placement note, the
                  // zero-keys blue notice, the Providers intro, the Built-in
                  // keyless box, the tab-head keyless paragraph, the AI intro
                  // and the AI keys/rate-limit footer are REMOVED completely —
                  // the dual Live Preview below stays (it is the styling demo,
                  // not an explanation).
                  // Task 285 (user): the repo's landing-page live preview,
                  // shown ONLY while dual subtitles is on — the primary
                  // (bold) and secondary ('› ' italic muted) lines update
                  // the moment either language selection changes.
                  subDual ? h("div", { className: "dual-preview-box", role: "status", "aria-label": "Dual subtitles live preview" },
                    h("div", { className: "dual-preview-label" }, "Live Preview"),
                    h("div", { className: "dual-preview-primary" }, DUAL_PREVIEW_TEXTS[subPrimaryLangs[0]] || DUAL_PREVIEW_DEFAULT),
                    subSecondaryLangs.length ? h("div", { className: "dual-preview-secondary" }, DUAL_PREVIEW_TEXTS[subSecondaryLangs[0]] || DUAL_PREVIEW_DEFAULT) : null,
                  ) : null,
                ),
                // ── Task 426/428: AI Translation (StremioSubMaker port) ──
                // Owner Task 428 orders applied: the detail groups are
                // REMOVED completely (model override, the fallback-provider
                // pair, the four-workflow selector, the source/target
                // language fields, Learn Mode, bypass cache); a "Multiple
                // providers" TICK BOX turns the provider grid into
                // multi-select and every picked provider gets its own API
                // key box BELOW the first one (the same bordered style as
                // the five provider key boxes above), each with its own
                // live Test verdict. The translation DIRECTIONS ride the
                // Languages selections above: translated INTO the Secondary
                // languages (or the Primary when none is set), FROM the
                // Primary-language subtitles while a Secondary exists. The
                // section is a SIBLING card now (the Task-428 box-fitting
                // complaint — it used to render nested INSIDE the Languages
                // card). NO Experimental mark (owner Task 427 order).
                h("section", { className: "section", style: { marginTop: "16px" } },
                  h("div", { className: "section-header" },
                    h("h3", { className: "section-title" }, h(CaptionsIcon, { size: 14 }), "AI Translation"),
                    // Task 431 (owner: "check if the ai languages are showing
                    // or not if users choose the primary and secondary
                    // Language … Make sure primary and secondary language
                    // choosing options works also for the ai translation
                    // languages"): the meta shows the DERIVED AI languages
                    // live — the exact addonConfig derivation (secondary,
                    // else primary, else English) — so the Languages picks
                    // visibly drive the AI directions as they change.
                    h("span", { className: "section-meta" }, (() => {
                      const n = 1 + (trMulti ? trProviders.length : 0);
                      if (!trEnabled) return `off · ${n} provider${n === 1 ? "" : "s"}`;
                      // Task 432: the EFFECTIVE targets — explicit picks first,
                      // then the exact addonConfig derivation (secondary →
                      // primary → en).
                      const targets = (Array.isArray(trTargets) && trTargets.length) ? trTargets : (subSecondaryLangs.length ? subSecondaryLangs : (subPrimaryLangs.length ? subPrimaryLangs : ["en"]));
                      const shown = targets.slice(0, 4).map((c) => subLangLabel(c)).join(", ");
                      return `on · ${n} provider${n === 1 ? "" : "s"} · → ${shown}${targets.length > 4 ? ` +${targets.length - 4} more` : ""}`;
                    })()),
                  ),
                  h("div", { className: "option-row", style: { marginBottom: "12px" } },
                    h("span", { className: "option-label" }, "Enable AI translation"),
                    h("button", { type: "button", role: "switch", "aria-checked": trEnabled, "aria-label": "AI translation on/off", className: `switch${trEnabled ? " is-on" : ""}`, onClick: () => setTrEnabled((v) => !v) }),
                  ),
                  trEnabled ? h("div", { style: { display: "grid", gap: "12px", gridTemplateColumns: "minmax(0, 1fr)" } },
                    // ── Task 428: the Multiple-providers tick (owner: "add a
                    // option for tick box with multiple providers … when
                    // multiple providers is tick make it choose able multiple
                    // providers"). Unticking clears the extra picks — the
                    // single-provider state stays honest.
                    h("div", { className: "option-row" },
                      h("span", { className: "option-label" }, "Multiple providers", h("span", { className: "help-icon", "data-tooltip": "Tick to pick several AI providers: EVERY picked provider is primary — each returns its own translated subtitle track per target language (Task 470: no failover, no substitution). Every picked provider carries its own API key box below." }, "?")),
                      h("input", { type: "checkbox", "aria-label": "Multiple AI providers", checked: trMulti, onChange: (e) => { const on = e.target.checked; setTrMulti(on); if (!on) setTrProviders([]); }, style: { width: "18px", height: "18px", accentColor: "var(--accent, #60a5fa)", cursor: "pointer", flexShrink: 0 } }),
                    ),
                    // Provider picker — pill cards. Single-select while the
                    // tick is off. Multi-select is ONE ordered chain (Task 444,
                    // owner: "try to unselect the first one … its not
                    // unselecting; if i change the gimini to Google Translate
                    // make the fall back deepseek to first and Google Translate
                    // to fallback"): clicking a picked pill removes it — a
                    // removed LEADER promotes the next pick (the chain keeps
                    // its order); clicking an unpicked pill appends it as the
                    // last fallback. The last remaining pick cannot be removed
                    // (a translation needs ≥1 provider). Active pills show
                    // their 1-based chain position so the failover order is
                    // visible at a glance.
                    h("div", null,
                      h("span", { className: "option-label", style: { display: "block", marginBottom: "8px" } }, trMulti ? "Providers — first pick leads, the rest fail over in order" : "Provider"),
                      h("div", { className: "sub-type-grid" },
                        TR_PROVIDERS_UI.map((p) => {
                          const isPrimary = trProvider === p.id;
                          const isExtra = trMulti && trProviders.includes(p.id);
                          return h("button", {
                            type: "button", key: p.id,
                            className: `sub-type-card${isPrimary || isExtra ? " is-active" : ""}`,
                            "aria-pressed": isPrimary || isExtra,
                            title: p.hint || "",
                            onClick: () => {
                              if (!trMulti) { setTrProvider(p.id); return; }
                              if (isPrimary) {
                                if (!trProviders.length) return; // last remaining pick stays
                                const [next, ...rest] = trProviders;
                                setTrProvider(next);
                                setTrProviders(rest);
                                return;
                              }
                              setTrProviders((prev) => prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id]);
                            },
                          },
                            h("span", { className: "sub-type-check" }, isPrimary || isExtra ? (trMulti ? String(isPrimary ? 1 : trProviders.indexOf(p.id) + 2) : h(Check, { size: 13 })) : null),
                            h("span", { className: "sub-type-label" }, p.label),
                          );
                        }),
                      ),
                    ),
                    // ── Key boxes: the PRIMARY provider's box FIRST, then
                    // one box per ticked extra BELOW it (owner: "show api key
                    // adding box below the first one like the our 5 api key
                    // boxes") — the same bordered card style as those five,
                    // each with its own live Test verdict (Task 427: every
                    // key is verified against its provider live, completely).
                    // googletranslate rides keyless (honest hint + a live
                    // Test anyway); custom carries URL + model in-box.
                    ...[trProvider, ...(trMulti ? trProviders : [])]
                      .map((id) => TR_PROVIDERS_UI.find((x) => x.id === id))
                      .filter(Boolean)
                      .map((p) => h("div", { key: p.id, style: { display: "grid", gap: "6px", padding: "10px 12px", border: "1px solid var(--line)", borderRadius: "10px", background: "var(--surface)" } },
                        // Task 474: the old primary-suffix tag is REMOVED (owner order)
                        // — every picked provider is already primary by design,
                        // the label is just the provider's own. The badge cluster
                        // pins to the name's FIRST line (flex-start + no
                        // shrink), the same vertical-edge law as the five
                        // subtitle cards above.
                        h("div", { style: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px" } },
                          h("span", { style: { fontSize: "0.9rem", color: "var(--text)", fontWeight: 600, flex: "1 1 auto", minWidth: 0 } },
                            `${p.label} API key`),
                          // Task 445 (owner: "add get key option like subtitles
                          // providers"): the verdict chip + the official Get
                          // key link live in the box header — the SAME
                          // pattern as the five subtitle provider boxes
                          // (chip beside Get key INSIDE the box). googletranslate
                          // and custom are keyless: honest Keyless chip, no
                          // link (there is no official key page).
                          // Task 474: the old optional placeholder chip is REMOVED
                          // (owner order) — a keyed box with nothing pasted
                          // simply carries no chip; Untested/Keyless/real
                          // verdicts unchanged.
                          h("span", { style: { display: "inline-flex", alignItems: "center", gap: "8px", minWidth: 0, flexShrink: 0 } },
                            trTesting?.[p.id]
                              ? h("span", { className: "subkey-chip", style: { color: "var(--muted)", background: "color-mix(in srgb, var(--muted) 12%, transparent)" } }, "Testing\u2026")
                              : trTest?.[p.id]
                                ? h("span", { className: `subkey-chip ${TR_CHIP_CLASS[trVerdictClass(trTest[p.id])] || "is-bad"}`, title: trTest[p.id].message || "" }, TR_CHIP_TEXT[trVerdictClass(trTest[p.id])] || "Invalid")
                                : (!p.configKey)
                                  ? h("span", { className: "subkey-chip", title: "No key needed — this provider rides keyless" }, "Keyless")
                                  : (String(trKeys?.[p.id] || "").trim()
                                    ? h("span", { className: "subkey-chip", style: { color: "var(--muted)", background: "color-mix(in srgb, var(--muted) 12%, transparent)" }, title: "Real-time test runs automatically (or press Test API key)" }, "Untested")
                                    : null),
                            p.keyUrl ? h("a", { href: p.keyUrl, target: "_blank", rel: "noopener noreferrer", className: "subkey-link" }, "Get key") : null,
                          ),
                        ),
                        p.configKey ? h("input", {
                          type: "text",
                          value: trKeys?.[p.id] || "",
                          placeholder: `${p.label} API key${p.id === "cfworkers" ? " (ACCOUNT_ID|API_TOKEN)" : ""}`,
                          "aria-label": `${p.label} API key`,
                          onChange: (e) => setTrKeys((prev) => ({ ...(prev || {}), [p.id]: e.target.value })),
                        }) : h("span", { style: { color: "var(--subtle)", fontSize: "0.78rem" } }, "No API key needed — this provider rides keyless."),
                        p.id === "custom" ? h("div", { style: { display: "grid", gap: "8px" } },
                          h("input", { type: "text", value: trCustomUrl, placeholder: "Base URL — https://your-server/v1 (OpenAI-compatible)", "aria-label": "Custom provider base URL", onChange: (e) => setTrCustomUrl(e.target.value) }),
                          h("input", { type: "text", value: trCustomModel, placeholder: "Model name (e.g. qwen2.5:7b)", "aria-label": "Custom provider model", onChange: (e) => setTrCustomModel(e.target.value) }),
                          h("span", { style: { color: "var(--subtle)", fontSize: "0.74rem" } }, "Private/loopback addresses are refused; https required."),
                        ) : null,
                        // ── Task 466: per-provider AI MODEL SELECTION (owner:
                        // "integrate the ai model selections for all the ai
                        // providers … selectable for different ai models for
                        // each of the ai providers") — the exact feature the
                        // real repo has. "" rides the registry default; a pick
                        // saves as tr_model_<id> and BOTH the test button and
                        // real jobs translate with it. The list = curated
                        // defaults + the LIVE catalog loaded through the user's
                        // own key (Load button; auto-loads once per session).
                        (p.defaultModel || p.modelListable) && p.id !== "custom" ? (() => {
                          const live = trModelLists?.[p.id];
                          const opts = [];
                          const seen = new Set();
                          // Task 468: rows are {id,label} — friendly organized titles
                          // ("Gemini 3 Flash (preview)") instead of raw slugs.
                          const pushOpt = (id, label) => { const s = String(id || "").trim(); if (s && !seen.has(s)) { seen.add(s); opts.push({ id: s, label: String(label || "").trim() || humanizeModelLabel(s) }); } };
                          (p.models || []).forEach((m) => pushOpt(typeof m === "object" ? m.id : m, typeof m === "object" ? m.label : ""));
                          (Array.isArray(live?.models) ? live.models : []).forEach((m) => pushOpt(typeof m === "object" ? m.id : m, typeof m === "object" ? m.label : ""));
                          const picked = String(trModels?.[p.id] || "");
                          if (picked && !seen.has(picked)) pushOpt(picked); // a saved pick outside the current catalog stays selectable
                          return h("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
                            h("select", {
                              className: "tr-model-select",
                              value: picked,
                              "aria-label": `${p.label} AI model`,
                              onChange: (e) => setTrModels((prev) => {
                                const next = { ...(prev || {}) };
                                const v = String(e.target.value || "").trim();
                                if (v) next[p.id] = v; else delete next[p.id];
                                return next;
                              }),
                              style: { flex: "1 1 auto", minWidth: 0 },
                            },
                              h("option", { value: "" }, p.defaultModel ? `Provider default — ${humanizeModelLabel(p.defaultModel)}` : "Provider default"),
                              opts.map((o) => h("option", { key: o.id, value: o.id }, o.label)),
                              live?.error ? h("option", { value: "", disabled: true }, `⚠ list failed: ${live.error.slice(0, 60)}`) : null,
                              trModelLoading?.[p.id] ? h("option", { value: "", disabled: true }, "Loading live models…") : null,
                            ),
                            p.modelListable ? h("button", {
                              className: "button", type: "button", title: "Load this provider's live model list (uses your key server-side, never stored in the page)",
                              disabled: !!trModelLoading?.[p.id] || (p.keyRequired && !String(trKeys?.[p.id] || "").trim()) || (p.id === "custom" && !String(trCustomUrl || "").trim()),
                              onClick: () => loadTrModels(p.id),
                            }, trModelLoading?.[p.id] ? "Loading…" : (live ? "Reload" : "Load models")) : null,
                          );
                        })() : null,
                        h("span", { style: { color: "var(--subtle)", fontSize: "0.74rem" } }, p.hint),
                      )),
                    // ── Task 445 (owner: "add test Api key option for all
                    // providers that are selected same like for subtitles
                    // provider to ai translation providers above of the target
                    // subtitles language. Don't keep separate each test
                    // provider option remove it completely, and connect all
                    // test api key option.") — ONE "Test API key" button after
                    // ALL key boxes, ABOVE the Target languages block: the
                    // exact Subtitles-tab pattern. It verifies every SELECTED
                    // provider against its REAL upstream through the same
                    // fast lane the Task-444 auto-verify uses; verdicts land
                    // in the chips beside Get key (never below the button).
                    // The per-provider "Test provider" buttons are REMOVED
                    // completely.
                    // Task 453 (owner: "make it check for api keys all parallel
                    // same like when you press test api key for subtitles, make
                    // it same for ai translation api keys for multiple to check
                    // parallel when user press test api keys") — the walk is
                    // now PARALLEL: every selected provider's verification
                    // fires at once (Promise.allSettled; each job keeps its
                    // own per-provider sequence guard and merges only its own
                    // chip, so concurrent replies can never clobber each
                    // other). Duplicates between the leader and the multi
                    // list are DEDUPED — the same provider is never tested
                    // twice (the real Task-437 quota concern; each provider
                    // still costs exactly one upstream probe, just
                    // concurrently). Per-client test budget stays 20/min — a
                    // max-11-provider burst rides well under it.
                    h("div", { style: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "2px" } },
                      h("button", {
                        className: "button primary", type: "button",
                        disabled: trBatchTesting || !!trTesting,
                        onClick: async () => {
                          if (trBatchTesting || trTesting) return;
                          setTrBatchTesting(true);
                          try {
                            const ids = [...new Set([trProvider, ...(trMulti ? trProviders : [])])];
                            const jobs = [];
                            for (const id of ids) {
                              const p = TR_PROVIDERS_UI.find((x) => x.id === id);
                              if (!p) continue;
                              // Task 444 r3 guard (owner: an emptied/absent key
                              // drops the verdict and fires no test — the chip
                              // reads Optional): the unified button honors the
                              // SAME rule. Keyless googletranslate + subtitlecat always
                              // test (Task 537: subtitlecat rode the skip and the unified
                              // button silently did nothing when it led);
                              // custom needs URL + model before it can ride.
                              const keyVal = String(trKeys?.[id] || "").trim();
                              if (id !== "googletranslate" && id !== "subtitlecat" && (!keyVal && !(id === "custom" && String(trCustomUrl || "").trim() && String(trCustomModel || "").trim()))) continue;
                              clearTimeout(trAutoTimersRef.current[id]); // a pending auto-test would duplicate this
                              trTestedSigsRef.current[id] = trSigOf(id);
                              // Task 453: NO await — every selected provider
                              // verifies in parallel; allSettled waits for the
                              // whole flight (a rejected job cannot mask the
                              // others' verdicts).
                              jobs.push(autoTestTrProvider(id, trKeys?.[id] || "", trCustomUrl || "", trCustomModel || ""));
                            }
                            await Promise.allSettled(jobs);
                          } finally {
                            setTrBatchTesting(false);
                          }
                        },
                      }, trBatchTesting ? "Testing keys\u2026" : "Test API key"),
                    ),
                    // ── Task 432: EXPLICIT TARGET LANGUAGES (owner: "also add
                    // languages selection options to get translation upto 3
                    // languages for ai translation language. After ai
                    // translation language is toggled on then show this option
                    // as well same from the repo like before. Only add
                    // selection for language that ai translation need to
                    // translate for selected languages from that selection.") —
                    // the Task-427 field back (the repo's targetLanguages
                    // shape; cap 6 since Task 433): these picks OVERRIDE the
                    // primary/secondary derivation when set; with none picked
                    // the derivation stays the source of truth (no existing
                    // install changes). Same alphabetical panel as every
                    // other language block; a 7th pick is refused here and
                    // admission re-caps at 6 server-side. Renders only while
                    // AI translation is enabled (it sits inside the
                    // trEnabled-gated grid).
                    h("div", { className: "option-block" },
                      h("span", { className: "option-label" }, "Target languages", h("span", { className: "help-icon", "data-tooltip": "Each selected language adds “Make {Language} (AI)” entries to the subtitle picker for every source subtitle language found. Cap: 6 targets. When set, these override the secondary/primary derivation; when empty, the AI translates into your secondary languages (or primary if none)." }, "?")),
                      subLangDropdown({
                        selected: trTargets,
                        onToggle: (code) => setTrTargets((prev) => prev.includes(code) ? prev.filter((c) => c !== code) : (prev.length >= 6 ? prev : [...prev, code])),
                        onClear: () => setTrTargets([]),
                        open: subDdOpen.t,
                        setOpen: (v) => setSubDdOpen(() => ({ p: false, s: false, l: false, t: v })), // Task 541: exclusive open — one listbox at a time (Task 621 audit F3: duplicate `t` key removed)
                        query: subLangQueryT,
                        setQuery: setSubLangQueryT,
                        label: "Select target languages (max 6)",
                      }),
                    ),
                  ) : null,
                ),
                // ── Subtitle Type (subsource same-to-same: Translated /
                // Retail / Machine AI / Forced pill checkboxes, all on by
                // default — our colors, no rate-limit warnings) ──
                h("section", { className: "section", style: { marginTop: "16px" } },
                  h("div", { className: "section-header" },
                    h("h3", { className: "section-title" }, h(FilterIcon, { size: 14 }), "Subtitle Type"),
                    h("span", { className: "section-meta" }, `${Object.entries(subTypes || {}).filter(([, v]) => v).length}/4 selected`),
                  ),
                  h("div", { className: "sub-type-grid" },
                    [["translated", "Translated"], ["retail", "Retail"], ["machine", "Machine/AI"], ["forced", "Forced"]].map(([id, label]) =>
                      h("button", {
                        type: "button", key: id,
                        className: `sub-type-card${subTypes?.[id] ? " is-active" : ""}`,
                        "aria-pressed": !!subTypes?.[id],
                        onClick: () => setSubTypes((p) => ({ ...(p || {}), [id]: !p[id] })),
                      },
                        h("span", { className: "sub-type-check" }, subTypes?.[id] ? h(Check, { size: 13 }) : null),
                        h("span", { className: "sub-type-label" }, label),
                      )),
                  ),
                ),
                // ── Hearing Impairment (subsource same-to-same: INCLUDE /
                // EXCLUDE / ONLY segmented cards with the ear-off icon;
                // Task 268: info paragraph removed, icon a size bigger) ──
                h("section", { className: "section", style: { marginTop: "16px" } },
                  h("div", { className: "section-header" },
                    h("h3", { className: "section-title" }, h(EarOff, { size: 14 }), "Hearing Impairment"),
                    h("span", { className: "section-meta" }, subHi.toUpperCase()),
                  ),
                  h("div", { className: "sub-seg-row" },
                    [["include", "INCLUDE"], ["exclude", "EXCLUDE"], ["only", "ONLY"]].map(([id, label]) =>
                      h("button", {
                        type: "button", key: id,
                        className: `sub-seg-card${subHi === id ? " is-active" : ""}`,
                        "aria-pressed": subHi === id,
                        onClick: () => setSubHi(id),
                      },
                        h(EarOff, { size: 22 }),
                        h("span", null, label),
                      )),
                  ),
                ),
                // ── Platform (subsource same-to-same: APP / WEBAPP — drives
                // the install deep-link the same way the reference addon does:
                // APP → stremio://, WEBAPP → web.stremio.com addons page) ──
                h("section", { className: "section", style: { marginTop: "16px" } },
                  h("div", { className: "section-header" },
                    h("h3", { className: "section-title" }, h(Monitor, { size: 14 }), "Platform"),
                    h("span", { className: "section-meta" }, subPlatform === "webapp" ? "WEBAPP" : "APP"),
                  ),
                  h("div", { className: "sub-seg-row" },
                    [["app", "APP", Monitor], ["webapp", "WEBAPP", AppWindow]].map(([id, label, Icon]) =>
                      h("button", {
                        type: "button", key: id,
                        className: `sub-seg-card${subPlatform === id ? " is-active" : ""}`,
                        "aria-pressed": subPlatform === id,
                        onClick: () => setSubPlatform(id),
                      },
                        h(Icon, { size: 22 }),
                        h("span", null, label),
                      )),
                  ),
                ),
            ),
          ),
        ) : null,

        // r24 THEMES pane (the reference Look section, renamed).
        activeTab === "themes" ? h(ThemesPane, { look, setLook, lookMsg, onReplay: () => setAnimNonce((v) => v + 1) }) : null,

        // Task 510: the Stream Badges PANE — the persistent Chip embed lives in
        // .badges-embed-host (a SIBLING after .content, below) because .content
        // carries key `pane-${activeTab}-${animNonce}`: the whole pane remounts
        // on EVERY tab switch (the shipped look-animation entry contract), which
        // would destroy the editor's in-progress pack design on each visit. The
        // embed mounts once and only its visibility flips (the Task-471
        // Status-embed law, reused verbatim).
        // Task 512 (user order): the "Open full page" link was removed — the
        // editor opens fully inside this configuration UI only.
        // Task 513 (user order: "remove this stream badge design a fusion badge
        // pack completely"): the pane header — the h2 "Stream Badge" + the
        // "Design a Nuvio Fusion badge pack — everything runs in your browser."
        // line — is GONE entirely. The tab label in the tab bar names the
        // section; the editor starts immediately (the empty pane above carries
        // zero padding, so no dead strip sits between the tab row and the
        // embed).

        // Task 471: the Status PANE renders only its header — the persistent
        // embed lives in .status-embed-host (a SIBLING after .content, below)
        // because .content carries key `pane-${activeTab}-${animNonce}`: the
        // whole pane remounts on EVERY tab switch (the shipped look-animation
        // entry contract), which is exactly what destroyed and re-fetched the
        // embed each switch (the img_5397 white box). A node outside the keyed
        // pane survives; the header still animates with the pane like every
        // other tab.
        activeTab === "status" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Status"), h("p", null, "Live provider health and uptime.")),
            h("div", { className: "tab-actions" }, h("a", { className: "button ghost", href: "/status", target: "_blank", rel: "noopener noreferrer" }, "Open full page")),
          ),
        ) : null,

        activeTab === "account" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Account"), h("p", null, accountRef.current?.uuid ? `Signed in as ${String(accountRef.current.uuid).slice(0, 8)}… — the saved configuration lives on the server.` : "New configurations start from the defaults — save to get a UUID.")),
          ),
          h("div", { className: "overview-grid" },
            h("section", { className: "section" },
              h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(Settings2, { size: 14 }), "Config versions")),
              h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" } },
                h("strong", { style: { fontSize: "0.92rem" } }, "Snapshots"),
                h("button", { className: "clear-button", type: "button", onClick: openVersionSaveDialog }, "Save current as new"),
              ),
              // Task 247 (user imgs 5120/5121): the three long help paragraphs
              // collapsed into a one-line expander — the SAME treatment the
              // formatter editor's syntax paragraph got in Task 230 ("Template
              // syntax help") — so the Snapshots card opens clean on mobile
              // and the guidance stays available on demand. Text kept
              // verbatim; only the placement is collapsed.
              h("details", { style: { margin: "0 0 10px", color: "var(--subtle)", fontSize: "0.78rem" } },
                h("summary", { style: { cursor: "pointer", color: "var(--muted)", fontSize: "0.78rem", userSelect: "none" } }, "How config versions work"),
                h("span", { style: { display: "block", marginTop: "6px", lineHeight: 1.5 } },
                  h("p", { style: { margin: "0 0 10px", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Each version is a full named snapshot — options, sources and formats. Activating applies every saved setting back into the editor as the current draft, and while a version is activated every save targets THAT version only (the button says Save into \"<label>\") — your main configuration is never changed by a version edit. Deactivate on the activated card returns the editor to your main configuration. Change settings while a version is activated and Save this change appears on its card to store them into it. Copy link and Install hand out each version's OWN install URL — every version installs as a separate addon running that version's saved settings, side by side with your main PhoeniX addon. The gear button on any of them opens THIS dashboard with your main UUID login and activates that version's config automatically. The In app badge marks the versions your Stremio/Nuvio app used recently (within ~2 days) — it fades a couple of days after an addon is removed. Delete, Rename and Save as new update the server immediately, no Save press needed."),
                  h("p", { style: { margin: "0 0 10px", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Important when reinstalling: after you REMOVE an addon inside Stremio/Nuvio, force-close the app (swipe it away from recent apps) before re-adding the link — the app can otherwise keep showing the old addon's stored manifest and cached stream results without ever asking this server, which looks exactly like \"my changes don't apply\". Copy the link FRESH from this page every time (Nuvio rejects edited or stale URLs), and paste it exactly as copied. The connection line on each card tells you whether your APP (not just this dashboard) actually reached the server through that version's URL — and what the server served it. The Diagnose link opens that version's stream diagnostic — its sourceCount is the exact number of sources THIS version's addon serves from the server."),
                  // Task 239: addons installed before the 1.8.4 update carry an
                  // older manifest whose gear URL has no version identity — a
                  // one-time Update in the app refreshes it.
                  h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Addon installed earlier and its gear lands on your main config instead of this version's? Press Update on that addon in Stremio/Nuvio once (PhoeniX 1.8.4) — the refreshed install carries the version identity, so the gear always opens and activates its own version. Until then, Activate below opens the same settings manually."),
                ),
              ),
              versionError ? h("div", { className: "auth-error", role: "alert" }, versionError) : null,
              // Task 232: what the version gear deep link did, in one line.
              versionNote ? h("p", { style: { margin: "0 0 8px", color: "var(--success)", fontSize: "0.8rem", lineHeight: 1.5 } }, versionNote.text) : null,
              localVersions.length === 0
                ? h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.82rem" } }, "No saved versions yet.")
                // Task 132: saved order preserved — newly saved versions are
                // added AFTER the existing ones (bottom), never on top.
                : localVersions.map((version) => {
                    // Task 232: In app badge — this version's addon install URL
                    // was recently used by the player (manifest fetch / stream
                    // call), so it is installed in the user's Stremio/Nuvio.
                    const seenAt = Number((installHints && (installHints.versions ? installHints.versions[version.id] : installHints[version.id])) || 0);
                    const inApp = seenAt > 0 && (Date.now() - seenAt < INSTALL_HINT_FRESH_MS);
                    // Task 234: show WHAT the version runs — the number of
                    // sources its saved snapshot turns ON. This is the exact
                    // number the version's addon (and its gear auto-activation)
                    // serves, so an "anime-only" version holding 70+ sources is
                    // visible at a glance instead of only through its streams.
                    const versionSourceCount = Object.entries(version.config || {})
                      .filter(([k, v]) => k.startsWith("source_") && (v === "on" || v === true)).length;
                    return h("div", { key: version.id, style: { display: "grid", gap: "8px", padding: "10px 12px", borderRadius: "10px", border: activatedVersionId === version.id ? "1px solid var(--success)" : "1px solid var(--line)", background: "var(--surface-2)", marginBottom: "8px" } },
                      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } },
                        h("div", { style: { display: "flex", alignItems: "center", gap: "6px", minWidth: 0 } },
                          h("strong", { style: { fontSize: "0.88rem" } }, version.label),
                          inApp ? h("span", { title: "Installed in your app — Stremio/Nuvio used this version's own install URL within the last ~2 days (detected from its addon traffic). The badge fades a couple of days after the addon is removed or goes idle.", style: { fontSize: "0.62rem", fontWeight: 700, color: "var(--success)", border: "1px solid var(--success)", borderRadius: "999px", padding: "1px 7px", lineHeight: 1.5, whiteSpace: "nowrap", flexShrink: 0 } }, "In app") : null,
                        ),
                        h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 } },
                          h("span", { title: "Sources this version's saved settings turn ON — the same set its addon serves and its gear button activates.", style: { fontSize: "0.68rem", fontWeight: 600, color: "var(--muted)", background: "var(--surface-3, rgba(127,127,127,0.14))", borderRadius: "999px", padding: "1px 8px", lineHeight: 1.6, whiteSpace: "nowrap" } }, `${versionSourceCount} source${versionSourceCount === 1 ? "" : "s"}`),
                          h("span", { style: { fontSize: "0.72rem", color: "var(--muted)" } }, version.createdAt ? new Date(version.createdAt).toLocaleDateString() : ""),
                        ),
                      ),
                      // Task 402: the Task-244 request trace is REMOVED (owner
                      // order — install activity is gone end to end), so the
                      // trace-aware connection text is gone with it. The card
                      // keeps the Task-232 install-hint line (when the app last
                      // used this version's URL) plus the Diagnose pill.
                      accountRef.current?.uuid
                        ? h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" } },
                            (() => {
                              const fmtAgo = (ts) => {
                                const mins = Math.max(1, Math.round((Date.now() - ts) / 60000));
                                return mins < 60 ? `${mins} min${mins === 1 ? "" : "s"} ago` : mins < 60 * 48 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / (60 * 24))} d ago`;
                              };
                              const text = seenAt > 0
                                ? `App last connected ${fmtAgo(seenAt)} — if its streams look wrong, remove the addon, force-close the app, then re-add with Copy link`
                                : "No connection from your app yet — after installing, remove + re-add once if streams look wrong (force-close the app first)";
                              return h("span", { style: { fontSize: "0.68rem", lineHeight: 1.5, color: inApp ? "var(--muted)" : "#b45309", fontWeight: inApp ? 400 : 600 } }, text);
                            })(),
                            h("a", { href: withFreshness(new URL(`/stremio/${accountRef.current.uuid}-${version.id}/debug/stream?type=movie&id=tt1375666`, window.location.origin).href), target: "_blank", rel: "noreferrer", title: "Open this version's stream diagnostic — the JSON's sourceCount is what THIS version's addon really serves", style: { fontSize: "0.68rem", fontWeight: 700, color: "var(--accent, #60a5fa)", textDecoration: "none", border: "1px solid var(--line)", borderRadius: "999px", padding: "1px 8px", whiteSpace: "nowrap" } }, "Diagnose"),
                          )
                        : null,
                      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
                        h("button", { className: "clear-button", type: "button", title: accountRef.current?.uuid ? new URL(`/stremio/${accountRef.current.uuid}-${version.id}/manifest.json`, window.location.origin).href : "Embedded-config install link", onClick: () => copyVersionLink(version.id) }, copiedVersion === version.id ? "Copied ✓" : "Copy link"),
                        h("button", { className: "clear-button", type: "button", onClick: () => installVersionLink(version.id) }, "Install"),
                        h("button", { className: "clear-button", type: "button", style: activatedVersionId === version.id ? { color: "var(--success)", fontWeight: 700 } : null, onClick: () => activateVersion(version.id) }, activatedVersionId === version.id ? "Activated ✓" : "Activate"),
                        // Task 240: the explicit way back to the main config —
                        // an activated card must never trap the user in the
                        // version's targeting.
                        activatedVersionId === version.id
                          ? h("button", { className: "clear-button", type: "button", title: "Stop editing this version — the editor returns to your main configuration. The version keeps serving its own saved settings.", onClick: () => deactivateVersion() }, "Deactivate")
                          : null,
                        // Task 132: "Save this change" lives ONLY on the
                        // activated card, and only while its snapshot differs
                        // from the live settings (plus a short Saved ✓ flash).
                        // Task 230 (user order): "Save this change" appears
                        // only when the USER changed settings this session
                        // (configDirty) AND the live settings differ from the
                        // version's snapshot — pre-existing drift between an
                        // old snapshot and the saved configuration must not
                        // light the button on every login. Task 236: nor on a
                        // login-RESTORED marker whose draft is the main
                        // config — pressing it would push the main draft
                        // into the version (the reset-to-default class).
                        activatedVersionId === version.id && versionFollowArmed && ((configDirty && activatedVersionDirty) || savedVersionFlash === version.id)
                          ? h("button", { className: "clear-button", type: "button", style: { color: savedVersionFlash === version.id ? "var(--success)" : "var(--text)", fontWeight: 700 }, onClick: () => saveChangesToVersion(version.id) }, savedVersionFlash === version.id ? "Saved ✓" : "Save this change")
                          : null,
                        h("button", { className: "clear-button", type: "button", onClick: () => openVersionRenameDialog(version.id) }, "Rename"),
                        h("button", { className: "clear-button", type: "button", style: { color: "var(--danger)" }, onClick: () => requestDeleteVersion(version.id) }, "Delete"),
                      ),
                    );
                  }),
            ),
            // ── Task 237: Import & Export — sits in the Account tab ABOVE the
            // Session section (user order). aiometadata-parity: Export card
            // (include/exclude API keys) + Import card (file + Configuration
            // URL), same working semantics as the reference engine.
            h("section", { className: "section" },
              h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(Upload, { size: 14 }), "Import & Export")),
              h("div", { style: { display: "grid", gap: "10px" } },
                h("div", { style: { display: "grid", gap: "8px", padding: "10px 12px", borderRadius: "10px", border: "1px solid var(--line)", background: "var(--surface-2)" } },
                  h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } }, h(Download, { size: 15 }), h("strong", { style: { fontSize: "0.92rem" } }, "Export configuration")),
                  h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Downloads every setting, saved format, config version and the activated marker as one JSON file — a full backup you can import on any device."),
                  h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
                    h("button", { type: "button", className: `toggle-switch${impexExcludeApiKeys ? " is-on" : ""}`, role: "switch", "aria-checked": impexExcludeApiKeys, "aria-label": "Exclude API keys from export", onClick: () => setImpexExcludeApiKeys((v) => !v) }),
                    h("span", { style: { display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "0.85rem", color: "var(--text)" } }, h(ShieldIcon, { size: 14 }), "Exclude API keys from export"),
                  ),
                  h("p", { style: { margin: 0, display: "flex", gap: "6px", alignItems: "flex-start", color: "var(--subtle)", fontSize: "0.76rem", lineHeight: 1.5 } },
                    impexExcludeApiKeys
                      ? h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "flex-start", color: "#d9a03f" } }, h(AlertTriangleIcon, { size: 13, style: { flex: "none", marginTop: "2px" } }), "API keys will be excluded for security. You'll need to re-enter them after import.")
                      : h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "flex-start", color: "var(--accent)" } }, h(FileTextIcon, { size: 13, style: { flex: "none", marginTop: "2px" } }), "Full configuration including API keys will be exported.")),
                  h("button", { className: "button primary", type: "button", onClick: exportConfigurationFile, disabled: impexExporting, style: { width: "100%", justifyContent: "center" } },
                    h(Download, { size: 15 }), impexExporting ? "Exporting…" : "Export configuration"),
                ),
                h("div", { style: { display: "grid", gap: "8px", padding: "10px 12px", borderRadius: "10px", border: "1px solid var(--line)", background: "var(--surface-2)" } },
                  h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } }, h(Upload, { size: 15 }), h("strong", { style: { fontSize: "0.92rem" } }, "Import configuration")),
                  h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "This replaces the current draft — settings, formats, timeouts, subtitles and config versions are all applied. The server copy only changes after you press Save Configuration."),
                  h("p", { style: { margin: 0, display: "flex", gap: "6px", alignItems: "flex-start", color: "#d9a03f", fontSize: "0.76rem", lineHeight: 1.5 } }, h(AlertTriangleIcon, { size: 13, style: { flex: "none", marginTop: "2px" } }), "Make sure to export a backup first — importing overwrites the draft."),
                  h("button", { className: "button", type: "button", onClick: importConfigurationFile, disabled: impexImporting, style: { width: "100%", justifyContent: "center" } },
                    h(Upload, { size: 15 }), impexImporting ? "Importing…" : "Import File"),
                  // Task 346: the import file input lives in the DOM — a
                  // detached input's change event is unreliable on iOS
                  // (first selection silently dropped).
                  h("input", { ref: impexImportFileRef, type: "file", accept: ".json,application/json", style: { display: "none" }, "aria-hidden": "true", onChange: handleImpexImportFileChange }),
                  h("div", { style: { display: "flex", alignItems: "center", gap: "10px", margin: "2px 0" } },
                    h("span", { style: { flex: 1, height: "1px", background: "var(--line)" } }),
                    h("span", { style: { color: "var(--subtle)", fontSize: "0.72rem" } }, "or from a link"),
                    h("span", { style: { flex: 1, height: "1px", background: "var(--line)" } })),
                  h("label", { htmlFor: "impex-url-input", style: { display: "flex", alignItems: "center", gap: "5px", fontSize: "0.82rem", fontWeight: 600, color: "var(--text)" } }, h(LinkIcon, { size: 13 }), "Configuration URL"),
                  h("div", { style: { display: "flex", gap: "8px" } },
                    h("input", { id: "impex-url-input", type: "url", inputMode: "url", value: impexUrl, onChange: (e) => setImpexUrl(e.target.value), placeholder: "https://example.com/phoenix-config.json", disabled: impexImporting, onKeyDown: (e) => { if (e.key === "Enter" && impexUrl.trim()) { e.preventDefault(); void importConfigurationFromUrl(); } }, "aria-label": "Configuration URL", style: { ...inputModalStyle, flex: 1 } }),
                    h("button", { className: "button", type: "button", onClick: () => void importConfigurationFromUrl(), disabled: impexImporting || !impexUrl.trim(), style: { flex: "none" } }, impexImporting ? "…" : "Fetch"),
                  ),
                  h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.72rem", lineHeight: 1.5 } }, "Point this at a hosted export — a raw file link, a paste of the exported JSON, or your own addon URL (/stremio/<uuid>/manifest.json or its install URL). Only the person you got the link from can see what it holds, so treat it the way you would treat a config file someone sent you."),
                ),
                impexMsg ? h("p", { role: "status", style: { margin: 0, color: impexMsg.ok ? "var(--success)" : "var(--danger)", fontSize: "0.8rem", lineHeight: 1.5 } }, impexMsg.text) : null,
              ),
            ),
          ),
          // Task 402: the Task-400 Install-activity panel is GONE (owner order —
          // "remove this install activity completely from our files and codes").
          // Nothing below renders request traces; the Task-388 order (Security
          // Email above Danger Zone) is untouched.
          h("div", { className: "overview-grid", style: { marginTop: "16px" } },
            // ── Task 285 r14: Security Email — the account-settings field the
            // user ordered ("add a small Security Email field to the account
            // settings area"). Signed-in users only. Shows the CURRENT stored
            // value (the login response echoes it), lets them correct it, and
            // an empty save REMOVES it (helper text is honest about the
            // consequence: without it the Forgot-password email check cannot
            // verify this account).
            // Task 388: the user reordered the Account tab — Security Email
            // ABOVE the Danger Zone ("move danger zone to below of security
            // email. Keep security email on above of danger zone").
            accountRef.current?.uuid ? h("section", { className: "section" },
              h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(ShieldIcon, { size: 14 }), "Security Email")),
              h("div", { style: { display: "grid", gap: "8px" } },
                h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } },
                  h("span", { style: { fontSize: "0.85rem", color: "var(--muted)" } }, "On file"),
                  h("strong", { style: { fontSize: "0.85rem", color: securityEmail ? "var(--text)" : "#d9a03f" } }, securityEmail ? securityEmail : "Not set"),
                ),
                h("label", { htmlFor: "security-email-input", style: { fontSize: "0.82rem", fontWeight: 600, color: "var(--text)" } }, "Security email address"),
                h("input", { id: "security-email-input", type: "email", inputMode: "email", value: securityEmailDraft, onChange: (e) => { setSecurityEmailDraft(e.target.value); setSecurityEmailMsg(null); }, placeholder: securityEmail ? securityEmail : "you@example.com", autoComplete: "email", spellCheck: false, autoCapitalize: "none", "aria-label": "Security email address", onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); void saveSecurityEmail(); } }, style: { width: "100%" } }),
                h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.76rem", lineHeight: 1.5 } }, "Used to verify who you are in the Forgot Password dialog — reset asks for this exact address, no password. Leave empty and press Save to remove it (a removed email cannot reset the password by email)."),
                h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
                  h("button", { className: "button", type: "button", disabled: securityEmailBusy || securityEmailDraft.trim().toLowerCase() === String(securityEmail || "").toLowerCase(), onClick: () => void saveSecurityEmail() }, securityEmailBusy ? "Saving…" : securityEmailDraft.trim().toLowerCase() === String(securityEmail || "").toLowerCase() ? "Saved" : (securityEmailDraft.trim() ? "Save email" : "Remove email")),
                ),
                securityEmailMsg ? h("p", { role: "status", style: { margin: 0, color: securityEmailMsg.ok ? "var(--success)" : "var(--danger)", fontSize: "0.8rem", lineHeight: 1.5 } }, securityEmailMsg.text) : null,
              ),
            ) : null,
            // Task 457: the Addon access card is retired (protection removed —
            // the owner's sync gate: main addon AND every config version must
            // keep working; protected mode dead-ended version installs).
            // ── Task 237: Danger Zone — red warning styling; Reset for EVERY
            // user (fresh + signed-in), Permanently delete ONLY for signed-in
            // users (both confirm-gated, Task 216 button order).
            // Task 388: rendered BELOW the Security Email section (user order).
            h("section", { className: "section", style: { borderColor: "color-mix(in srgb, var(--danger) 45%, var(--line))" } },
              h("div", { className: "section-header" }, h("h3", { className: "section-title", style: { color: "var(--danger)" } }, h(AlertTriangleIcon, { size: 14 }), "Danger Zone")),
              h("p", { style: { margin: "0 0 10px", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Destructive actions live here. Every one of them asks before it runs."),
              h("div", { style: { display: "grid", gap: "8px" } },
                h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", padding: "10px 12px", borderRadius: "10px", border: "1px solid color-mix(in srgb, var(--danger) 30%, var(--line))", background: "var(--surface-2)" } },
                  h("div", { style: { display: "grid", gap: "4px" } },
                    h("strong", { style: { fontSize: "0.9rem" } }, "Reset to defaults"),
                    h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.76rem", lineHeight: 1.5 } }, "Returns every setting, saved format and config version on this page to the defaults. Nothing on the server changes unless you press Save Configuration afterwards — your saved configuration can always be loaded again.")),
                  h("button", { className: "clear-button", type: "button", style: { flex: "none", color: "var(--danger)", border: "1px solid color-mix(in srgb, var(--danger) 40%, transparent)", borderRadius: "8px", padding: "6px 12px" }, onClick: requestResetConfiguration }, "Reset"),
                ),
                // Task 401: the install-URL regenerate row is GONE (owner
                // order) — the Danger Zone is Reset + Delete only.
                accountRef.current?.uuid ? h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", padding: "10px 12px", borderRadius: "10px", border: "1px solid color-mix(in srgb, var(--danger) 45%, var(--line))", background: "color-mix(in srgb, var(--danger) 6%, var(--surface-2))" } },
                  h("div", { style: { display: "grid", gap: "4px" } },
                    h("strong", { style: { fontSize: "0.9rem", color: "var(--danger)" } }, "Permanently delete account"),
                    h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.76rem", lineHeight: 1.5 } }, "Removes your account, your saved configuration and every config version from the server — installs using this UUID stop working. This cannot be undone.")),
                  h("button", { className: "clear-button", type: "button", style: { flex: "none", display: "inline-flex", alignItems: "center", gap: "5px", background: "var(--danger)", color: "#fff", border: "1px solid var(--danger)", borderRadius: "8px", padding: "6px 12px" }, onClick: requestDeleteAccount, disabled: deletingAccount }, h(TrashIcon, { size: 13 }), deletingAccount ? "Deleting…" : "Delete account"),
                ) : null,
              ),
            ),
            h("section", { className: "section" },
              h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(Gauge, { size: 14 }), "Session")),
              h("div", { style: { display: "grid", gap: "8px", fontSize: "0.88rem", color: "var(--muted)" } },
                h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Status"), // Task 215 (part 3): signed-in state is COLOR-CODED (user order) — green
                  // when an account session is active, red when not signed in.
                  h("strong", { style: { color: accountRef.current?.uuid ? "var(--success)" : "var(--danger)" } }, accountRef.current?.uuid ? "Signed in" : "Draft (not saved)")),
                h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Storage"), h("strong", { style: { color: "var(--text)" } }, accountRef.current?.uuid ? "Server" : "Not saved")),
              ),
              h("p", { style: { margin: "12px 0 0", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, accountRef.current?.uuid
                ? "Your edits stay on this page until you press Save Configuration — only then do they update the saved configuration on the server and reach every device using this UUID."
                : "Nothing is saved while you configure — edits stay on this page. Press Save Configuration to store the configuration on the server under a fresh UUID; until then the browser keeps no copy."),
            ),
            // Task 351 (user: "remove this server storage option completely from
            // the account section"): the Task-326 Server-storage card (db readout
            // + Run VACUUM) is GONE — the readout lived on /api/status's db block
            // and the on-demand maintenance pass ran /api/storage/maintenance;
            // both client card and server endpoint are removed. Storage upkeep
            // continues automatically at boot and on the 30-minute sweeps.
          ),
        ) : null,

        // Task 101: delete confirmation — deleting a saved template always
        // asks first, so a mistapped ✕ can never wipe it.
        deleteConfirm ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) setDeleteConfirm(null); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "delete-modal-title", style: { maxWidth: "400px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "delete-modal-title", className: "install-modal-title" }, "Delete template?"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => setDeleteConfirm(null) }, "Cancel"),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px" } }, `"${deleteConfirm.label}" will be removed from your saved templates. This cannot be undone.`),
            ),
            h("div", { className: "install-modal-actions" },
              // Task 216 (user order): the PROCEED action always comes first —
              // top row on mobile stacks, Cancel renders last (bottom).
              h("button", { className: "button primary", type: "button", style: { background: "var(--danger)", color: "#fff" }, onClick: confirmDeleteTemplate }, "Delete"),
              h("button", { className: "button", type: "button", onClick: () => setDeleteConfirm(null) }, "Cancel"),
            ),
          ),
        ) : null,
        // Task 107: Save beside Export JSON opens this naming dialog. The
        // confirmed format is stored in the saved library, applied to the
        // editor + addon config, and shown selected in the Saved tab.
        // Task 108: the same dialog doubles as Rename when opened from a
        // saved chip's ✎ button (title, copy and confirm label switch).
        saveDialogOpen ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) setSaveDialogOpen(false); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "save-modal-title", style: { maxWidth: "440px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "save-modal-title", className: "install-modal-title" }, renameDialogId ? "Rename this format" : "Save this format"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => setSaveDialogOpen(false) }, "Cancel"),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px" } }, renameDialogId
                ? "Give this saved format a new name — its templates stay exactly as they are."
                : "Name your custom formatter — it will be saved to your Saved formats and applied to your addon."),
              h("input", { ref: saveDialogInputRef, autoFocus: true, value: saveDialogName, onChange: (e) => { setSaveDialogName(e.target.value); setSaveDialogError(""); }, onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); confirmSaveDialog(); } if (e.key === "Escape") setSaveDialogOpen(false); }, placeholder: "e.g. My Torrentio look", "aria-label": "Format name", style: inputModalStyle }),
              saveDialogError ? h("p", { style: { margin: "8px 0 0", color: "var(--danger)", fontSize: "0.8rem" } }, saveDialogError) : null,
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", onClick: confirmSaveDialog }, renameDialogId ? "Rename" : "Save format"),
              h("button", { className: "button", type: "button", onClick: () => setSaveDialogOpen(false) }, "Cancel"),
            ),
          ),
        ) : null,
        // Task 130: config versions get the same naming dialog UX — Save
        // current as new asks for a name; Rename prefills and relabels.
        versionDialogOpen ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) setVersionDialogOpen(false); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "version-modal-title", style: { maxWidth: "440px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "version-modal-title", className: "install-modal-title" }, versionRenameId ? "Rename this version" : "Name this version"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => setVersionDialogOpen(false) }, "Cancel"),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px" } }, versionRenameId
                ? "Give this saved version a new name — its stored configuration stays exactly as it is."
                : "The current configuration — every option, source and format — is saved as one named version."),
              h("input", { ref: versionDialogInputRef, autoFocus: true, value: versionDialogName, onChange: (e) => { setVersionDialogName(e.target.value); setVersionDialogError(""); }, onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); confirmVersionSaveDialog(); } if (e.key === "Escape") setVersionDialogOpen(false); }, placeholder: "e.g. Anime setup", "aria-label": "Version name", style: inputModalStyle }),
              versionDialogError ? h("p", { style: { margin: "8px 0 0", color: "var(--danger)", fontSize: "0.8rem" } }, versionDialogError) : null,
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", onClick: confirmVersionSaveDialog }, versionRenameId ? "Rename" : "Save version"),
              h("button", { className: "button", type: "button", onClick: () => setVersionDialogOpen(false) }, "Cancel"),
            ),
          ),
        ) : null,
        // Task 130: deleting a saved version always asks first — a mistapped
        // Delete can never wipe a snapshot (same rule as saved templates).
        versionDeleteConfirm ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) setVersionDeleteConfirm(null); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "version-delete-modal-title", style: { maxWidth: "400px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "version-delete-modal-title", className: "install-modal-title" }, "Delete version?"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => setVersionDeleteConfirm(null) }, "Cancel"),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px" } }, `"${versionDeleteConfirm.label}" will be removed from your saved versions. This cannot be undone.`),
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", style: { background: "var(--danger)", color: "#fff" }, onClick: confirmDeleteVersion }, "Delete"),
              h("button", { className: "button", type: "button", onClick: () => setVersionDeleteConfirm(null) }, "Cancel"),
            ),
          ),
        ) : null,

        // ── Task 237: Danger Zone dialogs (Reset + Permanently delete) ──
        // Reset confirmation — every user. Proceed FIRST / Cancel LAST (Task 216).
        resetConfirmOpen ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) setResetConfirmOpen(false); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "reset-modal-title", style: { maxWidth: "420px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "reset-modal-title", className: "install-modal-title", style: { display: "flex", alignItems: "center", gap: "8px" } }, h(AlertTriangleIcon, { size: 18, style: { color: "var(--danger)" } }), "Reset configuration?"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => setResetConfirmOpen(false) }, "Cancel"),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px" } }, "Every setting, saved format and config version on this page returns to the default configuration.\n\nNothing on the server changes unless you press Save Configuration afterwards — a saved configuration can always be loaded again. This step cannot be undone for unsaved edits."),
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", style: { background: "var(--danger)", color: "#fff" }, onClick: confirmResetConfiguration }, "Reset to defaults"),
              h("button", { className: "button", type: "button", onClick: () => setResetConfirmOpen(false) }, "Cancel"),
            ),
          ),
        ) : null,
        // Delete password step — the irreversible action re-verifies the
        // account password (and the addon password when the deployment sets
        // one) before the final warning shows.
        deletePwOpen ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) setDeletePwOpen(false); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "delete-pw-modal-title", style: { maxWidth: "440px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "delete-pw-modal-title", className: "install-modal-title", style: { display: "flex", alignItems: "center", gap: "8px" } }, h(KeyIcon, { size: 17, style: { color: "var(--danger)" } }), "Confirm password"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => setDeletePwOpen(false) }, "Cancel"),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px" } }, "Enter your password to confirm the deletion of your account and all associated data."),
              h("div", { style: { position: "relative", marginBottom: requiresAddonPassword ? "10px" : "0" } },
                h("input", { id: "delete-pw-input", type: deletePwShow ? "text" : "password", value: deletePw, onChange: (e) => setDeletePw(e.target.value), placeholder: "Enter your password", "aria-label": "Password", autoFocus: true, onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); confirmDeletePassword(); } }, style: { ...inputModalStyle, paddingRight: "40px" } }),
                h("button", { type: "button", className: "clear-button", "aria-label": deletePwShow ? "Hide password" : "Show password", onClick: () => setDeletePwShow((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)" } }, deletePwShow ? h(EyeOffIcon, { size: 15 }) : h(EyeIcon, { size: 15 })),
              ),
              requiresAddonPassword ? h("input", { id: "delete-addon-pw-input", type: "password", value: deleteAddonPw, onChange: (e) => setDeleteAddonPw(e.target.value), placeholder: "Enter the addon password", "aria-label": "Addon Password", onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); confirmDeletePassword(); } }, style: inputModalStyle }) : null,
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", style: { background: "var(--danger)", color: "#fff" }, onClick: confirmDeletePassword, disabled: !deletePw.trim() || (requiresAddonPassword && !deleteAddonPw.trim()) }, "Confirm password"),
              h("button", { className: "button", type: "button", onClick: () => setDeletePwOpen(false) }, "Cancel"),
            ),
          ),
        ) : null,
        // Delete FINAL warning — red, explicit, cannot-be-undone copy.
        deleteFinalOpen ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget && !deletingAccount) setDeleteFinalOpen(false); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "delete-final-modal-title", style: { maxWidth: "460px", borderColor: "var(--danger)" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "delete-final-modal-title", className: "install-modal-title", style: { display: "flex", alignItems: "center", gap: "8px", color: "var(--danger)" } }, h(AlertTriangleIcon, { size: 18 }), "WARNING — delete everything?"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => { if (!deletingAccount) setDeleteFinalOpen(false); } }, "Cancel"),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px", color: "var(--danger)", fontWeight: 600, whiteSpace: "pre-line" } }, "⚠️ This will permanently delete ALL your data:\n\n• Your user account\n• Your saved configuration\n• Every config version\n• All associated data\n\nThis action CANNOT be undone. Are you absolutely sure?"),
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", style: { background: "var(--danger)", color: "#fff" }, onClick: confirmDeleteAccountFinal, disabled: deletingAccount }, h(TrashIcon, { size: 14 }), deletingAccount ? "Deleting…" : "Delete all data"),
              h("button", { className: "button", type: "button", onClick: () => setDeleteFinalOpen(false), disabled: deletingAccount }, "Cancel"),
            ),
          ),
        ) : null,

        // ── Task 194: Create Password dialog (same-to-same with the reference) ──
        // Opens from Save Configuration when no session is open; the server
        // mints a BRAND-NEW uuid for this configuration on submit.
        pwDialogOpen ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget && !savingCfg) setPwDialogOpen(false); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "pw-modal-title", style: { maxWidth: "460px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "pw-modal-title", className: "install-modal-title" }, "Create Password"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => { if (!savingCfg) setPwDialogOpen(false); }, "aria-label": "Close" }, h(XIcon, { size: 16 })),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "14px", textAlign: "center" } },
                "Create a password to protect your configuration. You'll need this password to access your configuration later."),
              h("div", { style: { display: "grid", gap: "4px" } },
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, htmlFor: "pw1-input" }, "Password"),
                h("div", { style: { position: "relative" } },
                  h("input", { id: "pw1-input", autoFocus: true, type: pw1Show ? "text" : "password", value: pw1, onChange: (e) => setPw1(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); createConfiguration(); } if (e.key === "Escape") setPwDialogOpen(false); }, placeholder: "Enter your password", "aria-label": "Password", autoComplete: "new-password", style: { ...inputModalStyle, paddingRight: "40px" } }),
                  h("button", { type: "button", "aria-label": pw1Show ? "Hide password" : "Show password", onClick: () => setPw1Show((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: "4px" } }, pw1Show ? h(EyeOffIcon, { size: 16 }) : h(EyeIcon, { size: 16 })),
                ),
                h("p", { style: { margin: "0 0 10px", color: "var(--muted)", fontSize: "0.78rem" } }, "Password must be at least 6 characters long."),
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, htmlFor: "pw2-input" }, "Confirm Password"),
                h("div", { style: { position: "relative" } },
                  h("input", { id: "pw2-input", type: pw2Show ? "text" : "password", value: pw2, onChange: (e) => setPw2(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); createConfiguration(); } if (e.key === "Escape") setPwDialogOpen(false); }, placeholder: "Confirm your password", "aria-label": "Confirm Password", autoComplete: "new-password", style: { ...inputModalStyle, paddingRight: "40px" } }),
                  h("button", { type: "button", "aria-label": pw2Show ? "Hide password" : "Show password", onClick: () => setPw2Show((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: "4px" } }, pw2Show ? h(EyeOffIcon, { size: 16 }) : h(EyeIcon, { size: 16 })),
                ),
                h("p", { style: { margin: 0, color: "var(--muted)", fontSize: "0.78rem" } }, "Must match the password above and be at least 6 characters."),
                // Task 285 r13: OPTIONAL security email — the user's order
                // verbatim: "add box for Email Address below of confirm
                // password" + "don't make it required add as optional. Give
                // warning if not added then can't reset the password." So the
                // box is skippable, and the amber warning shows whenever it
                // is left empty (it disappears the moment an email is typed).
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600, marginTop: "10px" }, htmlFor: "pw-email-input" }, "Email Address (optional)"),
                h("input", { id: "pw-email-input", type: "email", value: pwEmail, onChange: (e) => setPwEmail(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); createConfiguration(); } if (e.key === "Escape") setPwDialogOpen(false); }, placeholder: "you@example.com", "aria-label": "Email Address (optional)", autoComplete: "email", spellCheck: false, autoCapitalize: "none", style: inputModalStyle }),
                pwEmail.trim()
                  ? h("p", { style: { margin: 0, color: "var(--muted)", fontSize: "0.78rem" } }, "Used only to verify a password reset — never for anything else.")
                  : h("p", { style: { margin: 0, color: "var(--warn, #d97706)", fontSize: "0.78rem" } }, "Warning: if you skip this and later forget your password, it cannot be reset — you would lose access to this configuration."),
                requiresAddonPassword ? h("div", { style: { display: "grid", gap: "4px", marginTop: "10px" } },
                  h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, htmlFor: "pw-addon-input" }, "Addon Password"),
                  h("input", { id: "pw-addon-input", type: "password", value: accountAddonPassword, onChange: (e) => setAccountAddonPassword(e.target.value), placeholder: "Enter the addon password", "aria-label": "Addon Password", onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); createConfiguration(); } }, style: inputModalStyle }),
                  h("p", { style: { margin: 0, color: "var(--muted)", fontSize: "0.78rem" } }, "Required by the addon administrator."),
                ) : null,
              ),
            ),
            h("div", { className: "install-modal-actions" },
              // Task 216 (user order): save FIRST, cancel last — first uuid
              // creation lands the primary action at the top of the box.
              h("button", { className: "button primary", type: "button", disabled: savingCfg || pw1.length < 6 || pw1 !== pw2, onClick: createConfiguration }, savingCfg ? "Saving…" : "Save Configuration"),
              h("button", { className: "button", type: "button", disabled: savingCfg, onClick: () => setPwDialogOpen(false) }, "Cancel"),
            ),
          ),
        ) : null,

        // ── Task 194: Load Saved Configuration dialog (same-to-same with the
        // reference header's Log in dialog) — manual login with a previously
        // generated UUID + password. Opened by the topbar button (empty) and
        // by the in-panel Load Configuration button (UUID prefilled).
        loginOpen ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget && !loadingCfg) setLoginOpen(false); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "login-modal-title", style: { maxWidth: "460px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "login-modal-title", className: "install-modal-title" }, "Load Saved Configuration"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => { if (!loadingCfg) setLoginOpen(false); }, "aria-label": "Close" }, h(XIcon, { size: 16 })),
            ),
            h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "14px", textAlign: "center" } },
                requiresAddonPassword
                  ? "Enter your UUID and password and addon password to load your saved configuration."
                  : "Enter your UUID and password to load your saved configuration."),
              // Task 285 r15 (user order): the reload-resume prompt renders the
              // SAME plain login dialog as the manual one — the r14
              // "Welcome back —…" hint paragraph is REMOVED ("no unwanted
              // texts and speeches"). The prefilled UUID + focused password
              // field carry the context on their own.
              h("div", { style: { display: "grid", gap: "4px" } },
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, htmlFor: "login-uuid-input" }, "UUID"),
                // Task 195: when opened from an installed addon's Configure deep
                // link the UUID is the install's own — locked (grayed) exactly
                // like the reference dialog; focus goes to the password field.
                h("input", { id: "login-uuid-input", autoFocus: !loginUuidLocked, readOnly: loginUuidLocked, type: "text", value: loginUuid, onChange: (e) => setLoginUuid(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); loadConfiguration(); } if (e.key === "Escape") setLoginOpen(false); }, placeholder: "Your UUID", "aria-label": "UUID", autoComplete: "off", spellCheck: false, style: { ...inputModalStyle, ...(loginUuidLocked ? { background: "var(--surface-3)", color: "var(--muted)", cursor: "not-allowed" } : null) } }),
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600, marginTop: "10px" }, htmlFor: "login-pw-input" }, "Password"),
                h("div", { style: { position: "relative" } },
                  h("input", { id: "login-pw-input", autoFocus: loginUuidLocked, type: loginPwShow ? "text" : "password", value: loginPw, onChange: (e) => setLoginPw(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); loadConfiguration(); } if (e.key === "Escape") setLoginOpen(false); }, placeholder: "Your password", "aria-label": "Password", autoComplete: "current-password", style: { ...inputModalStyle, paddingRight: "40px" } }),
                  h("button", { type: "button", "aria-label": loginPwShow ? "Hide password" : "Show password", onClick: () => setLoginPwShow((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: "4px" } }, loginPwShow ? h(EyeOffIcon, { size: 16 }) : h(EyeIcon, { size: 16 })),
                ),
                requiresAddonPassword ? h("div", { style: { display: "grid", gap: "4px", marginTop: "10px" } },
                  h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, htmlFor: "login-addon-input" }, "Addon Password"),
                  h("input", { id: "login-addon-input", type: "password", value: accountAddonPassword, onChange: (e) => setAccountAddonPassword(e.target.value), placeholder: "Enter the addon password", "aria-label": "Addon Password", style: inputModalStyle }),
                  h("p", { style: { margin: 0, color: "var(--muted)", fontSize: "0.78rem" } }, "Required by the addon administrator."),
                ) : null,
                // Task 285 r4: the waking/retrying note MUST be visible in the
                // login dialog — the user's reported flow ("first attempt 502,
                // tried again, logged in") happens right here, and a warn that
                // only rendered on the Overview would leave this dialog silent
                // during the auto-retry.
                accountMsg && (accountMsg.kind === "err" || accountMsg.kind === "warn") ? h("p", { style: { margin: "8px 0 0", color: accountMsg.kind === "err" ? "var(--danger)" : "var(--warn, #d97706)", fontSize: "0.8rem" } }, accountMsg.text) : null,
              ),
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", disabled: loadingCfg || !loginUuid.trim() || !loginPw, onClick: loadConfiguration }, loadingCfg ? "Loading…" : "Load"),
              h("button", { className: "button", type: "button", disabled: loadingCfg, onClick: () => setLoginOpen(false) }, "Cancel"),
            ),
            // Task 285 r12: the addon-URL sign-in (adopt) feature was REMOVED
            // entirely (user order) — the login dialog is UUID +
            // password only again. The recovery path is the safe credential
            // reset below (the deployment owner's CREDENTIAL_RESET_KEY
            // authorizes it), NOT an addon-URL paste.
            h("div", { style: { display: "flex", justifyContent: "center", margin: "10px 20px 16px" } },
              h("button", { type: "button", onClick: openResetDialog, style: { background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: "0.8rem", textDecoration: "underline", padding: "4px" } }, "Forgot password?"),
            ),
          ),
        ) : null,

        // ── Task 285 r13: SAFE CREDENTIAL RESET dialog ("Forgot password?"),
        // TWO-STAGE per the user's spec: stage 1 verifies the account's
        // SECURITY EMAIL (the optional box added at signup below the confirm
        // password — "no password required for email address, just to
        // verify"); stage 2 collects the new password + confirmation
        // ("users can add new password with confirmation password again").
        // A wrong email shows the user's dictated error verbatim: "Email
        // address not verified with your added security email address."
        // Success shows the FRESH install URL — every previously installed
        // addon URL stops authenticating by design (a reset also revokes
        // leaked addon URLs). Accounts WITHOUT a security email can't use
        // this flow (r23: the server answers the SAME unified 403 text for
        // unknown uuid / no-email / mismatch — one failure shape, zero
        // enumeration oracle; the honest no-email note below is static
        // client-side text) — the owner's CREDENTIAL_RESET_KEY path stays
        // available for those.
        resetOpen ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget && !resetBusy) setResetOpen(false); } },
          h("section", { className: "install-modal", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "reset-modal-title", style: { maxWidth: "460px" } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "reset-modal-title", className: "install-modal-title" }, "Reset Password"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => { if (!resetBusy) setResetOpen(false); }, "aria-label": "Close" }, h(XIcon, { size: 16 })),
            ),
            resetResult ? h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px", textAlign: "center" } },
                `Password reset for ${resetResult.uuid}. Sign in with your NEW password — and re-install the addon from the fresh URL below: your previously installed addon URLs no longer work.`),
              resetResult.installUrl ? h("div", { style: { display: "grid", gap: "8px", marginBottom: "14px" } },
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 } }, "Fresh Install URL"),
                h("div", { style: { display: "flex", gap: "8px" } },
                  h("input", { type: "text", readOnly: true, value: resetResult.installUrl, onFocus: (e) => { try { e.target.select(); } catch {} }, style: { ...inputModalStyle, flex: 1, color: "var(--muted)" } }),
                  h("button", { className: "button", type: "button", onClick: copyResetInstallUrl, style: { flexShrink: 0 } }, resetUrlCopied ? "Copied!" : "Copy"),
                ),
              ) : null,
              h("div", { className: "install-modal-actions" },
                h("button", { className: "button primary", type: "button", onClick: backToLoginAfterReset }, "Sign in with the new password"),
                h("button", { className: "button", type: "button", onClick: () => setResetOpen(false) }, "Close"),
              ),
            ) : resetStage === "verify" ? h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px", textAlign: "center" } },
                "Forgot your password? Enter your account UUID and the email address you added when creating it. Your settings are NOT touched — only the password changes, and your old addon install URLs stop working."),
              h("div", { style: { display: "grid", gap: "4px" } },
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, htmlFor: "reset-uuid-input" }, "Account UUID"),
                h("input", { id: "reset-uuid-input", autoFocus: true, type: "text", value: resetUuid, onChange: (e) => setResetUuid(e.target.value), placeholder: "The UUID from your addon URL (after /stremio/)", "aria-label": "Account UUID", spellCheck: false, style: inputModalStyle }),
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600, marginTop: "10px" }, htmlFor: "reset-email-input" }, "Security Email"),
                h("input", { id: "reset-email-input", type: "email", value: resetEmail, onChange: (e) => setResetEmail(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); verifyResetEmail(); } if (e.key === "Escape") setResetOpen(false); }, placeholder: "The email you added at signup", "aria-label": "Security Email", spellCheck: false, autoCapitalize: "none", style: inputModalStyle }),
                h("p", { style: { margin: "4px 0 0", color: "var(--muted)", fontSize: "0.78rem" } }, "No password needed here — the email is only verified against the one on your account. Accounts without a security email cannot reset by email."),
                resetMsg ? h("p", { style: { margin: "8px 0 0", color: resetMsg.kind === "err" ? "var(--danger)" : "var(--warn, #d97706)", fontSize: "0.8rem" } }, resetMsg.text) : null,
              ),
              h("div", { className: "install-modal-actions" },
                h("button", { className: "button primary", type: "button", disabled: resetBusy || !resetUuid.trim() || !resetEmail.trim(), onClick: verifyResetEmail }, resetBusy ? "Verifying…" : "Verify email"),
                h("button", { className: "button", type: "button", disabled: resetBusy, onClick: () => { setResetOpen(false); setLoginOpen(true); } }, "Back to sign in"),
              ),
            ) : h("div", { className: "install-modal-state" },
              h("p", { className: "install-modal-copy", style: { marginBottom: "12px", textAlign: "center" } },
                "Email verified. Now choose your new password — it must be entered twice (confirmation), and then your password is changed. Your settings stay exactly as they are."),
              h("div", { style: { display: "grid", gap: "4px" } },
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, htmlFor: "reset-pw-input" }, "New Password"),
                h("div", { style: { position: "relative" } },
                  h("input", { id: "reset-pw-input", autoFocus: true, type: resetPwShow ? "text" : "password", value: resetPw, onChange: (e) => setResetPw(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); submitCredentialReset(); } if (e.key === "Escape") setResetOpen(false); }, placeholder: "At least 6 characters", "aria-label": "New Password", autoComplete: "new-password", style: { ...inputModalStyle, paddingRight: "40px" } }),
                  h("button", { type: "button", "aria-label": resetPwShow ? "Hide password" : "Show password", onClick: () => setResetPwShow((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: "4px" } }, resetPwShow ? h(EyeOffIcon, { size: 16 }) : h(EyeIcon, { size: 16 })),
                ),
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600, marginTop: "10px" }, htmlFor: "reset-pw2-input" }, "Confirm Password"),
                h("div", { style: { position: "relative" } },
                  h("input", { id: "reset-pw2-input", type: resetPw2Show ? "text" : "password", value: resetPw2, onChange: (e) => setResetPw2(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); submitCredentialReset(); } if (e.key === "Escape") setResetOpen(false); }, placeholder: "Repeat the new password", "aria-label": "Confirm Password", autoComplete: "new-password", style: { ...inputModalStyle, paddingRight: "40px" } }),
                  h("button", { type: "button", "aria-label": resetPw2Show ? "Hide password" : "Show password", onClick: () => setResetPw2Show((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: "4px" } }, resetPw2Show ? h(EyeOffIcon, { size: 16 }) : h(EyeIcon, { size: 16 })),
                ),
                h("p", { style: { margin: "4px 0 0", color: "var(--muted)", fontSize: "0.78rem" } }, `Verifying as ${resetEmail.trim() || "verified email"} — the server checks it again when the reset is applied.`),
                resetMsg ? h("p", { style: { margin: "8px 0 0", color: resetMsg.kind === "err" ? "var(--danger)" : "var(--warn, #d97706)", fontSize: "0.8rem" } }, resetMsg.text) : null,
              ),
              h("div", { className: "install-modal-actions" },
                h("button", { className: "button primary", type: "button", disabled: resetBusy || !resetPw || resetPw.length < 6 || resetPw !== resetPw2, onClick: submitCredentialReset }, resetBusy ? "Resetting…" : "Reset Password"),
                // Task 285 r14 (user order: "remove this change email option just
                // show only rest password option"): the stage-1 escape hatch is
                // GONE — stage 2 shows ONLY the reset action. A wrong email can
                // never reach this stage anyway (stage 1 verifies first and the
                // server re-checks at the reset call).
              ),
            ),
          ),
        ) : null,

        // ── Task 395 (rework of Task 393): TWO SEPARATE footer notices —
        // user order: "Create its own notice for privacy and policy and
        // disclaimer. First show the privacy and policy beside of that add
        // disclaimer option at the bottom footer." The footer's Privacy
        // Policy link opens THIS privacy-only modal ("we don't hold your
        // data" notice); the Disclaimer link beside it opens the
        // disclaimer-only modal below (the same body the consent gate uses —
        // one body component per notice, no drift). Plain dialogs:
        // backdrop-dismiss + ✕ + Close all work (reading is optional).
        noticeOpen === "privacy" ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) setNoticeOpen(null); } },
          h("section", { className: "install-modal legal-notice-modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "privacy-modal-title", style: { maxWidth: "560px" }, onKeyDown: (e) => { if (e.key === "Escape") { e.stopPropagation(); setNoticeOpen(null); } } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "privacy-modal-title", className: "install-modal-title" }, "Privacy Policy"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => setNoticeOpen(null), "aria-label": "Close", autoFocus: true }, h(XIcon, { size: 16 })),
            ),
            h("div", { className: "legal-gate-body" },
              h(PrivacyPolicyBody),
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", onClick: () => setNoticeOpen(null) }, "Close"),
            ),
          ),
        ) : null,
        noticeOpen === "disclaimer" ? h("div", { className: "install-modal-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) setNoticeOpen(null); } },
          h("section", { className: "install-modal legal-notice-modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "disclaimer-modal-title", style: { maxWidth: "560px" }, onKeyDown: (e) => { if (e.key === "Escape") { e.stopPropagation(); setNoticeOpen(null); } } },
            h("div", { className: "install-modal-header" },
              h("h2", { id: "disclaimer-modal-title", className: "install-modal-title" }, "LEGAL DISCLAIMER"),
              h("button", { className: "button ghost install-modal-close", type: "button", onClick: () => setNoticeOpen(null), "aria-label": "Close", autoFocus: true }, h(XIcon, { size: 16 })),
            ),
            h("div", { className: "legal-gate-body" },
              h(LegalDisclaimerBody),
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button primary", type: "button", onClick: () => setNoticeOpen(null) }, "Close"),
            ),
          ),
        ) : null,
      ),
      // ── Task 471: PERSISTENT STATUS EMBED HOST (sibling of .content) ──
      // Lives OUTSIDE the keyed pane (see the Status pane note above) so the
      // iframe mounts ONCE — first Status open or the ~3s prewarm — and every
      // re-open renders the already-live frame instantly: no no-store
      // refetch, no WebKit provisional-white canvas, no 17k-px box repaint
      // (the measured 1.9.261 behavior on img_5397). The src FREEZES at first
      // mount (?theme= is the boot hand-off only; later flips ride the
      // phoenix-theme storage channel — see the theme effect) and the frame
      // carries color-scheme so even a COLD first paint resolves dark instead
      // of white; loading="lazy" is dropped (a display:none frame has no box,
      // lazy would defer the prewarm forever). Geometry mirrors .content
      // exactly (same padding/max-width, so the box's r29 negative margins
      // land full-bleed identically); on the Status tab .content shrinks to
      // its header (flex 0 0 auto, no bottom pad) and this host takes the
      // rest — every other tab renders .content byte-identically (host
      // display:none). Task 285/297 comments live with the pane header above;
      // the box + fit effect are unchanged.
      statusMounted ? h("div", { className: "status-embed-host", style: activeTab === "status" ? null : { display: "none" } },
        h("div", { className: "status-embed-box", style: { overflow: "hidden", background: "var(--surface)" } },
          h("iframe", {
            src: (statusSrcRef.current ||= `/status?embed=1&theme=${theme === "light" ? "light" : "dark"}&v=248`),
            title: "PhoeniX status",
            style: { width: "100%", height: "100%", border: "none", display: "block", background: "var(--surface)", colorScheme: theme === "light" ? "light" : "dark" },
          }),
        ),
      ) : null,
      // Task 510: the Stream Badges embed — persistent sibling (Task-471 law,
      // never inside the keyed .content pane). The src freezes at first mount;
      // the editor keeps its in-progress pack design alive across every tab
      // switch for the whole session.
      // Task 513: CONTENT-SIZED like the Status embed (the Task-297 law) — the
      // chip document measures itself (chip/embed-bridge.js) and posts
      // {type:"phoenix-badge-height"}; the fit effect above grows the box to
      // exactly that height and the OUTER page scrolls. The old full-height
      // internal-scroll box is gone: a viewport constant can never equal the
      // real content height on every device — that leftover strip was the
      // owner's black blank box. The iframe background matches the bridged
      // chip body (--bg, not --surface) so even the loading frame is invisible.
      // Task 521: TWO persistent boxes — the badges editor AND the regex
      // builder — mounted together at the first tick, hidden (Task-512 prewarm
      // law), the tool switch only flips visibility (badgeTool): zero reload,
      // zero boot, instant in BOTH directions (the chip header's Badges/Regex
      // taps arrive as {type:"phoenix-badge-tool"}); each box keeps its own
      // content-fitted height via the source-scoped height channel.
      badgesMounted ? h("div", { className: "badges-embed-host", style: activeTab === "streambadges" ? null : { display: "none" } },
        // Task 549: the "Your badge pack URL" row (Task 548) is GONE — the
        // owner removed the option; the addon renders no badges (the app
        // matches its own imported pack on the wire candidates).
        h("div", { className: "badges-embed-box", style: badgeTool !== "badges" ? { display: "none" } : null },
          h("iframe", {
            src: (badgesSrcRef.current ||= `/chip/?v=550`),
            title: "Stream Badge editor",
            style: { width: "100%", height: "100%", border: "none", display: "block", background: "var(--bg)" },
          }),
        ),
        h("div", { className: "badges-embed-box", style: badgeTool !== "regex" ? { display: "none" } : null },
          h("iframe", {
            src: (regexSrcRef.current ||= `/chip/regex.html?v=550`),
            title: "Stream Badge regex builder",
            style: { width: "100%", height: "100%", border: "none", display: "block", background: "var(--bg)" },
          }),
        ),
      ) : null,
      // ── Task 392 (bolded Task 393; two links Task 395): the site footer ──
      // User order (Task 395): "First show the privacy and policy beside of
      // that add disclaimer option at the bottom footer." — Privacy Policy
      // first, the Disclaimer option BESIDE it, each opening its OWN notice
      // modal above. Task 430 (owner: "Also remove this description text,
      // PhoeniX retrieves metadata and streaming links … only keep privacy
      // and policy and disclaimer"): the one-line no-hosting notice is
      // REMOVED completely — the footer carries exactly the two legal links.
      // Sits at the bottom of .main-col (flex column over min-height:100vh,
      // .content is flex:1 → the footer hugs the viewport bottom on short
      // pages and follows the scroll on long ones).
      h("footer", { className: "app-footer" },
        h("button", { className: "app-footer-link", type: "button", onClick: () => setNoticeOpen("privacy"), "aria-haspopup": "dialog" }, "Privacy Policy"),
        h("button", { className: "app-footer-link", type: "button", onClick: () => setNoticeOpen("disclaimer"), "aria-haspopup": "dialog" }, "Disclaimer"),
      ),
    ),
  );
}

// Task 587 r2: the boot splash plays the loading experience (measured CodeXr
// choreography: eyes open → transform → swirl → close over 7.55s, THEN the
// WELCOME TO PHOENIX reveal — the reference always plays its full loader
// before the text) and must finish BEFORE React wipes #root. handoff() WAITS
// for the choreography, shows the reveal, fades the splash and removes it
// from the DOM, then resolves — mount starts on a clean #root exactly as
// before. HARD CAP 10.6s (the loader itself force-resolves at start+10.4s,
// never before handoff+2.4s): 7.55s choreography + 1.4s reveal + 0.3s fade
// + margin, so the app can never hang on the animation. No boot-eyes (script
// blocked/failed) → mount immediately AND surface the sleeping label so the
// boot never looks like a dead black screen.
function mountPhoenixApp() {
  // Task 628 (owner, img_5793/5794: "After animation its stuck on black screen for
  // long time and showing this error, fix it properly now"): MEASURED with the
  // vendored react-dom@18.3.1 (scripts/oneoff_react_wipe_test.mjs): createRoot()
  // .render() REMOVES the container's pre-existing children — so the Task-601
  // hold law ("the splash stays opaque until the registry settles, the spinner
  // gate must never flash mid-boot") was silently defeated whenever the 10.6s
  // mount cap fired before the hold released: the mount wiped the splash and
  // exposed the registry spinner gate. Re-parent the splash to <body> BEFORE
  // the render so the mount cannot remove it; boot-eyes.js keeps sole ownership
  // of the removal (handoff fade / belt / skip — all ride the hold gate), and
  // the configure.html watchdog was made parent-agnostic in the same task
  // (splash present anywhere = booting/held; empty root + badges = the same
  // mounted-then-crashed verdict as r19). Fixed inset-0 z-9 splash renders
  // identically from <body>; configure.css has no #root-scoped boot selectors.
  const rootEl = document.getElementById("root");
  const splashEl = document.getElementById("boot-splash");
  if (splashEl && splashEl.parentNode === rootEl) document.body.appendChild(splashEl);
  createRoot(rootEl).render(h(App));
}
const bootEyes = typeof window !== "undefined" ? window.__bootEyes : null;
if (bootEyes && typeof bootEyes.handoff === "function") {
  // Task 601: HOLD the splash until the sources registry settles — the app
  // mounts BEHIND the opaque splash, the registry gate's spinner renders
  // invisibly, and the splash lifts straight into the ready dashboard/logging
  // box (never the circled loading screen the owner ordered removed). Settle
  // semantics: a rejected registry (honest error card + Try again) lifts the
  // hold too; the 20s/45s watchdog contract in configure.html still owns a
  // dead server.
  if (typeof bootEyes.holdUntil === "function") {
    try { bootEyes.holdUntil(startRegistryFetchTick0().catch(() => {})); } catch { /* hold is best-effort */ }
  }
  // Task 633 (owner, screen recording: "when loading animation is started make
  // and prepare all the configuration ui and server, DB in background and
  // after loading animation finished then show the configuration ui instantly
  // and quickly without any latency"): the app now mounts AT BUNDLE EXECUTION,
  // BEHIND the opaque splash. The old sequencing mounted only after handoff()
  // RESOLVED (splash already lifted), so the fade revealed an empty #root and
  // the app's first painted frame was the registry spinner gate before the
  // dashboard — the post-animation "Loading sources…" beat in the recording.
  // Task 628's splash re-parent (below, inside mountPhoenixApp) already makes
  // a mount under a visible splash safe — React wipes #root, the splash rides
  // on <body> — and the watchdog was made parent-agnostic for exactly that
  // state. The mount-time effect consumes the SAME registry prefetch that
  // started at intro start (Task 630), so the dashboard is fully prepared
  // behind the black splash while the choreography plays out and the
  // reveal-landed fade shows it directly — no empty frame, no spinner frame.
  // handoff() stays armed for the removal chain (reveal at the choreography's
  // own beat → hold-gated fade → belt) but no longer gates the mount; the
  // 10.6s race cap existed only for that gate and is gone with it.
  try { bootEyes.handoff(); } catch { /* removal chain is best-effort — the belt/watchdog laws still own the splash */ }
  mountPhoenixApp();
} else {
  const bootLbl = document.getElementById("boot-label");
  if (bootLbl) bootLbl.style.opacity = "1";
  mountPhoenixApp();
}
