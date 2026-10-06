// public/configure.js — PhoeniX configuration UI (Task 98).
//
// Same-to-same dashboard adaptation of the reference configure UI: sidebar
// navigation, Overview / Sources / Filtering / Playback / Status / Account
// tabs, live per-source status dots, per-source quality caps, filesize
// bounds, grouping/sorting/timeout, custom formatter with live preview, and
// a local config-versions store. React via esm.sh — no build step, exactly
// like the reference page.
//
// PhoeniX-specific deltas (all deliberate, all functional):
//   - No donations anywhere (button, banner, donor tokens — removed).
//   - No external community links, no third-party service references.
//   - No account server: config autosaves to THIS browser (localStorage);
//     the Account tab's "Config versions" snapshots are local and every
//     button on them works (copy link / install / activate / delete).
//   - No Jellyfin tab: this addon is a Stremio stream addon, not a Jellyfin
//     server — a dead tab would be fake functionality.
//   - Real-time status for every source from /api/status (background
//     monitor + passive telemetry), polled every 30s.

import React, { useEffect, useState, useCallback, useRef, useMemo } from "https://esm.sh/react@18.3.1";
import { createRoot } from "https://esm.sh/react-dom@18.3.1/client";

const h = React.createElement;

// ── inline SVG icon components (no external dependency) ──
const _ic = (paths, { size = 24, fill = "none", strokeWidth = 2, ...rest } = {}) =>
  h("svg", { viewBox: "0 0 24 24", width: size, height: size, fill, stroke: "currentColor", strokeWidth, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", ...rest }, ...paths.map(d => typeof d === "string" ? h("path", { d }) : h("path", { d: d.d || "" })));
const Check = (p) => _ic(["M20 6 9 17l-5-5"], p);
const ChevronDown = (p) => _ic(["M6 9l6 6 6-6"], p);
const Clipboard = (p) => _ic(["M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2", "M9 2h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"], p);
const Gauge = (p) => _ic(["M12 12m-9 0a9 9 0 1 0 18 0 9 9 0 1 0-18 0", "M12 8v4", "M12 12l3.5 3.5"], p);
const MonitorPlay = (p) => _ic(["M2 3h20a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M8 21h8", "M12 17v4", "M10 9l5 3-5 3V9z"], p);
const Moon = (p) => _ic(["M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"], p);
const Play = (p) => _ic(["M5 3l14 9-14 9V3z"], p);
const SlidersHorizontal = (p) => _ic(["M21 4H14", "M10 4H3", "M21 12H12", "M8 12H3", "M21 20H16", "M12 20H3", "M12 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M10 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M14 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"], p);
const Sun = (p) => _ic(["M12 12m-5 0a5 5 0 1 0 10 0 5 5 0 1 0-10 0", "M12 1v2", "M12 21v2", "M4.22 4.22l1.42 1.42", "M18.36 18.36l1.42 1.42", "M1 12h2", "M21 12h2", "M4.22 19.78l1.42-1.42", "M18.36 5.64l1.42-1.42"], p);
const Menu = (p) => _ic(["M4 6h16", "M4 12h16", "M4 18h16"], p);
const LayoutDashboard = (p) => _ic(["M3 3h7v9H3z", "M14 3h7v5h-7z", "M14 12h7v9h-7z", "M3 16h7v5H3z"], p);
const Film = (p) => _ic(["M7 2v20", "M17 2v20", "M2 12h20", "M2 7h5", "M2 17h5", "M17 7h5", "M17 17h5", "M2 2h20v20H2z"], p);
const WandIcon = (p) => _ic(["m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72Z", "m14 7 3 3", "M5 6v4", "M19 14v4", "M10 2v2", "M7 8H3", "M21 16h-4", "M11 3H9"], p);
const FilterIcon = (p) => _ic(["M22 3H2l8 9.46V19l4 2v-8.54L22 3z"], p);
const Settings2 = (p) => _ic(["M20 7H4", "M20 12H4", "M20 17H4"], p);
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

const ICON = "public/logo.png";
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
  // loaded (durable copies live in the Neon database under their own UUIDs).
  savedAccounts: "phoenix-saved-accounts",
};

// ── Task 124: stable SYNC ID for auto-sync ──
// Every generated install URL embeds this id (config.sync_id) and the page
// POSTs the live config to /api/config/<id> on every change; the addon
// resolves STORE[id] on every request, so an already-installed addon picks
// up re-configurations WITHOUT being re-added. Stable per browser; saved
// config versions each get their own id (their entry id) so template
// installs sync independently of the live configuration.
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
  dev: { id: "dev", label: "Developer's Choice", ids: ["fourkhdhubone", "moviebox", "cinebyrocks", "hdhub4uv2", "cinewave"] },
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
//   ② { templates: [{ label, name, description }] }  Saved-tab export file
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
  { key: "res_480", rank: 480, label: "480p", hint: "SD" },
  { key: "res_360", rank: 360, label: "360p", hint: "Low data" },
];

