// Task 285 — rebuild /public/status.html as a ZERO-RUNTIME-DEPENDENCY page.
//
// Root cause of the user's white status page (screenshot img_5158): the
// deployed page imported React/react-dom/lucide-react from esm.sh AT RUNTIME
// in the browser. Any CDN block (Brave/AdGuard), throttle, or fetch failure
// meant the module script never executed → nothing rendered → white box.
//
// Fix strategy: keep the deployed CSS byte-for-byte (extracted from the live
// page), tighten the CSP (drop the esm.sh script-src allowance), and replace
// the React app with an equivalent vanilla-DOM app — same data source
// (/api/status), same live behaviors (30s poll, POST /api/status/refresh
// sweep + 4s poll while sweeping, 2.5s/5min visibility-gated auto recheck,
// theme persistence), same visual structure. No external requests at all.

import fs from 'fs';

const SRC = '/tmp/status.html';
const OUT = '/home/z/my-project/phoenix-analysis/public/status.html';

const html = fs.readFileSync(SRC, 'utf8');

// 1) take everything up to the module script (head + full CSS + body shell)
const cut = html.indexOf('<script type="module">');
if (cut < 0) throw new Error('script tag not found');
let head = html.slice(0, cut);

// 2) tighten CSP: no esm.sh needed anymore (inline module + same-origin only)
head = head.replace(
  /<meta http-equiv="Content-Security-Policy" content="[^"]*">/,
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src \'self\'; connect-src \'self\'; base-uri \'self\'; form-action \'none\'; object-src \'none\'">'
);

const tail = `\n  </body>\n</html>\n`;