const timeoutOptions = [
  { value: 5, label: "5s", hint: "Speedy" },
  { value: 10, label: "10s", hint: "Fast" },
  { value: 15, label: "15s", hint: "Balanced" },
  { value: 30, label: "30s", hint: "Thorough" },
  { value: 45, label: "45s", hint: "Patient" },
];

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
const FORMATTER_PRESETS = {
  "torrentio": {
    label: "Torrentio",
    name: "{stream.proxied[\"🕵️‍♂️ \"||\"\"]}{stream.private[\"🔑 \"||\"\"]}{stream.type::=p2p[\"[P2P] \"||\"\"]}{service.id::exists[\"[{service.shortName}\"||\"\"]}{service.cached[\"+] \"||\" download] \"]}{source.name} {stream.resolution::exists[\"{stream.resolution}\"||\"Unknown\"]}\n{?{stream.visualTags::join(' | ')}?}",
    description: "{?ℹ️{stream.message}?}\n{?{stream.folderName}?}\n{?{stream.filename}?}\n{stream.size::>0[\"💾{stream.size::bytes2} \"||\"\"]}{stream.folderSize::>0[\"/ 💾{stream.folderSize::bytes2}\"||\"\"]}{stream.seeders::>=0[\"👤{stream.seeders} \"||\"\"]}{?📅{stream.age} ?}{?⚙️{stream.indexer}?}\n{?{stream.languageEmojis::join(' / ')}?}{stream.subtitles::exists::and::stream.languageEmojis::exists[\" \"||\"\"]}{stream.subtitles::exists[\"Subs / {stream.subtitleEmojis::join(' / ')}\"||\"\"]}\n",
  },
  "torbox": {
    label: "TorBox",
    name: "{stream.proxied[\"🕵️‍♂️ \"||\"\"]}{stream.private[\"🔑 \"||\"\"]}{stream.type::=p2p[\"[P2P] \"||\"\"]}{source.name}{stream.library[\" (Your Media) \"||\"\"]}{service.cached[\" (Instant \"||\" (\"]}{service.id::exists[\"{service.shortName})\"||\"\"]}{? ({stream.resolution})?}",
    description: "Quality: {stream.quality::exists[\"{stream.quality}\"||\"Unknown\"]}\nName: {stream.filename::exists[\"{stream.filename}\"||\"Unknown\"]}\nSize: {stream.size::>0[\"{stream.size::bytes} \"||\"\"]}{stream.folderSize::>0[\"/ {stream.folderSize::bytes} \"||\"\"]}{?| Source: {stream.indexer} ?}{stream.duration::>0[\"| Duration: {stream.duration::time} \"||\"\"]}\nLanguages: {?{stream.languages::join(', ')}?}{stream.subtitles::exists::and::stream.languages::exists[\" | \"||\"\"]}{?Subtitles: {stream.subtitles::join(', ')}?}\n{?Message: {stream.message}?}",
  },
  "gdrive": {
    label: "Google Drive",
    name: "{stream.proxied[\"🕵️ \"||\"\"]}{stream.private[\"🔑 \"||\"\"]}{stream.type::=p2p[\"[P2P] \"||\"\"]}{?[{service.shortName}?}{service.cached[\"⚡] \"||\"⏳] \"]}{source.name}{stream.library[\" (Your Media)\"||\"\"]} {?{stream.resolution}?}{stream.seadexBest[\" (Best)\"||\"\"]}{stream.seadex::and::stream.seadexBest::isfalse[\" (SeaDex Alt.)\"||\"\"]}{stream.rseMatched::exists::and::stream.seadex::isfalse::and::stream.rseMatched::string::~T1::or::stream.rseMatched::string::~T2::or::stream.rseMatched::string::~T3::or::stream.rseMatched::string::~T4::or::stream.rseMatched::string::~T5::or::stream.rseMatched::string::~T6::or::stream.rseMatched::string::~T7::or::stream.rseMatched::string::~T8[\" ({stream.rseMatched::first})\"||\"\"]}{stream.regexMatched::exists::and::stream.rseMatched::exists::isfalse::and::stream.seadex::isfalse[\" ({stream.regexMatched})\"||\"\"]}",
    description: "{?🎥 {stream.quality} ?}{?🎞️ {stream.encode} ?}{?🏷️ {stream.releaseGroup} ?}{?📡 {stream.network} ?}{stream.editions::exists[\"🏆 {stream.editions::join(' | ')} \"||\"\"]}\n{?📺 {stream.visualTags::join(' | ')} ?}{?🎧 {stream.audioTags::join(' | ')} ?}{?🔊 {stream.audioChannels::join(' | ')}?}\n{stream.size::>0[\"📦 {stream.size::sbytes} \"||\"\"]}{stream.folderSize::>0[\"/ {stream.folderSize::sbytes} \"||\"\"]}{stream.bitrate::>0[\"({stream.bitrate::sbitrate})\"||\"\"]}{stream.duration::>0[\"⏱️ {stream.duration::time} \"||\"\"]}{stream.seeders::>0[\"👥 {stream.seeders} \"||\"\"]}{?📅 {stream.age} ?}{?🔍 {stream.indexer}?}\n{?🌎 {stream.languages::join(' | ')}?}{?📝 {stream.subtitles::join(' | ')}?}\n{stream.filename::exists[\"📁\"||\"\"]} {?{stream.folderName}/?}{?{stream.filename}?}\n{?ℹ️ {stream.message}?}\n      ",
  },
  "lightgdrive": {
    label: "Light Google Drive",
    name: "{stream.proxied[\"🕵️ \"||\"\"]}{stream.private[\"🔑 \"||\"\"]}{stream.type::=p2p[\"[P2P] \"||\"\"]}{?[{service.shortName}?}{stream.library[\"☁️\"||\"\"]}{service.cached[\"⚡] \"||\"⏳] \"]}{source.name}{? {stream.resolution}?}{stream.seadexBest[\" (Best)\"||\"\"]}{stream.seadex::and::stream.seadexBest::isfalse[\" (SeaDex Alt.)\"||\"\"]}{stream.rseMatched::exists::and::stream.seadex::isfalse::and::stream.rseMatched::string::~T1::or::stream.rseMatched::string::~T2::or::stream.rseMatched::string::~T3::or::stream.rseMatched::string::~T4::or::stream.rseMatched::string::~T5::or::stream.rseMatched::string::~T6::or::stream.rseMatched::string::~T7::or::stream.rseMatched::string::~T8[\" ({stream.rseMatched::first})\"||\"\"]}{stream.regexMatched::exists::and::stream.rseMatched::exists::isfalse::and::stream.seadex::isfalse[\" ({stream.regexMatched})\"||\"\"]}",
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
    description: "{?🎬 {stream.title::title} ?}{?({stream.year}) ?}{?🍂 {stream.formattedSeasons} ?}{?🎞️ {stream.formattedEpisodes}?}{stream.seadexBest[\"🎚️ Best \"||\"\"]}{stream.seadex::and::stream.seadexBest::isfalse[\"🎚️ Alternative\"||\"\"]}{stream.rseMatched::exists::and::stream.seadex::isfalse::and::stream.rseMatched::string::~T1::or::stream.rseMatched::string::~T2::or::stream.rseMatched::string::~T3::or::stream.rseMatched::string::~T4::or::stream.rseMatched::string::~T5::or::stream.rseMatched::string::~T6::or::stream.rseMatched::string::~T7::or::stream.rseMatched::string::~T8[\" 🎚️ {stream.rseMatched::first}\"||\"\"]}{stream.regexMatched::exists::and::stream.rseMatched::exists::isfalse::and::stream.seadex::isfalse[\"🎚️ {stream.regexMatched} \"||\"\"]}\n{?🎥 {stream.quality} ?}{?📺 {stream.visualTags::join(' | ')} ?}{?🎞️ {stream.encode} ?}{stream.duration::>0[\"⏱️ {stream.duration::time} \"||\"\"]}{stream.editions::exists[\"🏆 {stream.editions::join(' | ')} \"||\"\"]}\n{?🎧 {stream.audioTags::join(' | ')} ?}{?🔊 {stream.audioChannels::join(' | ')} ?}{stream.languages::exists[\"🗣️ {stream.languageEmojis::join(' / ')}\"||\"\"]}{stream.subtitles::exists[\"📝 {stream.subtitleEmojis::join(' / ')}\"||\"\"]}\n{stream.size::>0[\"📦 {stream.size::sbytes} \"||\"\"]}{stream.folderSize::>0[\"/ {stream.folderSize::sbytes} \"||\"\"]}{stream.bitrate::>0[\"📊 {stream.bitrate::sbitrate} \"||\"\"]}{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0[\"🌱 {stream.seeders} \"||\"\"]}\n{?🏷️ {stream.releaseGroup} ?}{?📡 {stream.indexer} ?}{?🎭 {stream.network}?}\n{service.cached[\"⚡Ready \"||\"❌ Not Ready \"]}{service.id::exists[\"({service.shortName}) \"||\"\"]}{stream.library[\"📌 Library \"||\"\"]}{stream.type::=p2p[\"⚠️ P2P \"||\"\"]}{stream.type::=http[\"💻 Web Link \"||\"\"]}{stream.type::=youtube[\"▶️ Youtube \"||\"\"]}{stream.type::=live[\"📺 Live \"||\"\"]}{stream.proxied[\"🔒 Proxied \"||\"\"]}{stream.private[\"🔑 Private \"||\"\"]}🔍{source.name} \n{?ℹ️ {stream.message}?}\n",
  },
  "tamtaro": {
    label: "TamTaro",
    name: "{stream.resolution::exists[\"{stream.resolution::replace('2160p','   4K ')::replace('1440p','    2K ')::replace('p','P')}‍\"||\"‍     \"]}{?‍{stream.type::replace('debrid','    ')::replace('p2p','⁽ᵖ²ᵖ⁾')::replace('live','⁽ˡᶦᵛᵉ⁾')::replace('http','⁽ʷᵉᵇ⁾')::replace('info','⁽ᶦⁿᶠᵒ⁾')::replace('statistic','⁽ˢᵗᵃᵗˢ⁾')::replace('external','⁽ᵉˣᵗ⁾')::replace('error','⁽ᵉʳʳᵒʳ⁾')::replace('youtube','⁽ʸᵗ⁾')}‍‍‍?}{service.cached[\"⚡\"||\"‍⏳‍​\"||\"\"]}{?‍‍\\n  〈{stream.quality::title::replace('Bluray Remux','Remux')::replace('Web-dl','Web‍-‍dl')::replace('Hc Hd-rip','HC HDRip')::replace('Hdrip','HDRip')}〉‍     ?}{stream.message::~Download[\"{tools.removeLine}\\n\"||\"\"]}{?‍\\n  {stream.nSeScore::star::replace('⯪','☆')}            ?}{stream.message::~Download[\"{tools.removeLine}\\n\"||\"\"]}",
    description: "{stream.title::exists[\"{stream.library::istrue[\"☁︎\"||\"{stream.preloading::istrue[\"➤\"||\"✎\"]}\"]}  {stream.date::exists[\"{stream.title::title::truncate(20)}\"||\"{stream.title::title::truncate(15)}\"]}\"||\"\"]}{? · {stream.country} ?}{metadata.queryType::~series[\"{stream.date::exists[\" · {stream.date::date('%-d %b %Y')} \"||\"\"]}\"||\"{stream.date::exists[\" · {stream.date::date('%-d %b %Y')} \"||\"{? ({stream.year::replace('-20', '-')::replace('-19', '-')}) ?}\"]}\"]}{?  {stream.seasonEpisode::join('·')::replace('E','ᴇ')::replace('S','s')::translate('0123456789','₀₁₂₃₄₅₆₇₈₉')}?}\n{?▣  {stream.encode}  ?}{stream.visualTags::exists[\"{stream.visualTags::in('DV','Dolby Vision','HLG','HDR','HDR10','HDR10+')[\"✦  \"||\"✧  \"]}{stream.visualTags::sort::join(' · ')::replace('HDR · HDR','HDR')::replace('HDR10 · HDR10','HDR10')}  \"||\"\"]}{stream.visualTags::length::<=1::and::stream.audioTags::length::=1::and::stream.audioChannels::length::<=1[\"♬  {stream.audioTags::lsort::join(' · ')::replace('DD · DD','DD')::replace('DTS · DTS','DTS')}{?  ♯ {stream.audioChannels::rsort::join(' · ')}?}\"||\"\"]}\n{stream.visualTags::length::>1::or::stream.audioTags::length::=0::or::stream.audioTags::length::>1::or::stream.audioChannels::length::>1[\"{stream.audioTags::length::>0[\"♬  {stream.audioTags::lsort::join(' · ')::replace('DD · DD','DD')::replace('DTS · DTS','DTS')}  \"||\"\"]}{stream.audioChannels::length::>0[\"♯  {stream.audioChannels::rsort::join(' · ')} \"||\"\"]}\"||\"\"]}\n{stream.size::>0[\"{stream.seasonPack[\"❖ \"||\"◈ \"||\"\"]}{stream.size::>0::and::stream.folderSize::>0::and::stream.size::sbytes::~GB::and::stream.folderSize::sbytes::~GB[\"{stream.size::sbytes::replace(' GB','')}\"||\"{stream.size::sbytes}\"]}\"||\"\"]}{stream.folderSize::>0[\" / {stream.folderSize::sbytes}\"||\"\"]}{? · {stream.bitrate::sbitrate::replace('Mbps','ᴹᵇᵖˢ')::replace('Kbps','ᴷᵇᵖˢ')} ?}{stream.message::~Download[\"{tools.removeLine}\"||\"\"]}{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0[\"⇄ {stream.seeders}❦ \"||\"\"]}{?· {stream.age}?}\n{stream.proxied::istrue[\"⛊ \"||\"⛉ \"]}{?[{service.shortName}] ?}{source.name}{stream.private[\" ⚿ ᴘʀɪᴠᴀᴛᴇ \"||\"\"]}{? · {stream.releaseGroup::truncate(13)}?}{stream.message::~Download[\"{tools.removeLine}\n\"||\"\"]}\n{?{stream.subtitles::exists[\"✓\"||\"⛿\"]} {stream.uSmallLanguageCodes::join(' · ')::replace('ꜱ','s')::replace('ᴅᴜᴀʟ ᴀᴜᴅɪᴏ','ᴅᴜᴏ')::replace('ᴅᴜʙʙᴇᴅ','ᴅᴜʙ')} ?}{stream.subbed[\"{stream.uLanguages::exists[\"· sᴜʙ \"||\"⛿ sᴜʙ \"]}\"||\"\"]}{?({stream.uSmallSubtitleCodes::join(' · ')::replace('ꜱ','s')}) ?}{stream.seadex::or::stream.message::length::>0::or::stream.rseMatched::length::>0::or::stream.editions::exists::or::stream.network::exists::or::stream.seScore::>0::or::stream.seScore::<0[\"{stream.uSmallLanguageCodes::length::>2::or::stream.uSmallSubtitleCodes::length::>2::or::stream.rseMatched::remove('TrueHD ATMOS','DD+ ATMOS','ATMOS','TrueHD','DTS-HD MA','FLAC','DTS-HD HRA','DD+','DD','DTS-ES','DTS X','DTS','AAC','Opus','DV (Disk)','DV','HDR10+ Boost','HDR','IMAX Enhanced','IMAX','UHD Streaming Boost','HD Streaming Boost','INTERNAL','No-RlsGroup','FHD','UHD','HD','4K','126811','SiC','FraMeSToR','TheFarm','hallowed','BHDStudio','FLUX','Season Pack')::join(' ')::length::>10[\"\n» \"||\" » \"]}\"||\"\"]}{stream.seadex[\"{stream.seadexBest[\" ʙᴇsᴛ ʀᴇʟᴇᴀsᴇ \"||\" ᴀʟᴛ ʙᴇsᴛ ʀᴇʟᴇᴀsᴇ \"]}\"||\"\"]}{stream.seadex::isfalse::and::stream.rseMatched::length::>0[\"{stream.rseMatched::remove('TrueHD ATMOS','DD+ ATMOS','ATMOS','TrueHD','DTS-HD MA','FLAC','DTS-HD HRA','DD+','DD','DTS-ES','DTS X','DTS','AAC','Opus','DV (Disk)','DV','HDR10+ Boost','HDR','IMAX Enhanced','IMAX','UHD Streaming Boost','HD Streaming Boost','INTERNAL','No-RlsGroup','FHD','UHD','HD','4K','126811','SiC','FraMeSToR','TheFarm','hallowed','BHDStudio','FLUX','Season Pack')::join(' ')::replace('UHD ','')::replace('HD ','')::replace('Movies Anywhere','MA')::translate('0123456789','₀₁₂₃₄₅₆₇₈₉')::smallcaps::replace('ꜱ','s')} \"||\"\"]}{stream.seadex::isfalse::and::stream.rseMatched::length::>0::isfalse::and::stream.network::exists[\"{stream.network::smallcaps::replace('ꜱ','s')} \"||\"\"]}{stream.seadex::isfalse::and::stream.rseMatched::length::>0::isfalse::and::stream.network::exists::isfalse::and::stream.editions::exists[\"{stream.editions::join(' ')::remove('Edition')::smallcaps::replace('ꜱ','s')} \"||\"\"]}{stream.seScore::>0::or::stream.seScore::<0[\"{stream.seScore::string::translate('0123456789','₀₁₂₃₄₅₆₇₈₉')}\"||\"\"]}{stream.message::~Download[\"{tools.removeLine}\"||\"\"]}{service.cached::istrue::and::stream.message::~Download::istrue[\"\n➥ DL Stream\"||\"\"]}",
  },
};

// Task 103: the Default preset's template text — pass-throughs of the native
// card builders. The resolver feeds stream.name/stream.title from
// buildName/buildTitle, so this pair reproduces the pre-formatter-UI format
// byte-exact (and engine fail-open returns those same strings).
const DEFAULT_FORMATTER_TEMPLATES = { name: "{stream.provider}", description: "{stream.fullTitle}" };

function detectFormatterPreset(name, description) {
  // Default = the pass-through pair above, or legacy both-empty configs
  // (the resolver renders those identically to the pair).
  const n = String(name || "");
  const d = String(description || "");
  if (!n.trim() && !d.trim()) return "default";
  if (n === DEFAULT_FORMATTER_TEMPLATES.name && d === DEFAULT_FORMATTER_TEMPLATES.description) return "default";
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
  // Task 125: the provider that returned the sample stream — drives
  // {source.name} and {stream.source} in previews. {addon.name} is the addon
  // display name (official AIOStreams docs semantics).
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
      bitDepth: "10-bit", specialTags: "PROPER", resolutionLabel: "UHD",
      subSource: "HubCloud",
    },
  },
  {
    id: "series", label: "Series episode",
    input: {
      sourceLabel: "NxSHA",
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
      sourceLabel: "NxSHA",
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
    ["addon.name"], ["source.name"], ["stream.indexer"], ["stream.seeders"],
    ["stream.age", "stream.ageHours"], ["stream.duration"], ["stream.size"],
    ["stream.folderSize"], ["stream.message"], ["service.cached"],
    ["stream.library"], ["stream.private"], ["stream.freeleech"],
    ["stream.proxied"], ["stream.preloading"], ["stream.infoHash"],
    ["stream.bitrate", "stream.bitrateMbps"], ["addon.presetId"], ["addon.manifestUrl"],
    // Task 138: the real-metadata tokens are driven by these Stream-tab rows
    ["stream.bitDepth"], ["stream.specialTags"], ["stream.resolutionLabel"], ["stream.subSource"],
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
  const height = (String(input.filename || "").match(/(2160|1440|1080|720|480|360)p/i) || [])[1];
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

function legacyCopy(text) {
  const input = document.createElement("textarea");
  input.value = text;
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.appendChild(input);
  input.select();
  const ok = document.execCommand("copy");
  input.remove();
  if (!ok) throw new Error("Copy command failed");
}

async function copyUrlWhenReady(urlPromise) {
  if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": urlPromise.then((url) => new Blob([url], { type: "text/plain" })),
        }),
      ]);
      return;
    } catch {
      // fall through
    }
  }
  const url = await urlPromise;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      return;
    } catch {
      // fall through to legacy
    }
  }
  legacyCopy(url);
}

// ── config → URL segment (identical scheme to the reference page) ──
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

async function manifestPath(config) {
  const json = JSON.stringify(config);
  const plain = encodeURIComponent(json);
  const compact = await compactConfigSegment(json);
  const segment = compact && compact.length < plain.length ? compact : plain;
  return `/${segment}/manifest.json`;
}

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
          lead ? h("span", { className: "provider-tag-lead" }, lead) : null,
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

function QualityLimitRow({ quality, providerId, providerName, mode, onChange }) {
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
}

function QualityDrawer({ open, providers: selectedProviders, qualityLimits, onChange }) {
  if (!open || !selectedProviders.length) return null;
  return h(
    "div",
    { className: "quality-drawer" },
    selectedProviders.map((provider) =>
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
    ),
  );
}

// ═══════════════════════════ App ═══════════════════════════
function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem(LS.theme) || "dark");
  const [sourcesReady, setSourcesReady] = useState(false);

  // Restore the last saved state from this browser (same autosave contract
  // as the reference page's signed-out mode — here it is the ONLY store).
  const savedConfig = (() => {
    try {
      const raw = localStorage.getItem(LS.config);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch { return null; }
  })();

  const [selectedSources, setSelectedSources] = useState(savedConfig?.selectedSources || null);
  // Restore saved quality selections. Saves created before the 1440p option
  // existed carry no res_1440 entry — QHD used to ride the 1080p tier, so it
  // inherits the saved 1080p state (faithful restore of the old behavior).
  const [selectedQualities, setSelectedQualities] = useState(() => {
    const saved = savedConfig?.selectedQualities;
    if (!saved) return initialSelectedQualities;
    if (saved.res_1440 == null) return { ...saved, res_1440: saved.res_1080 ?? true };
    return saved;
  });
  const [subtitlesDisabled, setSubtitlesDisabled] = useState(savedConfig?.subtitlesDisabled ?? false);
  const [disableDirect, setDisableDirect] = useState(savedConfig?.disableDirect ?? false);
  const [qualityLimits, setQualityLimits] = useState(savedConfig?.qualityLimits || {});
  const [groupBy, setGroupBy] = useState(savedConfig?.groupBy || "none");
  const [sortBy, setSortBy] = useState(savedConfig?.sortBy || "quality");
  const [providerOrder, setProviderOrder] = useState(Array.isArray(savedConfig?.providerOrder) ? savedConfig.providerOrder : []);
  const [maxTimeout, setMaxTimeout] = useState(savedConfig?.maxTimeout || 15);
  const [minSizeGb, setMinSizeGb] = useState(savedConfig?.minSizeGb ?? "");
  const [maxSizeGb, setMaxSizeGb] = useState(savedConfig?.maxSizeGb ?? "");
  // Task 103: the Default preset shows its template text in the editor — the
  // pass-through pair that renders the native pre-UI format byte-exact.
  // Task 170: the editor restores the UNSAVED draft (if one exists and still
  // differs from the committed pair) so a reload re-offers "Save modified"
  // instead of silently absorbing or silently dropping the edit — while the
  // COMMITTED pair (what addons render) stays untouched until a real press.
  const bootDraft = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LS.formatterDraft) || "null");
      if (raw && typeof raw.name === "string" && typeof raw.description === "string") return raw;
    } catch {}
    return null;
  })();
  const bootCommitted = {
    name: (savedConfig?.formatter_name || "").trim() ? savedConfig.formatter_name : DEFAULT_FORMATTER_TEMPLATES.name,
    description: (savedConfig?.formatter_description || "").trim() ? savedConfig.formatter_description : DEFAULT_FORMATTER_TEMPLATES.description,
  };
  const bootEditor = bootDraft && (bootDraft.name !== bootCommitted.name || bootDraft.description !== bootCommitted.description)
    ? bootDraft
    : bootCommitted;
  const [formatterName, setFormatterName] = useState(bootEditor.name);
  const [formatterDescription, setFormatterDescription] = useState(bootEditor.description);
  const [formatterPreset, setFormatterPreset] = useState(() => detectFormatterPreset(bootEditor.name, bootEditor.description));
  const [formatterPreview, setFormatterPreview] = useState(null);
  const formatterPreviewTimerRef = useRef(null);
  // Monotonic sequence guards — whichever preview request the user triggered
  // LAST owns the card. Without this, slow/out-of-order responses (cold
  // Render boot, rapid preset clicking) could let an EARLIER request's
  // response overwrite the newer one, freezing the preview on a stale format.
  const formatterPreviewSeqRef = useRef(0);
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
  // Task 100: saved-template library — unlimited entries in localStorage,
  // with file export/import so setups can move between browsers/devices.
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
  // actually APPLIED to the addon (buildConfig emits it, autosync pushes it,
  // config versions snapshot it, install URLs embed it). The editor state
  // (formatterName/formatterDescription) is the LIVE pair and may hold an
  // UNSAVED draft; drafts reach the config/store/versions ONLY when an
  // explicit apply/save press commits them. Every apply path (Default,
  // preset chip, saved load, import, save-new, Save modified, version
  // activation) re-commits its pair — keystrokes never do.
  const [committedFormatter, setCommittedFormatter] = useState(() => ({
    name: (savedConfig?.formatter_name || "").trim() ? savedConfig.formatter_name : DEFAULT_FORMATTER_TEMPLATES.name,
    description: (savedConfig?.formatter_description || "").trim() ? savedConfig.formatter_description : DEFAULT_FORMATTER_TEMPLATES.description,
  }));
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
    setEditingSavedId(id);
    try { if (id) localStorage.setItem(LS.editingTemplate, id); else localStorage.removeItem(LS.editingTemplate); } catch {}
  }
  // Task 108: the SAME naming dialog doubles as Rename — when renameDialogId
  // is set, confirm renames that saved format instead of saving a new one.
  const [renameDialogId, setRenameDialogId] = useState(null);
  // Task 101: formatter sub-tabs + scenario-driven preview (AIOStreams-style).
  // Task 103: one previewInput object (reference PreviewInput shape) + the
  // "Used only" filter. Versioned localStorage restore (bump → fresh defaults).
  const [formatterUiTab, setFormatterUiTab] = useState("editor");
  const [previewFieldTab, setPreviewFieldTab] = useState("source");
  const [previewInput, setPreviewInput] = useState(() => {
    try {
      // version 4: season-pack no longer inherits the base folderName —
      // trusting v3 entries would resurrect the old movie folderName under
      // the Season pack scenario.
      const raw = JSON.parse(localStorage.getItem(LS.preview) || "null");
      if (raw?.version === 4 && raw.input && typeof raw.input === "object") {
        const input = { ...applyScenarioInput(raw.input.scenario || "movie"), ...raw.input };
        input.parsed = { ...PREVIEW_PARSED_DEFAULTS, ...(raw.input.parsed || {}) };
        input.metadata = { ...PREVIEW_METADATA_DEFAULTS, ...(raw.input.metadata || {}) };
        return input;
      }
    } catch {}
    return applyScenarioInput("movie");
  });
  const [onlyUsed, setOnlyUsed] = useState(false);
  const [scenarioPreview, setScenarioPreview] = useState(null);
  const scenarioPreviewTimerRef = useRef(null);
  // Delete confirmation — every saved-template deletion routes through this
  // dialog so a mistapped ✕ can never wipe a template.
  const [deleteConfirm, setDeleteConfirm] = useState(null);

  const [copyState, setCopyState] = useState("Copy Addon URL");
  const [qualityDrawerOpen, setQualityDrawerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("overview");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem(LS.sidebar) === "collapsed");
  const [mobileOpen, setMobileOpen] = useState(false);

  // Real-time status for every source (monitor + passive telemetry), 30s poll
  const [statusData, setStatusData] = useState(null);
  const [statusRefreshing, setStatusRefreshing] = useState(false);
  // Task 130: true while a user-forced live re-check runs — the Zap button
  // spins for the whole sweep and statuses refresh as each probe lands.
  const [sweepRunning, setSweepRunning] = useState(false);
  const statusPollRef = useRef(null);

  // Local config versions (Account tab) — real snapshots, real links.
  const [localVersions, setLocalVersions] = useState(() => {
    try {
      const raw = localStorage.getItem(LS.versions);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  });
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
  // Task 131: the Activated marker is REAL state, not a 2.5s flash — it is
  // persisted (survives reloads) and stays on the version the user activated
  // LAST. Task 132: editing settings does NOT clear it anymore (the old
  // divergence auto-clear is what kept unselecting it) — instead the
  // activated card grows a "Save this change" action while the live settings
  // differ from its snapshot. The marker only moves when another version is
  // activated and disappears when its own version is deleted.
  const [activatedVersionId, setActivatedVersionId] = useState(() => {
    try { return localStorage.getItem(LS.activeVersion) || null; } catch { return null; }
  });
  const activatePushRef = useRef(false);
  const [savedVersionFlash, setSavedVersionFlash] = useState(null);
  function clearActivatedVersion() {
    setActivatedVersionId(null);
    try { localStorage.removeItem(LS.activeVersion); } catch {}
  }
  // Keep the marker honest about EXISTENCE only: if the activated version is
  // gone from the list (deleted), the marker goes with it.
  useEffect(() => {
    if (!activatedVersionId) return;
    if (localVersions.length && !localVersions.some((v) => v.id === activatedVersionId)) clearActivatedVersion();
  }, [activatedVersionId, localVersions]);
  // ── Task 192: UUID credential account (AIOMetadata-parity, Neon-backed) ──
  // Memory-only auth, same as the reference page: the UUID + password live for
  // the page session; the CONFIG lives server-side (Neon via /api/config/{save,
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
  const [account, setAccount] = useState({ uuid: "", password: "", authed: false });
  const [accountMsg, setAccountMsg] = useState(null);
  const [accountTick, setAccountTick] = useState(0);
  const [requiresAddonPassword, setRequiresAddonPassword] = useState(false);
  const [accountAddonPassword, setAccountAddonPassword] = useState("");
  // ── Task 194: AIO-metadata-parity save/login flow (dialogs) ──
  // Same hook block as the account state ON PURPOSE (Task 193 lesson): every
  // hook lives ABOVE any render-phase consumer, and none of the new states is
  // read by a useMemo factory anyway.
  const [pwDialogOpen, setPwDialogOpen] = useState(false);   // Create Password
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pw1Show, setPw1Show] = useState(false);
  const [pw2Show, setPw2Show] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);         // Load Saved Configuration
  const [loginUuid, setLoginUuid] = useState("");
  const [loginPw, setLoginPw] = useState("");
  const [loginPwShow, setLoginPwShow] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [loadingCfg, setLoadingCfg] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  // ── Task 195: Configure (gear) deep link from an INSTALLED account addon ──
  // Stremio opens <install-url minus manifest.json>/configure — for account
  // installs that is /stremio/<uuid>/configure (or /<uuid>/configure). Parse
  // the UUID out of the path; when present the page auto-opens the Load
  // Saved Configuration dialog with the UUID LOCKED (grayed, exactly like the
  // reference flow) so only the password is asked for the uuid that installed
  // the addon.
  const urlConfigUuid = (() => {
    try {
      const m = /^\/(?:stremio\/)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/configure\/?$/i.exec(window.location.pathname);
      return m ? m[1].toLowerCase() : null;
    } catch { return null; }
  })();
  const [loginUuidLocked, setLoginUuidLocked] = useState(false);
  const urlLoginPromptedRef = useRef(false);
  useEffect(() => {
    fetch("/api/config/addon-info").then((r) => r.json()).then((j) => {
      setRequiresAddonPassword(!!j?.requiresAddonPassword);
    }).catch(() => {});
  }, []);
  // Task 132: is the live config different from the activated version's
  // saved snapshot? Drives the "Save this change" button (activated card
  // only). Order-independent value compare, sync_id excluded.
  const activatedVersionDirty = useMemo(() => {
    if (!activatedVersionId || !sourcesReady || !selectedSources) return false;
    const version = localVersions.find((v) => v.id === activatedVersionId);
    if (!version || !version.config) return false;
    const stableString = (cfg) => JSON.stringify(Object.keys(cfg).sort().map((k) => [k, cfg[k]]));
    const live = buildConfig(); delete live.sync_id;
    const saved = { ...version.config }; delete saved.sync_id;
    return stableString(live) !== stableString(saved);
  }, [activatedVersionId, localVersions, selectedSources, selectedQualities, subtitlesDisabled, disableDirect, qualityLimits, groupBy, sortBy, providerOrder, maxTimeout, minSizeGb, maxSizeGb, committedFormatter, sourcesReady]);
  // Task 124: per-version install URLs, precomputed so Copy never awaits
  // inside the click gesture (the clipboard fix), refreshed when versions
  // change (a saved version carries its own sync_id in its config).
  const versionUrlsRef = useRef(new Map());
  useEffect(() => {
    const map = versionUrlsRef.current;
    for (const v of localVersions) {
      if (!v?.id || map.has(v.id) || !v.config) continue;
      manifestPath({ ...(v.config || {}), sync_id: v.id })
        .then((path) => map.set(v.id, new URL(path, window.location.origin).href))
        .catch(() => {});
    }
  }, [localVersions]);

  // ── data loads ──
  useEffect(() => {
    let cancelled = false;
    fetch("/sources.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("registry"))))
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
      .catch(() => { if (!cancelled) setSourcesReady(true); });
    return () => { cancelled = true; };
  }, []);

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

  // Task 130: the refresh button must trigger a REAL live re-check of every
  // source — not just re-render cached telemetry. POSTs /api/status/refresh
  // (server starts a fast sequential probe sweep) and keeps polling
  // /api/status every 4s while `sweeping` is true, so statuses update live
  // per source as each probe lands. Spins until the sweep finishes.
  const forceRefreshStatus = useCallback(async () => {
    if (sweepRunning) return;
    setSweepRunning(true);
    try {
      const r = await fetch("/api/status/refresh", { method: "POST" });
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

  // ── theme ──
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#101114" : "#f4f6fa");
    localStorage.setItem(LS.theme, theme);
  }, [theme]);

  // ── formatter preview (debounced; server renders the real engine) ──
  async function runFormatterPreview(name, description) {
    // Task 102: empty templates still fetch — the server renders the sample
    // cards through the native builder so the Default preset previews the
    // real pre-UI format instead of going blank.
    const seq = ++formatterPreviewSeqRef.current;
    try {
      const response = await fetch("/api/formatter-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description }),
      });
      const result = await response.json().catch(() => ({}));
      if (seq !== formatterPreviewSeqRef.current) return; // a newer request owns the card
      setFormatterPreview(result.ok ? result : `Error: ${result.error || "preview failed"}`);
      setFormatterPreviewLoading(false);
    } catch {
      if (seq !== formatterPreviewSeqRef.current) return;
      setFormatterPreview("Error: preview failed");
      setFormatterPreviewLoading(false);
    }
  }
  function scheduleFormatterPreview(overrides) {
    const name = overrides?.name ?? formatterName;
    const description = overrides?.description ?? formatterDescription;
    setFormatterPreviewLoading(true);
    if (formatterPreviewTimerRef.current) clearTimeout(formatterPreviewTimerRef.current);
    formatterPreviewTimerRef.current = setTimeout(() => runFormatterPreview(name, description), 400);
  }
  useEffect(() => {
    scheduleFormatterPreview();
    scheduleScenarioPreview();
    return () => { if (formatterPreviewTimerRef.current) clearTimeout(formatterPreviewTimerRef.current); };
  }, [formatterName, formatterDescription]);
  // Preview-input edits (and switching scenarios) refresh the scenario card.
  useEffect(() => {
    scheduleScenarioPreview();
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
    setFormatterName(preset.name);
    setFormatterDescription(preset.description);
    setCommittedFormatter({ name: preset.name, description: preset.description }); // Task 170: a preset chip IS a press — it applies
    setFormatterPreset(presetKey);
    setActiveTemplateId(null);
    rememberEditingSaved(null); // Task 169: preset chips never offer in-place saves — only saved formats do
    setEditorBaseline({ name: preset.name, description: preset.description });
    scheduleFormatterPreview({ name: preset.name, description: preset.description });
  }

  // Task 136: Import in the Editor — a REAL file pick from the phone/computer.
  // Every usable format in the selected file(s) lands in the Saved library
  // (deduped by template pair) and the FIRST one is applied to the editor
  // immediately, so importing a shared formatter is one tap: pick file → it
  // renders. Shapes: {name,description}, {templates:[…]}, [{…},…], several
  // files at once.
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
    const seenKey = (t) => `${t.name}\u0000${t.description}`;
    const idByKey = new Map(savedTemplates.map((t) => [seenKey(t), t.id]));
    const added = [];
    let applied = null;
    for (const { base, templates } of imported) {
      templates.forEach((tpl, i) => {
        const key = seenKey(tpl);
        const existingId = idByKey.get(key);
        const entry = {
          id: existingId || `t${Date.now()}f${added.length}${Math.random().toString(36).slice(2, 6)}`,
          label: tpl.label || `${base}${templates.length > 1 ? ` ${i + 1}` : ""}`,
          name: tpl.name, description: tpl.description,
          savedAt: new Date().toISOString(),
        };
        if (!existingId) { idByKey.set(key, entry.id); added.push(entry); }
        if (!applied) applied = entry;
      });
    }
    if (added.length) persistTemplates([...savedTemplates, ...added]);
    setFormatterName(applied.name);
    setFormatterDescription(applied.description);
    setCommittedFormatter({ name: applied.name, description: applied.description }); // Task 170: import-apply IS a press — it applies
    setFormatterPreset(null);
    setActiveTemplateId(applied.id);
    rememberEditingSaved(applied.id); // Task 169: the applied import IS a saved-library entry — editing it can update it in place
    setEditorBaseline({ name: applied.name, description: applied.description });
    scheduleFormatterPreview({ name: applied.name, description: applied.description });
    const failed = errors.length ? ` (${errors.length} file${errors.length === 1 ? "" : "s"} failed)` : "";
    const msg = added.length
      ? `Imported ${added.length} format${added.length === 1 ? "" : "s"} from ${imported.length} file${imported.length === 1 ? "" : "s"}${failed} — applied "${applied.label}".`
      : `Already in your saved formats — applied "${applied.label}".`;
    setFormatterImportOk(true);
    setFormatterImportMsg(msg);
    setTemplateLibraryMsg(msg);
  }
  // Task 103: editor Export — same file shape the reference page writes
  // (pretty-printed { name, description } as formatter.json).
  function exportFormatterFile() {
    const data = { name: formatterName, description: formatterDescription };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "formatter.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setTemplateLibraryMsg("Exported formatter.json.");
  }

  // ── Task 100: saved-template library (no limit) ──
  useEffect(() => {
    let list = [];
    try {
      const raw = localStorage.getItem(LS.savedTemplates);
      list = raw ? JSON.parse(raw) : [];
      list = Array.isArray(list) ? list.filter((t) => t && typeof t.name === "string" && typeof t.description === "string") : [];
    } catch { list = []; }
    setSavedTemplates(list);
    // Task 107: if the restored config's templates exactly match a saved
    // format, that format starts out as the applied/selected one.
    const hit = list.find((t) => t.name === formatterName && t.description === formatterDescription);
    if (hit) setActiveTemplateId(hit.id);
    // Task 169: restore the editing provenance across reloads — if the page
    // closed while a saved format was loaded (possibly with UNSAVED edits,
    // which ride the dedicated draft key), the Modified pill re-offers
    // "Save modified" instead of stranding the edit. Task 170: the draft
    // NEVER touched the live config — the committed pair the addons render
    // is intact until a real save press.
    try {
      const rememberedId = localStorage.getItem(LS.editingTemplate);
      if (rememberedId && list.some((t) => t.id === rememberedId)) setEditingSavedId(rememberedId);
      else if (rememberedId) localStorage.removeItem(LS.editingTemplate);
    } catch {}
    // Task 149: the restored config pair is the initial "applied" baseline —
    // the Modified pill only lights up once the user actually diverges.
    setEditorBaseline({ name: formatterName, description: formatterDescription });
  }, []);
  function persistTemplates(list) {
    setSavedTemplates(list);
    try { localStorage.setItem(LS.savedTemplates, JSON.stringify(list)); } catch {}
  }
  // Task 109: the Saved tab no longer carries its own inline save controls
  // (the old label input + quick-save button are gone) — the ONE saving flow
  // is the Save button beside Export JSON in the Editor, which opens the
  // naming dialog. Export moved into each saved row (⤓ beside ✎), one file
  // per format, so the old bulk-export button is gone too.
  function exportTemplateFile(id) {
    const entry = savedTemplates.find((t) => t.id === id);
    if (!entry) return;
    const payload = {
      app: "PhoeniX", kind: "formatter-templates", version: 1,
      exportedAt: new Date().toISOString(),
      templates: [{ id: entry.id, label: entry.label, name: entry.name, description: entry.description, savedAt: entry.savedAt }],
    };
    const safe = (entry.label || "format").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "format";
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `phoenix-format-${safe}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setTemplateLibraryMsg(`Exported "${entry.label}" as a JSON file.`);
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
      }
      setRenameDialogId(null);
      setSaveDialogOpen(false);
      return;
    }
    const entry = {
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
    setTemplateLibraryMsg(`Saved "${label}" — applied and selected in your saved formats.`);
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
    persistTemplates(savedTemplates.map((t) => (t.id === entry.id ? { ...t, name: formatterName, description: formatterDescription, savedAt: new Date().toISOString() } : t)));
    setActiveTemplateId(entry.id);
    setEditorBaseline({ name: formatterName, description: formatterDescription });
    setCommittedFormatter({ name: formatterName, description: formatterDescription }); // Task 170: THE press that makes the modified pair live
    setFormatterImportOk(true);
    setFormatterImportMsg(`Updated "${entry.label}" — your modified templates are saved in that format.`);
    setTemplateLibraryMsg(`Updated "${entry.label}" with your modified templates.`);
    queueServerSync();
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
    try {
      const parsed = JSON.parse(await file.text());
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
      if (added.length) persistTemplates([...savedTemplates, ...added]);
      setTemplateLibraryMsg(added.length
        ? `Imported ${added.length} template${added.length === 1 ? "" : "s"}${skipped ? ` (${skipped} skipped)` : ""}.`
        : `Nothing new imported${skipped ? ` (${skipped} skipped)` : ""}.`);
    } catch {
      setTemplateLibraryMsg("Import failed — that file is not valid JSON.");
    }
  }

  // ── Task 103: scenario-driven preview (reference PreviewInput shape) ──
  // Persist the edited preview input (bump the stored version when the shape
  // changes — stale entries fall back to the default movie input).
  useEffect(() => {
    try { localStorage.setItem(LS.preview, JSON.stringify({ version: 4, input: previewInput })); } catch {}
  }, [previewInput]);
  function updatePreview(partial) {
    setPreviewInput((prev) => ({ ...prev, ...partial }));
  }
  function updateParsed(key, value) {
    setPreviewInput((prev) => ({ ...prev, parsed: { ...prev.parsed, [key]: value } }));
  }
  function updateMetadataField(key, value) {
    setPreviewInput((prev) => ({ ...prev, metadata: { ...prev.metadata, [key]: value } }));
  }
  function applyScenario(id) {
    // A scenario replaces the whole input, so switching never leaves stale
    // values behind (same semantics as the reference preview).
    setPreviewInput(applyScenarioInput(id));
  }
  function resetPreview() {
    // Same-to-same with the reference Reset: restores ALL preview inputs (the
    // default movie scenario), not just the current scenario's edits.
    setPreviewInput(applyScenarioInput("movie"));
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
    // The endpoint fills stream.name/title through the REAL native builders,
    // so the Default pass-through pair previews the native look.
    const seq = ++scenarioPreviewSeqRef.current;
    try {
      const response = await fetch("/api/formatter-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description, samples: scenarioPreviewSamples(input) }),
      });
      const result = await response.json().catch(() => ({}));
      if (seq !== scenarioPreviewSeqRef.current) return; // a newer request owns the card
      setScenarioPreview(result.ok ? result : `Error: ${result.error || "preview failed"}`);
    } catch {
      if (seq !== scenarioPreviewSeqRef.current) return;
      setScenarioPreview("Error: preview failed");
    }
  }
  function scheduleScenarioPreview(overrides) {
    const name = overrides?.name ?? formatterName;
    const description = overrides?.description ?? formatterDescription;
    const input = overrides?.input ?? previewInput;
    if (scenarioPreviewTimerRef.current) clearTimeout(scenarioPreviewTimerRef.current);
    scenarioPreviewTimerRef.current = setTimeout(() => runScenarioPreview(name, description, input), 400);
  }
  // ── scenario field components (reference labels; each binds to one
  // PreviewInput path via a setter) ──
  function fieldSetter(section, key) {
    return section === "metadata" ? (v) => updateMetadataField(key, v)
      : section === "parsed" ? (v) => updateParsed(key, v)
      : (v) => updatePreview({ [key]: v });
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
    return h("label", { key, className: "scenario-field" },
      h("span", { className: "scenario-field-label" }, label),
      h("select", { value: String(fieldGetter(section, key) ?? ""), onChange: (e) => fieldSetter(section, key)(e.target.value), "aria-label": label },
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
  const activeFilterCount = (hasMinSize ? 1 : 0) + (hasMaxSize ? 1 : 0);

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
    // 1080p toggle", so deselecting 1440p must still send res_1440=off.
    for (const quality of qualities) {
      config[quality.key] = selectedQualities[quality.key] ? "on" : "off";
    }
    if (subtitlesDisabled) config.subtitles_disabled = "on";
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
    if (committedFormatter.name && committedFormatter.name.trim()) config.formatter_name = committedFormatter.name;
    if (committedFormatter.description && committedFormatter.description.trim()) config.formatter_description = committedFormatter.description;
    for (const [limitKey, limit] of Object.entries(qualityLimits)) {
      if (limit > 0 || limit === 0) config[`quality_limit_${limitKey}`] = String(limit);
    }
    return config;
  }

  function saveToLocalStorage() {
    try {
      // Task 170: LS.config keeps the COMMITTED formatter pair — the one
      // actually applied — so a reload can never mistake an unsaved draft
      // for a saved setting. The draft (if the editor pair differs) rides
      // its own key and is restored into the EDITOR only.
      localStorage.setItem(LS.config, JSON.stringify({
        selectedSources, selectedQualities, subtitlesDisabled, disableDirect,
        qualityLimits, groupBy, sortBy, providerOrder, maxTimeout,
        minSizeGb, maxSizeGb, formatter_name: committedFormatter.name, formatter_description: committedFormatter.description,
      }));
      const liveEqualsCommitted = formatterName === committedFormatter.name && formatterDescription === committedFormatter.description;
      if (liveEqualsCommitted) localStorage.removeItem(LS.formatterDraft);
      else localStorage.setItem(LS.formatterDraft, JSON.stringify({ name: formatterName, description: formatterDescription }));
    } catch {}
  }

  // Autosave on every change (once sources are loaded)
  const skipFirstAutosaveRef = useRef(true);
  // Task 124: AUTO-SYNC — debounced POST of the live config under the stable
  // sync id. This is what makes an ALREADY-INSTALLED addon pick up every UI
  // change: the server store wins over the URL-embedded bootstrap, so the
  // next manifest/stream request the player makes uses the new settings —
  // no re-add needed. Also refreshes the precomputed install URL.
  const serverSyncTimerRef = useRef(null);
  const lastSyncedConfigRef = useRef("");
  const syncRetryCountRef = useRef(0); // Task 177: bounded auto-sync retries
  const installUrlTimerRef = useRef(null);
  // Task 129: track the last auto-sync POST outcome so the Overview card can
  // show the pengu.uk-style status row: ✓ All changes saved / ✗ Not synced.
  // Every config-store POST (debounced or immediate) updates it.
  // Task 157: the initial state is "synced" (nothing unsaved on a fresh load).
  // The old "pending" initial never resolved unless the user changed something
  // (the only trigger for a store POST), so the Overview card sat at
  // "Syncing…" forever. "pending" is now a real transient: set when a POST
  // actually fires, shown as "Saving…", and always resolved by its outcome.
  const [syncState, setSyncState] = useState("synced"); // synced | pending | failed
  function trackSync(res) {
    setSyncState(res && res.ok ? "synced" : "failed");
    // Task 177: retry a failed sync — a Render cold-start 503 / net blip used
    // to leave the store stale forever (the dedupe ref only updates on
    // SUCCESS now, so the same payload is eligible again; without a retry
    // timer it would still wait for an unrelated edit).
    if (!res || !res.ok) scheduleSyncRetry();
    else syncRetryCountRef.current = 0;
  }
  function trackSyncError() {
    setSyncState("failed");
    scheduleSyncRetry();
  }
  const SYNC_MAX_BYTES = 60000; // store rejects > 64KB (configSync MAX_CONFIG_BYTES); stay under with headroom
  function syncTooLarge(json) {
    try { return new Blob([json]).size > SYNC_MAX_BYTES; } catch { return json.length > SYNC_MAX_BYTES; }
  }
  function scheduleSyncRetry() {
    try {
      if (syncRetryCountRef.current >= 3) return; // bounded — the status pill stays "✗ Not synced" past this
      syncRetryCountRef.current += 1;
      if (serverSyncTimerRef.current) window.clearTimeout(serverSyncTimerRef.current);
      serverSyncTimerRef.current = window.setTimeout(() => {
        serverSyncTimerRef.current = null;
        queueServerSync();
      }, 5000);
    } catch {}
  }
  function postSync(config, json) {
    // Task 177: the dedupe ref now records the payload ONLY on success —
    // setting it before the fetch resolved meant a failed POST (cold start
    // 503, 413 body limit, store rejection) marked that exact config as
    // already-synced and it was NEVER retried while the store kept the
    // previous snapshot — the "either not syncing" report class.
    setSyncState("pending");
    fetch(`/api/config/${config.sync_id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: json,
      keepalive: true,
    }).then((res) => {
      if (res && res.ok) lastSyncedConfigRef.current = json;
      trackSync(res);
    }).catch(trackSyncError);
  }
  function queueServerSync() {
    if (serverSyncTimerRef.current) window.clearTimeout(serverSyncTimerRef.current);
    serverSyncTimerRef.current = window.setTimeout(() => {
      serverSyncTimerRef.current = null;
      try {
        const config = buildConfig();
        const json = JSON.stringify(config);
        if (json === lastSyncedConfigRef.current) return;
        // Task 177: the store rejects configs over 64KB while the UI happily
        // builds them (20KB per formatter template alone) — the POST used to
        // fail with a generic "not synced" and no reason. Surface the cause.
        if (syncTooLarge(json)) {
          console.error("[sync] configuration exceeds the 64KB sync-store limit — shorten your formatter templates (they are the largest contributor)");
          setSyncState("failed");
          return;
        }
        postSync(config, json);
      } catch {}
    }, 1200);
  }
  function pushServerSyncNow() {
    try {
      if (serverSyncTimerRef.current) { window.clearTimeout(serverSyncTimerRef.current); serverSyncTimerRef.current = null; }
      const config = buildConfig();
      const json = JSON.stringify(config);
      if (json === lastSyncedConfigRef.current) { setSyncState("synced"); return; }
      if (syncTooLarge(json)) {
        console.error("[sync] configuration exceeds the 64KB sync-store limit — shorten your formatter templates (they are the largest contributor)");
        setSyncState("failed");
        return;
      }
      postSync(config, json);
    } catch {}
  }
  useEffect(() => {
    if (skipFirstAutosaveRef.current) {
      skipFirstAutosaveRef.current = false;
      return;
    }
    if (!sourcesReady) return;
    saveToLocalStorage();
    // Task 130: an activation restores many states at once — when that
    // happens, push the restored config to the store IMMEDIATELY (no 1.2s
    // debounce) so the installed addon switches to the activated version
    // right away. Normal edits keep the debounced path.
    if (activatePushRef.current) {
      activatePushRef.current = false;
      pushServerSyncNow();
    } else {
      queueServerSync();
    }
  }, [selectedSources, selectedQualities, subtitlesDisabled, disableDirect, qualityLimits, groupBy, sortBy, providerOrder, maxTimeout, minSizeGb, maxSizeGb, formatterName, formatterDescription, committedFormatter, sourcesReady]);

  function accountApplyAuth(uuid, password) {
    accountRef.current = { uuid, sid: "u" + String(uuid).replace(/-/g, "") };
    setAccount({ uuid, password: password || "", authed: true });
    // Task 194: the DEVICE sync id is no longer overwritten with the account
    // sid (the Task 192 behavior) — a browser can hold several saved
    // configurations, and clobbering the device id made the pre-account
    // install URL drift. buildConfig() stamps the account sid while a session
    // is open; on sign-out the device id returns untouched.
    rememberSavedAccount(uuid);
    setAccountTick((t) => t + 1);
  }
  // Task 194: local record of every configuration this browser saved or
  // loaded — the durable copies live in the Neon database under their own
  // UUIDs; this is the browser-side registry ("save in local AND server").
  function rememberSavedAccount(uuid) {
    try {
      const raw = JSON.parse(localStorage.getItem(LS.savedAccounts) || "[]");
      const next = Array.isArray(raw) ? raw.filter((e) => e && e.uuid !== uuid) : [];
      next.push({ uuid, at: Date.now() });
      while (next.length > 50) next.shift();
      localStorage.setItem(LS.savedAccounts, JSON.stringify(next));
    } catch {}
  }
  function copyPlain(text, field) {
    const done = () => { setCopiedField(field); window.setTimeout(() => setCopiedField((f) => (f === field ? null : f)), 1400); };
    try {
      if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(text).then(done, done); return; }
    } catch {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      document.execCommand("copy"); document.body.removeChild(ta);
    } catch {}
    done();
  }
  // Task 194: requestSave — same-to-same with the reference SaveContext:
  // an open session saves straight to ITS uuid (update-in-place); otherwise
  // the Create Password dialog opens and the server mints a BRAND-NEW uuid
  // for this configuration (never reused).
  function requestSave() {
    if (!canGenerate || savingCfg) return;
    setAccountMsg(null);
    if (accountRef.current?.uuid) { void saveToAccount(); }
    else { setPw1(""); setPw2(""); setPw1Show(false); setPw2Show(false); setPwDialogOpen(true); }
  }
  async function saveToAccount() {
    setSavingCfg(true); setAccountMsg(null);
    try {
      const config = buildConfig();
      const res = await fetch(`/api/config/update/${encodeURIComponent(accountRef.current.uuid)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config, password: account.password, baseVersion: accountBaseRef.current || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.status === 409) { setAccountMsg({ kind: "err", text: j?.error || "This configuration changed on another device — load it first, then save again." }); setSavingCfg(false); return; }
      if (!res.ok) { setAccountMsg({ kind: "err", text: j?.error || `Save failed (${res.status}).` }); setSavingCfg(false); return; }
      accountBaseRef.current = Number(j.configVersion) || accountBaseRef.current;
      pushServerSyncNow();
      setAccountMsg({ kind: "ok", text: "Configuration saved — every device using this UUID is up to date." });
    } catch (e) { setAccountMsg({ kind: "err", text: "Save failed: " + (e?.message || e) }); }
    setSavingCfg(false);
  }
  async function createConfiguration() {
    if (savingCfg || pw1.length < 6 || pw1 !== pw2) return;
    setSavingCfg(true); setAccountMsg(null);
    try {
      const res = await fetch("/api/config/save", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: buildConfig(), password: pw1, addonPassword: accountAddonPassword || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setAccountMsg({ kind: "err", text: j?.error || `Save failed (${res.status}).` }); setSavingCfg(false); return; }
      accountBaseRef.current = Number(j.configVersion) || null;
      accountApplyAuth(j.userUUID, pw1);
      pushServerSyncNow();
      setPwDialogOpen(false); setPw1(""); setPw2("");
      setAccountMsg({ kind: "ok", text: "Configuration saved to the database under a fresh UUID. Store the UUID and password somewhere safe — you need both to get back in." });
    } catch (e) { setAccountMsg({ kind: "err", text: "Save failed: " + (e?.message || e) }); }
    setSavingCfg(false);
  }
  function openLogin(prefillUuid) {
    setLoginUuid(prefillUuid || ""); setLoginPw(""); setLoginPwShow(false); setAccountMsg(null);
    setLoginUuidLocked(false);
    setLoginOpen(true);
  }
  async function loadConfiguration() {
    const uuid = loginUuid.trim();
    if (loadingCfg || !uuid || !loginPw) return;
    setLoadingCfg(true); setAccountMsg(null);
    try {
      const res = await fetch(`/api/config/load/${encodeURIComponent(uuid)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: loginPw, addonPassword: accountAddonPassword || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setAccountMsg({ kind: "err", text: j?.error || `Load failed (${res.status}).` }); setLoadingCfg(false); return; }
      applyServerConfig(j.config || {});
      accountBaseRef.current = Number(j.config?.configVersion) || null;
      accountApplyAuth(j.userUUID || uuid, loginPw);
      pushServerSyncNow();
      setLoginOpen(false); setLoginPw("");
      setAccountMsg({ kind: "ok", text: "Configuration loaded — this device now syncs with that UUID." });
    } catch (e) { setAccountMsg({ kind: "err", text: "Load failed: " + (e?.message || e) }); }
    setLoadingCfg(false);
  }
  function accountSignOut() {
    accountRef.current = { uuid: null, sid: null };
    accountBaseRef.current = null;
    setAccount({ uuid: "", password: "", authed: false });
    setAccountTick((t) => t + 1);
    setAccountMsg({ kind: "ok", text: "Signed out on this page (the saved configuration stays in the database; installed addons keep working)." });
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
  }, [selectedSources, selectedQualities, subtitlesDisabled, disableDirect, qualityLimits, groupBy, sortBy, providerOrder, maxTimeout, minSizeGb, maxSizeGb, formatterName, formatterDescription, committedFormatter, sourcesReady, accountTick]);

  // Task 132: keep the Activated marker on the version the user activated
  // LAST — editing settings never unselects it. The old divergence auto-clear
  // (which reset the marker to "Activate" on every change) is REMOVED; the
  // activated card now offers "Save this change" instead (see
  // activatedVersionDirty / saveChangesToVersion).

  function toggleSource(key) {
    setSelectedSources((value) => ({ ...value, [key]: !value[key] }));
  }
  function applyPreset(ids) {
    const next = {};
    for (const provider of providers()) next[provider.key] = ids.includes(provider.id);
    setSelectedSources(next);
  }
  function isPresetActive(preset) {
    return providers().every(({ id, key }) => Boolean(selectedSources?.[key]) === preset.ids.includes(id));
  }
  function clearAll() {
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
  function handleQualityLimitChange(limitKey, limit) {
    setQualityLimits((prev) => {
      if (limit === "") {
        const next = { ...prev };
        delete next[limitKey];
        return next;
      }
      return { ...prev, [limitKey]: limit };
    });
  }

  const selectedProvidersList = providers().filter(({ key }) => selectedSources?.[key]);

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
  // Task 124: installAddon + copyAddonUrl push the config to the sync store
  // FIRST (keepalive POST — survives the navigation), so the very install is
  // already live-synced: change the UI later → the installed addon updates.
  function installAddon() {
    if (!canGenerate) return;
    saveToLocalStorage();
    pushServerSyncNow();
    // Task 194: an open session installs the ACCOUNT URL — the same UUID
    // resolves the same server-side config on every device. The embedded
    // segment URL stays the pre-account fallback.
    if (accountRef.current?.uuid) {
      window.location.href = `stremio://${window.location.host}/stremio/${accountRef.current.uuid}/manifest.json`;
      return;
    }
    const config = buildConfig();
    manifestPath(config).then((path) => {
      window.location.href = `stremio://${window.location.host}${path}`;
    }).catch(() => {});
  }

  function copyAddonUrl() {
    if (!canGenerate) return;
    saveToLocalStorage();
    // Pengu.uk functioning: persistence starts WITHOUT awaiting so the
    // clipboard write below runs synchronously inside the click gesture.
    pushServerSyncNow();
    const finish = (state, ms = 1600) => {
      setCopyState(state);
      window.setTimeout(() => setCopyState("Copy Addon URL"), ms);
    };
    // Clipboard-write fully blocked (rare strict webviews): no URL box is
    // shown anywhere anymore — surface the failure on the button itself.
    const manualFallback = () => finish("Copy failed — try again", 2400);
    // Legacy chain when ClipboardItem is unavailable or rejected: the
    // iOS-hardened execCommand textarea first (strict webviews), then the
    // async Clipboard API as backup.
    const legacyThenManual = () => {
      urlPromise.then((url) => {
        const res = copyTextSync(url);
        if (res.legacyOk) { finish("Copied"); return; }
        res.asyncOk.then((ok) => { if (ok) finish("Copied"); else manualFallback(); }).catch(manualFallback);
      }).catch(() => finish("Tap the button again to copy", 2200));
    };
    // Pengu.uk pattern: on mobile Safari/Chrome any await between the click
    // and clipboard.writeText drops the user activation. Passing a PROMISE
    // into ClipboardItem is the documented workaround — write() itself runs
    // synchronously in the click handler while the URL (precomputed when
    // available, compressed otherwise) resolves a tick later.
    const urlPromise = installUrl
      ? Promise.resolve(installUrl)
      : manifestPath(buildConfig()).then((path) => new URL(path, window.location.origin).href);
    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      try {
        navigator.clipboard
          .write([new ClipboardItem({ "text/plain": urlPromise.then((url) => new Blob([url], { type: "text/plain" })) })])
          .then(() => finish("Copied"))
          .catch(legacyThenManual);
        return;
      } catch { legacyThenManual(); return; }
    }
    legacyThenManual();
  }

  // ── local config versions ──
  function persistVersions(list) {
    setLocalVersions(list);
    try { localStorage.setItem(LS.versions, JSON.stringify(list)); } catch {}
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
        persistVersions(localVersions.map((v) => (v.id === versionRenameId ? { ...v, label } : v)));
      }
      setVersionRenameId(null);
      setVersionDialogOpen(false);
      return;
    }
    const config = buildConfig();
    const version = {
      id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      label,
      createdAt: new Date().toISOString(),
      config,
    };
    // Task 124 semantics kept: the version's OWN sync id, so its install
    // link live-syncs to that version's config, cross-device.
    version.config = { ...config, sync_id: version.id };
    try {
      fetch(`/api/config/${version.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(version.config),
        keepalive: true,
      }).catch(() => {});
    } catch {}
    persistVersions([...localVersions, version]);
    setVersionDialogOpen(false);
  }
  function installVersionLink(id) {
    setVersionError("");
    const version = localVersions.find((v) => v.id === id);
    if (!version) { setVersionError("Could not build that version's link."); return; }
    try {
      fetch(`/api/config/${version.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(version.config || {}), sync_id: version.id }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
    manifestPath({ ...(version.config || {}), sync_id: version.id }).then((path) => {
      window.location.href = `stremio://${window.location.host}${path}`;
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
    try {
      const payload = JSON.stringify({ ...(version.config || {}), sync_id: version.id });
      fetch(`/api/config/${version.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    } catch {}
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
  // Task 131: push one config payload into the store under SEVERAL sync ids.
  // Activation uses this so EVERY install the user has ever made from this
  // browser follows the activation — the Overview install (device sync id)
  // AND any addon added from a version-row link (that install's segment
  // carries the version id, so without this push it would stay pinned to the
  // version's save-time snapshot and never see activations).
  function pushConfigToSyncIds(config, ids) {
    const seen = new Set();
    for (const raw of ids) {
      const sid = String(raw || "").trim();
      if (!sid || !/^[a-zA-Z0-9_-]{4,48}$/.test(sid) || seen.has(sid)) continue;
      seen.add(sid);
      try {
        fetch(`/api/config/${sid}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...(config || {}), sync_id: sid }),
          keepalive: true,
        }).then(trackSync).catch(trackSyncError);
      } catch {}
    }
  }
  // Activate = restore EVERY saved option/source/format into the live UI and
  // sync the installed addon to it. Task 130: "Activated ✓" feedback + an
  // immediate store push (via activatePushRef in the autosave effect, because
  // the state setters above apply asynchronously).
  // Task 131: the Activated marker is PERSISTENT, and the activation is
  // pushed under EVERY known sync id so installs made from version links
  // follow activations too.
  // Task 132: the marker survives later edits — it only moves when another
  // version is activated, never when settings change.
  // Task 135: the DEVICE sync id is now pushed here unconditionally too —
  // previously it relied on the autosave effect re-running after the state
  // flush, which only happens when applyServerConfig actually CHANGED some
  // state. Activating a version whose snapshot already equals the live state
  // (re-activate after reload, re-activate after a server redeploy wiped the
  // store) fired NO device push, so the main install kept the store's stale
  // snapshot until an unrelated edit. Pushing here is idempotent with the
  // effect's push (same payload, last-write-wins).
  function activateVersion(id) {
    setVersionError("");
    const version = localVersions.find((v) => v.id === id);
    if (!version || !version.config) { setVersionError("That version is gone."); return; }
    applyServerConfig(version.config);
    activatePushRef.current = true;
    setActivatedVersionId(id);
    try { localStorage.setItem(LS.activeVersion, id); } catch {}
    // The snapshot IS the restored config (applyServerConfig just applied it);
    // the autosave effect pushes it under the device id after the state flush,
    // this covers every version id as well — plus the device id directly so
    // the push never depends on the state flush differing at all.
    pushConfigToSyncIds(version.config, [deviceSyncId(), ...localVersions.map((v) => v.id)]);
  }
  // Task 132: "Save this change" — offered ONLY on the activated version's
  // card while the live settings differ from its snapshot. Saves the current
  // settings INTO that version as its new full snapshot, updates its store
  // entry (so installs made from its link serve the update too), refreshes
  // the cached copy link, and keeps the Activated marker on it.
  function saveChangesToVersion(id) {
    setVersionError("");
    const version = localVersions.find((v) => v.id === id);
    if (!version) return;
    if (activatedVersionId !== id) return; // safety: activated card only
    const config = buildConfig();
    const updated = { ...version, config: { ...config, sync_id: version.id } };
    persistVersions(localVersions.map((v) => (v.id === id ? updated : v)));
    try {
      fetch(`/api/config/${version.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated.config),
        keepalive: true,
      }).then(trackSync).catch(trackSyncError);
    } catch {}
    // The embed-URL changed with the config — drop the stale cached link.
    versionUrlsRef.current.delete(version.id);
    manifestPath(updated.config)
      .then((path) => versionUrlsRef.current.set(version.id, new URL(path, window.location.origin).href))
      .catch(() => {});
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
    // Task 131: deleting the ACTIVE version clears the Activated marker too.
    if (activatedVersionId === versionDeleteConfirm.id) clearActivatedVersion();
    persistVersions(localVersions.filter((v) => v.id !== versionDeleteConfirm.id));
    setVersionDeleteConfirm(null);
  }

  // Apply a flat config map (a saved version) back into UI state — the local
  // equivalent of the reference page's server-config restore.
  function applyServerConfig(config) {
    if (!config || typeof config !== "object") return;
    const sources = {};
    for (const provider of providers()) {
      sources[provider.key] = config[provider.key] === "on" || config[provider.key] === true;
    }
    setSelectedSources(sources);
    const selectedQualitiesObj = {};
    for (const quality of qualities) {
      selectedQualitiesObj[quality.key] = config[quality.key] === "on" || config[quality.key] === true;
    }
    setSelectedQualities(selectedQualitiesObj);
    setSubtitlesDisabled(config.subtitles_disabled === "on" || config.subtitles_disabled === true);
    setDisableDirect(config.disable_direct === "on" || config.disable_direct === true);
    setGroupBy(config.group_by || "none");
    setSortBy(config.sort_by || "quality");
    setProviderOrder(
      typeof config.provider_order === "string" && config.provider_order.trim()
        ? config.provider_order.split(",").map((id) => id.trim()).filter(Boolean)
        : []
    );
    setMaxTimeout(config.max_timeout || 15);
    setMinSizeGb(config.min_size_gb != null && config.min_size_gb !== "" ? String(config.min_size_gb) : "");
    setMaxSizeGb(config.max_size_gb != null && config.max_size_gb !== "" ? String(config.max_size_gb) : "");
    // Task 169: a version activation IS an apply path for the formatter pair —
    // it re-bases the editor's dirty baseline (the stale one would light the
    // Modified pill against a pair the user never touched), clears the
    // applied marker and the saved-format provenance (no saved format owns
    // the editor's pair after the snapshot overwrote it).
    const fmtName = (config.formatter_name || "").trim() ? config.formatter_name : DEFAULT_FORMATTER_TEMPLATES.name;
    const fmtDesc = (config.formatter_description || "").trim() ? config.formatter_description : DEFAULT_FORMATTER_TEMPLATES.description;
    setFormatterName(fmtName);
    setFormatterDescription(fmtDesc);
    setCommittedFormatter({ name: fmtName, description: fmtDesc }); // Task 170: activation IS a press — the snapshot's pair becomes live
    setFormatterPreset(detectFormatterPreset(config.formatter_name || "", config.formatter_description || ""));
    setActiveTemplateId(null);
    rememberEditingSaved(null);
    setEditorBaseline({ name: fmtName, description: fmtDesc });
    const limits = {};
    for (const [key, value] of Object.entries(config)) {
      if (key.startsWith("quality_limit_")) {
        const providerId = key.slice("quality_limit_".length);
        limits[providerId] = Number(value);
      }
    }
    setQualityLimits(limits);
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
    { id: "status", label: "Status", icon: Gauge, badge: null },
    { id: "account", label: "Account", icon: Settings2, badge: localVersions.length ? String(localVersions.length) : null },
  ];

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

  // ── loading gate (sources registry) ──
  if (!sourcesReady || !selectedSources) {
    return h("div", { style: { minHeight: "100vh", display: "grid", placeItems: "center", background: "var(--bg)", color: "var(--muted)", gap: "12px" } },
      h("div", { style: { width: "36px", height: "36px", border: "3px solid var(--line)", borderTopColor: "var(--accent)", borderRadius: "999px", animation: "spin 0.7s linear infinite" } }),
      h("span", { style: { fontSize: "0.88rem", fontWeight: 600 } }, "Loading sources…"),
      h("style", null, "@keyframes spin{to{transform:rotate(360deg)}}"),
    );
  }

  const subtitleFor = (tabId) => tabId === "overview" ? "Install status & your settings"
    : tabId === "sources" ? `${selectedProviderCount} sources · ${selectedQualityCount} qualities`
    : tabId === "filtering" ? "Filesize bounds & stream filters"
    : tabId === "formatter" ? "Templates, saved formats & live preview"
    : tabId === "playback" ? "Subtitles, grouping & timeouts"
    : tabId === "status" ? "Provider health"
    : "Local versions & session";

  return h("div", { className: `app-layout${sidebarCollapsed ? " is-collapsed" : ""}` },
    // ── sidebar ──
    h("aside", { className: `sidebar${mobileOpen ? " is-open" : ""}` },
      h("div", { className: "sidebar-head" },
        h("a", { className: "sidebar-brand", href: "/" },
          h("img", { src: ICON, alt: "" }),
          h("span", { className: "sidebar-brand-text" },
            h("span", { className: "brand-name" }, "PhoeniX"),
            h("span", { className: "brand-subtitle" }, "Source control"),
          ),
        ),
        h("button", { className: "collapse-btn", onClick: () => { if (window.innerWidth <= 980) { setMobileOpen((v) => !v); } else { setSidebarCollapsed((v) => !v); localStorage.setItem(LS.sidebar, !sidebarCollapsed ? "collapsed" : "expanded"); } }, "aria-label": sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar", title: sidebarCollapsed ? "Expand" : "Collapse" },
          h(Menu, { size: 16 }),
        ),
      ),
      h("nav", { className: "sidebar-nav", "aria-label": "Dashboard sections" },
        h("div", { className: "nav-label" }, "Configure"),
        tabs.map((tab) => h("button", {
          key: tab.id, className: `nav-item${activeTab === tab.id ? " is-active" : ""}`,
          onClick: () => { setActiveTab(tab.id); setMobileOpen(false); },
          "aria-current": activeTab === tab.id ? "page" : undefined,
          title: sidebarCollapsed ? tab.label : undefined,
        },
          h(tab.icon, { size: 18, strokeWidth: 2 }),
          h("span", null, tab.label),
          tab.badge ? h("span", { className: "nav-badge" }, tab.badge) : null,
        )),
      ),
      h("div", { className: "sidebar-foot" },
        accountRef.current?.uuid
          ? h("div", { className: "account-chip", style: { borderStyle: "dashed" } },
              h("span", { className: "account-avatar", style: { background: "var(--surface-3)", color: "var(--success)" } }, h(AccountIcon, { size: 16 })),
              h("div", { className: "account-meta" },
                h("span", { className: "account-name" }, "Saved configuration"),
                h("span", { className: "account-sub" }, `${String(accountRef.current.uuid).slice(0, 8)}… · Stored in database`),
              ),
            )
          : h("div", { className: "account-chip", style: { borderStyle: "dashed" } },
              h("span", { className: "account-avatar", style: { background: "var(--surface-3)", color: "var(--subtle)" } }, h(Settings2, { size: 16 })),
              h("div", { className: "account-meta" },
                h("span", { className: "account-name" }, "Local config"),
                h("span", { className: "account-sub" }, "Saved in this browser"),
              ),
            ),
      ),
    ),
    h("div", { className: `drawer-backdrop${mobileOpen ? " is-open" : ""}`, onClick: () => setMobileOpen(false), "aria-hidden": "true" }),

    // ── main column ──
    h("div", { className: "main-col" },
      h("header", { className: "topbar" },
        h("div", { className: "topbar-left" },
          h("button", { className: "topbar-hamburger", onClick: () => setMobileOpen((v) => !v), "aria-label": "Toggle navigation", "aria-expanded": mobileOpen },
            h(Menu, { size: 18 }),
          ),
          h("div", { className: "topbar-title" },
            h("h1", null, tabs.find((t) => t.id === activeTab)?.label || "Overview"),
            h("p", null, subtitleFor(activeTab)),
          ),
        ),
        h("div", { className: "top-actions" },
          IconButton({ label: theme === "dark" ? "Use light mode" : "Use dark mode", onClick: () => setTheme(theme === "dark" ? "light" : "dark"), children: theme === "dark" ? h(Sun, { size: 18 }) : h(Moon, { size: 18 }) }),
          IconButton({ label: sweepRunning ? "Live re-check running…" : "Refresh status (live re-check of every source)", onClick: forceRefreshStatus, spinning: statusRefreshing || sweepRunning, disabled: sweepRunning, children: h(Zap, { size: 17 }) }),
          // Task 194: same-to-same with the reference header — Log in (→]) opens
          // the Load Saved Configuration dialog; an open session switches it to Sign out.
          accountRef.current?.uuid
            ? IconButton({ label: "Sign out (the saved configuration stays in the database)", onClick: accountSignOut, children: h(LogOutIcon, { size: 17 }) })
            : IconButton({ label: "Log in with a saved configuration's UUID + password", onClick: () => openLogin(""), children: h(LogInIcon, { size: 17 }) }),
        ),
      ),
      h("div", { className: "content" },

        activeTab === "overview" ? h("div", null,
          h("div", { className: "kpi-grid" },
            h("div", { className: "kpi-card" }, h("span", { className: "kpi-label" }, "Sources"), h("span", { className: "kpi-value" }, String(selectedProviderCount)), h("span", { className: "kpi-hint" }, `${providers().length} available`)),
            h("div", { className: "kpi-card" }, h("span", { className: "kpi-label" }, "Qualities"), h("span", { className: "kpi-value" }, String(selectedQualityCount)), h("span", { className: "kpi-hint" }, "4K → 360p")),
            h("div", { className: "kpi-card" },
              h("span", { className: "kpi-label" }, "Auto sync"),
              h("span", { className: "kpi-value", style: { fontSize: "1rem", display: "flex", alignItems: "center", gap: "7px" } },
                h("span", { style: { color: syncState === "failed" ? "var(--danger)" : syncState === "pending" ? "var(--muted)" : "var(--success)", fontWeight: 700 } },
                  syncState === "synced" ? "✓" : syncState === "failed" ? "✗" : "…"),
                h("span", { style: { color: "var(--muted)", fontSize: "0.92rem" } },
                  syncState === "synced" ? "All changes saved" : syncState === "failed" ? "Not synced" : "Saving…"),
              ),
              h("span", { className: "kpi-hint" }, "Config store"),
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
                  "Check your configuration status and save it to the database"),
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
                    accountRef.current?.uuid
                      ? "Updates your saved configuration in the database."
                      : "You'll create a password, then get a UUID and install URL."),
                  h("button", { className: "button primary", type: "button", style: { width: "100%", justifyContent: "center", padding: "12px 16px", fontSize: "0.98rem" }, disabled: !canGenerate || savingCfg, onClick: requestSave },
                    savingCfg
                      ? "Saving…"
                      : h("span", { style: { display: "inline-flex", alignItems: "center", gap: "8px" } }, h(SaveIcon, { size: 17 }), "Save Configuration")),
                  accountMsg ? h("p", { style: { margin: 0, fontSize: "0.86rem", color: accountMsg.kind === "err" ? "var(--danger)" : "var(--success)" } }, accountMsg.text) : null,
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
                      h("input", { readOnly: true, value: installUrl, onFocus: (e) => e.target.select(), spellCheck: false, "aria-label": "Install URL", style: { ...inputModalStyle, flex: 1, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "0.85rem" } }),
                      h("button", { className: "button", type: "button", onClick: () => copyPlain(installUrl, "url"), "aria-label": "Copy install URL", style: { flex: "0 0 auto" } },
                        copiedField === "url" ? h(Check, { size: 15 }) : h(Clipboard, { size: 15 })),
                    ),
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
              h("section", { className: "section" },
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(SlidersHorizontal, { size: 14 }), "Quick stats")),
                h("div", { style: { display: "grid", gap: "8px", fontSize: "0.88rem", color: "var(--muted)" } },
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Grouping"), h("strong", { style: { color: "var(--text)" } }, groupBy === "none" ? "Off" : groupBy)),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Timeout"), h("strong", { style: { color: "var(--text)" } }, `${maxTimeout}s`)),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Subtitles"), h("strong", { style: { color: "var(--text)" } }, subtitlesDisabled ? "Hidden" : "Shown")),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Non-seekable Files"), h("strong", { style: { color: "var(--text)" } }, disableDirect ? "Filtered" : "Allowed")),
                  h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "File size"), h("strong", { style: { color: "var(--text)" } }, fileSizeLabel)),
                ),
              ),
            ),
          ),
        ) : null,

        activeTab === "sources" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Sources"), h("p", { style: { whiteSpace: "nowrap" } }, "Select providers and resolutions. The dot on each card is its live status.")),
            h("div", { className: "tab-actions" }, h("button", { className: "clear-button", onClick: clearAll }, "Clear all")),
          ),
          h("section", { className: "section" },
            h("div", { className: "section-header" },
              h("h3", { className: "section-title" }, h(MonitorPlay, { size: 14 }), "Providers"),
              h("span", { className: "section-meta" }, `${selectedProviderCount} selected`),
            ),
            h("div", { className: "preset-bar" },
              presets().map((preset) => h("button", { key: preset.id, className: `preset-chip${isPresetActive(preset) ? " is-active" : ""}`, title: `${preset.ids.length} source${preset.ids.length === 1 ? "" : "s"}${typeof preset.match === "function" ? " — follows the registry tags, so new matching sources join automatically" : ""}`, onClick: () => applyPreset(preset.ids) }, preset.label)),
            ),
            h("div", { className: "provider-grid" },
              providers().map((provider) => h(ProviderCard, {
                key: provider.key, provider,
                selected: Boolean(selectedSources[provider.key]),
                status: statusById[provider.id]?.status,
                onToggle: () => toggleSource(provider.key),
              })),
            ),
            h("div", { style: { marginTop: "12px", color: "var(--subtle)", fontSize: "0.78rem" } }, "Tip: pick 4–7 sources for best speed vs coverage. Add more if you watch regional or anime."),
          ),
          h("section", { className: "section", style: { marginTop: "16px" } },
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
        ) : null,

        activeTab === "filtering" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Filtering"), h("p", { style: { whiteSpace: "nowrap" } }, "Drop streams you never want to see.")),
          ),
          h("div", { className: "overview-grid" },
            h("div", { className: "stack" },
              h("section", { className: "section" },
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
              h("section", { className: "section" },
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
            h("div", null, h("h2", null, "Formatter"), h("p", { style: { whiteSpace: "nowrap" } }, "Pick a preset, tune its templates, save your own, and preview the result.")),
          ),
          // Task 106: full-width like the other sections — the single-stack
        // grid kept the formatter squeezed into the 1.2fr column with an
        // empty 0.8fr column beside it (Editor + Preview looked narrow).
        h("div", { className: "overview-grid", style: { gridTemplateColumns: "1fr" } },
            h("div", { className: "stack" },
              h("section", { className: "section" },
                h("div", { className: "section-header" },
                  h("h3", { className: "section-title" }, h(WandIcon, { size: 14 }), "Formatter selection"),
                  h("div", { className: "segmented", role: "tablist", "aria-label": "Formatter sections" },
                    [
                      ["editor", "Editor"],
                      // Task 110: the count suffix ("Saved (2)") is noise — the
                      // numbered rows in the tab itself already show how many
                      // formats exist. Plain "Saved" at all times.
                      ["saved", "Saved"],
                      ["preview", "Preview"],
                    ].map(([tabId, label]) => h("button", { type: "button", key: tabId, role: "tab", "aria-selected": formatterUiTab === tabId, className: `segmented-btn${formatterUiTab === tabId ? " is-active" : ""}`, onClick: () => setFormatterUiTab(tabId) }, label)),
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
                    h("button", { className: "tool-button", type: "button", onClick: () => formatterImportRef.current?.click(), title: "Open your device's file picker and import a formatter .json file — it is read and applied right away" }, h(Upload, { size: 13 }), "Import"),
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
                    h("textarea", { value: formatterName, onChange: (e) => { setFormatterName(e.target.value); setFormatterPreset(null); setFormatterPreview(null); setActiveTemplateId(null); }, rows: 8, spellCheck: false, placeholder: "Enter a template for the stream name", style: textareaStyle }),
                  ),
                  h("div", { style: { margin: "12px 0 4px" } },
                    h("label", { style: { display: "block", fontSize: "0.8rem", color: "var(--muted)" } }, "Description Template"),
                    h("textarea", { value: formatterDescription, onChange: (e) => { setFormatterDescription(e.target.value); setFormatterPreset(null); setFormatterPreview(null); setActiveTemplateId(null); }, rows: 10, spellCheck: false, placeholder: "Enter a template for the stream description", style: textareaStyle }),
                  ),
                  h("p", { style: { margin: "10px 0 0", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } },
                    "Type {debug.jsonf} to see all available variables. Template syntax: {stream.resolution}, {config.addonName}, {stream.size::bytes}, conditionals like {field::exists[\"A\"||\"B\"]}, chains with ::and::/::or::/::xor::, track lists {stream.audioTracks::where('forced')::pluck('lang')}, user lists ::in({user.languages}), optional groups {? … ?}, and {tools.newLine}. The Default preset renders the built-in PhoeniX format."),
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
                    h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5, flex: "1 1 240px", minWidth: 0 } }, "Save as many formats as you like — there is no limit. Select one to apply it to your addon; each row can be renamed, exported to a file, or deleted."),
                    h("button", { type: "button", className: "clear-button", onClick: () => importFileRef.current?.click() }, "Import"),
                    h("input", { ref: importFileRef, type: "file", accept: "application/json,.json", style: { display: "none" }, "aria-hidden": "true", onChange: importTemplatesFile }),
                  ),
                  savedTemplates.length
                    ? h("div", { role: "listbox", "aria-label": "Saved formats", "aria-activedescendant": activeTemplateId || undefined, style: { display: "grid", gap: "6px", marginTop: "10px" } },
                        savedTemplates.map((t, i) => {
                          const isActive = activeTemplateId === t.id;
                          const rowBtn = { padding: "4px 10px", fontSize: "0.82rem" };
                          return h("div", { key: t.id, role: "option", "aria-selected": isActive, "aria-label": `${t.label}${isActive ? " (applied)" : ""}`, style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "8px 12px", border: isActive ? "1px solid var(--accent)" : "1px solid var(--line)", borderRadius: "8px", background: isActive ? "var(--surface-3)" : "var(--surface-2)" } },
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
                      h("select", { value: previewInput.scenario, "aria-label": "Preview scenario", onChange: (e) => applyScenario(e.target.value), style: { padding: "7px 10px", border: "1px solid var(--line)", borderRadius: "6px", background: "var(--surface-3)", color: "var(--text)", fontSize: "0.86rem", width: "210px" } },
                        PREVIEW_SCENARIOS.map((scenario) => h("option", { key: scenario.id, value: scenario.id }, scenario.label)),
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
                      h("p", { key: "srcnote", style: { gridColumn: "1 / -1", margin: "0", color: "var(--subtle)", fontSize: "0.76rem" } }, "Both names are treated exactly as a real stream's file and folder names. Everything they and the parser produce is on the Parsed File tab."),
                    ]
                    : previewFieldTab === "stream" ? [
                      scenarioSelect("", "type", "Stream type", PREVIEW_STREAM_TYPES.map((t) => [t, t.charAt(0).toUpperCase() + t.slice(1)])),
                      scenarioSelect("", "serviceId", "Service", [["none", "None"], ...PREVIEW_SERVICES.map(([id, name]) => [id, name])], "Preview input only — the addon itself serves streams without a debrid service"),
                      scenarioInput("", "addonName", "Addon name", "{addon.name} — this addon's display name"),
                      scenarioInput("", "sourceLabel", "Source name", "{source.name} — the provider that returned the stream (4KHDHub, Videasy, …)"),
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
                      h("p", { key: "tracknote", style: { gridColumn: "1 / -1", margin: "0", color: "var(--subtle)", fontSize: "0.76rem", lineHeight: 1.5 } },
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
            h("div", null, h("h2", null, "Playback"), h("p", { style: { whiteSpace: "nowrap" } }, "Subtitles, grouping and timeout settings for playback.")),
          ),
          h("div", { className: "overview-grid" },
            h("div", { className: "stack" },
              h("section", { className: "section" },
                h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(SlidersHorizontal, { size: 14 }), "Preferences")),
                h("div", { className: "options-block" },
                  // div, not <label> — switch must toggle only on direct taps (Task 150)
                  h("div", { className: "option-row" },
                    h("span", { className: "option-label" }, "Hide subtitles", h("span", { className: "help-icon", "data-tooltip": "Strips subtitle tracks from every stream and serves an empty list for subtitle requests. On = hidden everywhere, Off = subtitles back — both apply to the installed addon on its next load, no reinstall." }, "?")),
                    h("button", { type: "button", role: "switch", "aria-checked": subtitlesDisabled, className: `switch${subtitlesDisabled ? " is-on" : ""}`, onClick: () => setSubtitlesDisabled((v) => !v) }),
                  ),
                ),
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

        activeTab === "status" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Status"), h("p", { style: { whiteSpace: "nowrap" } }, "Live provider health and uptime.")),
            h("div", { className: "tab-actions" }, h("a", { className: "button ghost", href: "/status", target: "_blank", rel: "noopener noreferrer" }, "Open full page")),
          ),
          h("div", { style: { borderRadius: "12px", overflow: "hidden", border: "1px solid var(--line)", background: "var(--surface)" } },
            h("iframe", { src: "/status", title: "PhoeniX status", style: { width: "100%", height: "72vh", minHeight: "480px", border: "none", display: "block", background: "var(--surface)" }, loading: "lazy" }),
          ),
        ) : null,

        activeTab === "account" ? h("div", null,
          h("div", { className: "tab-head" },
            h("div", null, h("h2", null, "Account"), h("p", { style: { whiteSpace: "nowrap" } }, "Your config lives in this browser — no account needed.")),
          ),
          h("div", { className: "overview-grid" },
            h("section", { className: "section" },
              h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(Settings2, { size: 14 }), "Config versions")),
              h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" } },
                h("strong", { style: { fontSize: "0.92rem" } }, "Snapshots"),
                h("button", { className: "clear-button", type: "button", onClick: openVersionSaveDialog }, "Save current as new"),
              ),
              h("p", { style: { margin: "0 0 10px", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Each version is a full named snapshot — options, sources and formats. Activating applies every saved setting back to your configuration; the installed addon syncs to it automatically. Change settings while a version is activated and Save this change appears on its card to store them into it."),
              versionError ? h("div", { className: "auth-error", role: "alert" }, versionError) : null,
              localVersions.length === 0
                ? h("p", { style: { margin: 0, color: "var(--subtle)", fontSize: "0.82rem" } }, "No saved versions yet.")
                // Task 132: saved order preserved — newly saved versions are
                // added AFTER the existing ones (bottom), never on top.
                : localVersions.map((version) =>
                    h("div", { key: version.id, style: { display: "grid", gap: "8px", padding: "10px 12px", borderRadius: "10px", border: activatedVersionId === version.id ? "1px solid var(--success)" : "1px solid var(--line)", background: "var(--surface-2)", marginBottom: "8px" } },
                      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } },
                        h("strong", { style: { fontSize: "0.88rem" } }, version.label),
                        h("span", { style: { fontSize: "0.72rem", color: "var(--muted)" } }, version.createdAt ? new Date(version.createdAt).toLocaleDateString() : ""),
                      ),
                      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
                        h("button", { className: "clear-button", type: "button", onClick: () => copyVersionLink(version.id) }, copiedVersion === version.id ? "Copied ✓" : "Copy link"),
                        h("button", { className: "clear-button", type: "button", onClick: () => installVersionLink(version.id) }, "Install"),
                        h("button", { className: "clear-button", type: "button", style: activatedVersionId === version.id ? { color: "var(--success)", fontWeight: 700 } : null, onClick: () => activateVersion(version.id) }, activatedVersionId === version.id ? "Activated ✓" : "Activate"),
                        // Task 132: "Save this change" lives ONLY on the
                        // activated card, and only while its snapshot differs
                        // from the live settings (plus a short Saved ✓ flash).
                        activatedVersionId === version.id && (activatedVersionDirty || savedVersionFlash === version.id)
                          ? h("button", { className: "clear-button", type: "button", style: { color: savedVersionFlash === version.id ? "var(--success)" : "var(--text)", fontWeight: 700 }, onClick: () => saveChangesToVersion(version.id) }, savedVersionFlash === version.id ? "Saved ✓" : "Save this change")
                          : null,
                        h("button", { className: "clear-button", type: "button", onClick: () => openVersionRenameDialog(version.id) }, "Rename"),
                        h("button", { className: "clear-button", type: "button", style: { color: "var(--danger)" }, onClick: () => requestDeleteVersion(version.id) }, "Delete"),
                      ),
                    ),
                  ),
            ),
            h("section", { className: "section" },
              h("div", { className: "section-header" }, h("h3", { className: "section-title" }, h(Gauge, { size: 14 }), "Session")),
              h("div", { style: { display: "grid", gap: "8px", fontSize: "0.88rem", color: "var(--muted)" } },
                h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Status"), h("strong", { style: { color: "var(--text)" } }, "Local")),
                h("div", { style: { display: "flex", justifyContent: "space-between" } }, h("span", null, "Storage"), h("strong", { style: { color: "var(--text)" } }, "This browser")),
              ),
              h("p", { style: { margin: "12px 0 0", color: "var(--subtle)", fontSize: "0.78rem", lineHeight: 1.5 } }, "Nothing about you or your settings leaves this page — the config rides inside the install URL you generate."),
            ),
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
              h("button", { className: "button", type: "button", onClick: () => setDeleteConfirm(null) }, "Cancel"),
              h("button", { className: "button primary", type: "button", style: { background: "var(--danger)", color: "#fff" }, onClick: confirmDeleteTemplate }, "Delete"),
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
              h("button", { className: "button", type: "button", onClick: () => setSaveDialogOpen(false) }, "Cancel"),
              h("button", { className: "button primary", type: "button", onClick: confirmSaveDialog }, renameDialogId ? "Rename" : "Save format"),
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
              h("button", { className: "button", type: "button", onClick: () => setVersionDialogOpen(false) }, "Cancel"),
              h("button", { className: "button primary", type: "button", onClick: confirmVersionSaveDialog }, versionRenameId ? "Rename" : "Save version"),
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
              h("button", { className: "button", type: "button", onClick: () => setVersionDeleteConfirm(null) }, "Cancel"),
              h("button", { className: "button primary", type: "button", style: { background: "var(--danger)", color: "#fff" }, onClick: confirmDeleteVersion }, "Delete"),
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
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, for: "pw1-input" }, "Password"),
                h("div", { style: { position: "relative" } },
                  h("input", { id: "pw1-input", autoFocus: true, type: pw1Show ? "text" : "password", value: pw1, onChange: (e) => setPw1(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); createConfiguration(); } if (e.key === "Escape") setPwDialogOpen(false); }, placeholder: "Enter your password", "aria-label": "Password", style: { ...inputModalStyle, paddingRight: "40px" } }),
                  h("button", { type: "button", "aria-label": pw1Show ? "Hide password" : "Show password", onClick: () => setPw1Show((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: "4px" } }, pw1Show ? h(EyeOffIcon, { size: 16 }) : h(EyeIcon, { size: 16 })),
                ),
                h("p", { style: { margin: "0 0 10px", color: "var(--muted)", fontSize: "0.78rem" } }, "Password must be at least 6 characters long."),
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, for: "pw2-input" }, "Confirm Password"),
                h("div", { style: { position: "relative" } },
                  h("input", { id: "pw2-input", type: pw2Show ? "text" : "password", value: pw2, onChange: (e) => setPw2(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); createConfiguration(); } if (e.key === "Escape") setPwDialogOpen(false); }, placeholder: "Confirm your password", "aria-label": "Confirm Password", style: { ...inputModalStyle, paddingRight: "40px" } }),
                  h("button", { type: "button", "aria-label": pw2Show ? "Hide password" : "Show password", onClick: () => setPw2Show((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: "4px" } }, pw2Show ? h(EyeOffIcon, { size: 16 }) : h(EyeIcon, { size: 16 })),
                ),
                h("p", { style: { margin: 0, color: "var(--muted)", fontSize: "0.78rem" } }, "Must match the password above and be at least 6 characters."),
                requiresAddonPassword ? h("div", { style: { display: "grid", gap: "4px", marginTop: "10px" } },
                  h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, for: "pw-addon-input" }, "Addon Password"),
                  h("input", { id: "pw-addon-input", type: "password", value: accountAddonPassword, onChange: (e) => setAccountAddonPassword(e.target.value), placeholder: "Enter the addon password", "aria-label": "Addon Password", onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); createConfiguration(); } }, style: inputModalStyle }),
                  h("p", { style: { margin: 0, color: "var(--muted)", fontSize: "0.78rem" } }, "Required by the addon administrator."),
                ) : null,
              ),
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button", type: "button", disabled: savingCfg, onClick: () => setPwDialogOpen(false) }, "Cancel"),
              h("button", { className: "button primary", type: "button", disabled: savingCfg || pw1.length < 6 || pw1 !== pw2, onClick: createConfiguration }, savingCfg ? "Saving…" : "Save Configuration"),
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
              h("div", { style: { display: "grid", gap: "4px" } },
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, for: "login-uuid-input" }, "UUID"),
                // Task 195: when opened from an installed addon's Configure deep
                // link the UUID is the install's own — locked (grayed) exactly
                // like the reference dialog; focus goes to the password field.
                h("input", { id: "login-uuid-input", autoFocus: !loginUuidLocked, readOnly: loginUuidLocked, type: "text", value: loginUuid, onChange: (e) => setLoginUuid(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); loadConfiguration(); } if (e.key === "Escape") setLoginOpen(false); }, placeholder: "Your UUID", "aria-label": "UUID", spellCheck: false, style: { ...inputModalStyle, ...(loginUuidLocked ? { background: "var(--surface-3)", color: "var(--muted)", cursor: "not-allowed" } : null) } }),
                h("label", { style: { fontSize: "0.86rem", fontWeight: 600, marginTop: "10px" }, for: "login-pw-input" }, "Password"),
                h("div", { style: { position: "relative" } },
                  h("input", { id: "login-pw-input", autoFocus: loginUuidLocked, type: loginPwShow ? "text" : "password", value: loginPw, onChange: (e) => setLoginPw(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); loadConfiguration(); } if (e.key === "Escape") setLoginOpen(false); }, placeholder: "Your password", "aria-label": "Password", style: { ...inputModalStyle, paddingRight: "40px" } }),
                  h("button", { type: "button", "aria-label": loginPwShow ? "Hide password" : "Show password", onClick: () => setLoginPwShow((v) => !v), style: { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: "4px" } }, loginPwShow ? h(EyeOffIcon, { size: 16 }) : h(EyeIcon, { size: 16 })),
                ),
                requiresAddonPassword ? h("div", { style: { display: "grid", gap: "4px", marginTop: "10px" } },
                  h("label", { style: { fontSize: "0.86rem", fontWeight: 600 }, for: "login-addon-input" }, "Addon Password"),
                  h("input", { id: "login-addon-input", type: "password", value: accountAddonPassword, onChange: (e) => setAccountAddonPassword(e.target.value), placeholder: "Enter the addon password", "aria-label": "Addon Password", style: inputModalStyle }),
                  h("p", { style: { margin: 0, color: "var(--muted)", fontSize: "0.78rem" } }, "Required by the addon administrator."),
                ) : null,
                accountMsg && accountMsg.kind === "err" ? h("p", { style: { margin: "8px 0 0", color: "var(--danger)", fontSize: "0.8rem" } }, accountMsg.text) : null,
              ),
            ),
            h("div", { className: "install-modal-actions" },
              h("button", { className: "button", type: "button", disabled: loadingCfg, onClick: () => setLoginOpen(false) }, "Cancel"),
              h("button", { className: "button primary", type: "button", disabled: loadingCfg || !loginUuid.trim() || !loginPw, onClick: loadConfiguration }, loadingCfg ? "Loading…" : "Load"),
            ),
          ),
        ) : null,
      ),
    ),
  );
}

createRoot(document.getElementById("root")).render(h(App));