// 3) vanilla app (no imports, no framework)
const app = `<script type="module">
// Task 285: zero-dependency rewrite. The esm.sh React runtime was the white-
// page root cause (any CDN block left the page empty). Same features, plain
// DOM: 30s data poll, live re-check sweep with 4s poll while sweeping,
// 2.5s/5min visibility-gated auto recheck, theme persistence, all/up/down
// filters, stability badges. Everything same-origin.

const ICONS = {
  signal: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 20h.01"/><path d="M7 20v-4"/><path d="M12 20v-8"/><path d="M17 20V8"/><path d="M22 4v16"/></svg>',
  activity: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/></svg>',
  film: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/></svg>',
  clock: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  sun: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
  moon: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  refresh: '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
};

const FILTERS = [
  { id: "all", label: "All" },
  { id: "up", label: "Up" },
  { id: "down", label: "Down" },
];

const AUTO_RECHECK_MS = 5 * 60_000;
const root = document.getElementById("root");

let theme = localStorage.getItem("phoenix-theme") || "dark";
let filter = "all";
let status = null;
let refreshing = false;
let sweeping = false;
let sweepPollTimer = null;
let lastRecheckAt = 0;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "html") el.innerHTML = v; // static icon markup only
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

function displayName(p) { return p.name || p.id; }

function formatRelativeTime(isoString) {
  if (!isoString) return "Never checked";
  const t = new Date(isoString).getTime();
  if (!Number.isFinite(t)) return "Never checked";
  const minutes = Math.floor((Date.now() - t) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h ago";
  return Math.floor(hours / 24) + "d ago";
}

function iconButton({ label, onClick, spinning, disabled, icon }) {
  const b = h("button", {
    class: "icon-button" + (spinning ? " is-spinning" : ""),
    type: "button", "aria-label": label, title: label,
    ...(disabled ? { disabled: "" } : {}),
  });
  b.innerHTML = icon;
  b.addEventListener("click", onClick);
  return b;
}

function statusPill(s) {
  const kind = s === "up" || s === "down" ? s : "unknown";
  return h("span", { class: "status-pill is-" + kind, text: kind === "unknown" ? "Unknown" : kind === "up" ? "Up" : "Down" });
}

function providerCard(p) {
  const kind = p.status === "up" || p.status === "down" ? p.status : "unknown";
  const card = h("div", { class: "provider-card" });

  const nameCell = h("div", { class: "provider-name-cell" });
  nameCell.append(h("span", { class: "status-dot is-" + kind }));
  nameCell.append(h("span", { class: "provider-name", text: displayName(p) }));
  card.append(nameCell);
  card.append(statusPill(p.status));

  if (p.error) {
    card.append(h("span", { class: "provider-error", title: p.error, text: p.error }));
  } else {
    const detail = h("div", { class: "provider-detail" });
    const movies = p.workingMovies || [];
    const shown = movies.slice(0, 4);
    if (shown.length) {
      for (const m of shown) detail.append(h("span", { class: "provider-tag", title: m.label, text: m.label }));
    } else {
      detail.append(h("span", { class: "provider-tag", text: "No working titles" }));
    }
    const overflow = movies.length - shown.length;
    if (overflow > 0) detail.append(h("span", { class: "provider-tag more", text: "+" + overflow + " more" }));
    card.append(detail);
  }

  const stats = h("div", { class: "provider-stats" });
  stats.append(h("span", { class: "provider-streams", text: (p.totalStreamsFound || 0) + " streams" }));
  if (p.stability && p.stability.uptimePct != null) {
    stats.append(h("span", {
      class: "provider-stability" + (p.stability.flips >= 6 ? " flappy" : ""),
      title: "uptime over " + (p.stability.samples ?? "?") + " samples this boot",
      text: p.stability.uptimePct + "% up · " + p.stability.flips + " flip" + (p.stability.flips === 1 ? "" : "s"),
    }));
  }
  const timing = [p.responseTimeMs ? p.responseTimeMs + "ms" : null, formatRelativeTime(p.lastCheck)].filter(Boolean).join(" · ");
  stats.append(h("span", { class: "provider-timing", text: timing }));
  card.append(stats);
  return card;
}

function render() {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#101114" : "#f4f6fa");

  root.replaceChildren();

  // topbar
  const brand = h("a", { class: "brand", href: "/" });
  brand.append(h("img", { src: "public/logo.png", alt: "" }));
  const mark = h("span", { class: "brand-mark" });
  mark.append(h("span", { class: "brand-name", text: "PhoeniX" }));
  mark.append(h("span", { class: "brand-subtitle", text: "Source status" }));
  brand.append(mark);

  const actions = h("div", { class: "top-actions" });
  actions.append(iconButton({
    label: theme === "dark" ? "Use light mode" : "Use dark mode",
    onClick: () => { theme = theme === "dark" ? "light" : "dark"; localStorage.setItem("phoenix-theme", theme); render(); },
    icon: theme === "dark" ? ICONS.sun : ICONS.moon,
  }));
  actions.append(iconButton({
    label: sweeping ? "Live re-check running — probing every source…" : "Live re-check of every source",
    onClick: liveRecheck,
    spinning: refreshing || sweeping,
    disabled: sweeping,
    icon: ICONS.refresh,
  }));
  actions.append(h("a", { class: "button", href: "/", text: "Configure" }));

  const topbar = h("header", { class: "topbar" });
  topbar.append(brand, actions);

  // metrics
  const providers = Object.values(status?.providers || {});
  providers.sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const upCount = providers.filter((p) => p.status === "up").length;
  const downCount = providers.filter((p) => p.status === "down").length;
  const totalStreams = providers.reduce((s, p) => s + (p.totalStreamsFound || 0), 0);
  const lastUpdated = status?.lastUpdated ? formatRelativeTime(status.lastUpdated) : "—";

  const metricRow = h("div", { class: "metric-row" });
  const metrics = [
    { icon: ICONS.signal, value: providers.length, label: "Sources", cls: "metric-value" },
    { icon: ICONS.activity, value: upCount, label: "Up", cls: "metric-value is-up" },
    { icon: ICONS.activity, value: downCount, label: "Down", cls: "metric-value is-down" },
    { icon: ICONS.film, value: totalStreams, label: "Streams found", cls: "metric-value" },
  ];
  for (const m of metrics) {
    const box = h("div", { class: "metric" });
    const val = h("span", { class: m.cls }); val.innerHTML = m.icon; val.append(document.createTextNode(String(m.value)));
    box.append(val, h("span", { class: "metric-label", text: m.label }));
    metricRow.append(box);
  }

  // section
  const headRow = h("div", { class: "section-header" });
  const title = h("h1", { class: "section-title" }); title.innerHTML = ICONS.clock; title.append(document.createTextNode("Provider status"));
  headRow.append(title);
  headRow.append(h("span", { class: "section-meta", text: status?.sweeping ? "Live re-check running — probing every source…" : "Updated " + lastUpdated }));

  const bar = h("div", { class: "preset-bar" });
  for (const f of FILTERS) {
    const chip = h("button", {
      type: "button",
      class: "preset-chip" + (filter === f.id ? " is-active" : ""),
      text: f.label,
    });
    chip.addEventListener("click", () => { filter = f.id; render(); });
    bar.append(chip);
  }

  const grid = h("div", { class: "provider-grid" });
  const filtered = providers.filter((p) => filter === "all" || p.status === filter);
  if (filtered.length) {
    for (const p of filtered) grid.append(providerCard(p));
  } else {
    grid.append(h("div", { class: "empty-state", text: 'No sources match "' + filter + '".' }));
  }

  const section = h("section", { class: "section", "aria-label": "Provider status" });
  section.append(headRow, bar, grid);

  const shell = h("main", { class: "app-shell" });
  shell.append(topbar, metricRow, section, h("div", { class: "footer", text: "PhoeniX source monitor · data every 30s · live re-check every 5 min" }));
  root.append(shell);
}

async function load() {
  refreshing = true;
  render(); // keep spin state honest without re-fetching
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    status = await response.json();
  } catch { /* keep last known-good */ }
  refreshing = false;
  render();
}

// POST /api/status/refresh starts the server's forced sweep; poll every 4s
// while sweeping:true so rows flip live. Falls back to plain refresh.
async function liveRecheck() {
  if (sweeping) return;
  lastRecheckAt = Date.now();
  sweeping = true;
  render();
  try {
    const r = await fetch("/api/status/refresh", { method: "POST" });
    const body = await r.json().catch(() => ({}));
    if (body && body.ok) {
      if (sweepPollTimer) window.clearInterval(sweepPollTimer);
      sweepPollTimer = window.setInterval(async () => {
        try {
          const s = await fetch("/api/status", { cache: "no-store" });
          status = await s.json();
          render();
          if (!status.sweeping) {
            window.clearInterval(sweepPollTimer);
            sweepPollTimer = null;
            sweeping = false;
            render();
          }
        } catch { /* transient blip — keep polling */ }
      }, 4_000);
      return;
    }
  } catch { /* fall through */ }
  sweeping = false;
  await load();
}

load();
window.setInterval(load, 30_000);

// Task 158 parity: auto live re-check shortly after load + every 5 min while
// the tab is visible; hidden tabs skip; returning to a stale tab re-checks.
function autoRecheck() {
  if (document.visibilityState !== "visible") return;
  if (sweeping) return;
  liveRecheck();
}
window.setTimeout(autoRecheck, 2_500);
window.setInterval(() => {
  if (document.visibilityState === "visible" && Date.now() - lastRecheckAt >= AUTO_RECHECK_MS) autoRecheck();
}, AUTO_RECHECK_MS);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastRecheckAt >= AUTO_RECHECK_MS) autoRecheck();
});
</script>`;

fs.writeFileSync(OUT, head + app + tail);
console.log('written:', OUT, (head + app + tail).length, 'bytes');

// 4) syntax-check the inline module
const m = app.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
fs.writeFileSync('/tmp/status_inline.mjs', m);
console.log('inline script extracted for check');
