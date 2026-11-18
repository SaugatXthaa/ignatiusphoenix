/* Stream Badge - Fusion badge builder for Nuvio. Plain JS, no dependencies. */
(() => {
'use strict';
const C = window.CATALOG;
if (document.documentElement.dataset.v !== window.CHIP_V && window.chipBanner) window.chipBanner('This page loaded mismatched files from an update. Hard-refresh (Ctrl+Shift+R, or Cmd+Shift+R on Mac).');
const KEY = 'chip:v1';
const STYLES = ['filled', 'bordered', 'filled and bordered'];
/* Task 514 (owner: "create its own tabs for each of the section like in formatter section"):
   Start / Style / Badges / Export are real TABS now (one section visible at a time). The
   Badges tab owns THREE sections: the catalog, the badge editor, and the Preview at its END
   ("with preview at the end of the badge tab not on export or other"). */
const TABS = ['start', 'style', 'badges', 'export'];
/* Task 529: the Badges tab keeps TWO in-flow sections (catalog + preview) — the editor
   became the Xperience-style modal box that opens from ✎ and + ADD (see openBadgeEditor). */
const TAB_SECTIONS = { start: ['start'], style: ['style'], badges: ['badges', 'preview'], export: ['export'] };
const PRESETS = Object.fromEntries(C.presets.map(p => [p.key, { ...p, theme: p.key }]));
PRESETS.yours = { key: 'yours', label: 'Yours', style: 'filled and bordered', fill: '#1a2233', border: '#8fb4ff', text: '#c4d6ff', theme: 'ash' };
PRESETS.custom = { key: 'custom', label: 'Yours', art: true, style: 'bordered', fill: 'none', border: 'none', text: '#ffffff', theme: 'custom' };
/* Colors are two layers: a palette (the preset) and a fill style applied on top of it. */
const FILL_STYLES = [['default', 'As designed'], ['filled', 'Filled'], ['bordered', 'Bordered'], ['both', 'Filled + border'], ['soft', 'Soft']];
const hex6 = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
/* upstream chip (Color by importance): the catalog's own tier fields, keyed for normalize() */
const CAT_B = new Map(C.badges.map(b => [b.id, b]));
function restyle(c, fs) {
  const a = hex6(c.border) && lumOf(c.border) > .04 ? c.border : hex6(c.fill) && lumOf(c.fill) > .01 ? c.fill : hex6(c.border) ? c.border : null;
  if (!fs || fs === 'default' || !a) return c;
  const tint = t => { const n = parseInt(a.slice(1), 16); return '#' + [n >> 16 & 255, n >> 8 & 255, n & 255].map(x => Math.round(x + (255 - x) * t).toString(16).padStart(2, '0')).join(''); };
  const lift = lumOf(a) < .25 ? tint(.6) : lumOf(a) < .5 ? tint(.4) : a;
  if (fs === 'filled') return { ...c, fill: a, border: 'none', text: lumOf(a) > .35 ? '#121213' : '#f4f4f5', style: 'filled' };
  if (fs === 'bordered') return { ...c, fill: 'none', border: a, text: lift, style: 'bordered' };
  if (fs === 'both') return { ...c, fill: mixc(a, .22), border: a, text: lift, style: 'filled and bordered' };
  if (fs === 'soft') return { ...c, fill: mixc(a, .3), border: 'none', text: lift, style: 'filled' };
  return c;
}
function presetFor(p, gid, fs = S && S.fillStyle) {
  let base = p;
  if (p.key === 'yours') { const a = (S && S.accent) || '#8fb4ff'; base = { ...p, fill: mixc(a, .22), border: a, text: mixc(a, 1.5) }; }
  const c = { fill: base.fill, style: base.style, border: base.border, text: base.text, ...((base.groups || {})[gid] || {}) };
  return p.art ? c : restyle(c, fs);
}

const $ = (s, r = document) => r.querySelector(s);
function el(tag, props, ...kids) {
  const n = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (k === 'style') Object.assign(n.style, v);
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
}

/* ---------- state ---------- */
let S;
function fresh(preset = 'ash') {
  const p = PRESETS[preset];
  return {
    v: 1, mode: 'text', theme: p.theme, preset, base: '', sel: null, q: '', tab: 'start', deletedIds: [], embed: true, urlMode: 'gist', nround: true, corners: 'round', fillStyle: 'default', colorBy: 'group', tone: 'color', mono: '#8fb4ff', accent: '#8fb4ff', design: seedDesign('clean'), pack: null,
    frPacks: [], frPackId: null, // Task 593: the saved Create-a-stylish-pack packs (the tone beside B/W)
    titles: C.samples.join('\n'),
    groups: C.groups.map((g, i) => ({ id: g.id, name: g.name, ...presetFor(p, g.id, 'default'), open: i === 0 })),
    badges: C.badges.map(b => ({ ...b, base: true })),
  };
}
function normalize(s) {
  /* Task 541 bug hunt (found LIVE by the new E2E's corrupt-pack probe): a pack without a
     known preset key (hand-edited state, a partial save) left S.preset undefined and
     renderStyle's PRESETS[S.preset].art threw at boot — the error banner ate the app. Every
     PRESETS[...] reader assumes a real key: normalize lands unknown presets on 'ash'. */
  if (!PRESETS[s.preset]) s.preset = 'ash';
  if (!s.design) s.design = seedDesign('clean');
  if (s.urlMode !== 'gist' && s.urlMode !== 'manual') s.urlMode = 'gist';
  if (typeof s.nround !== 'boolean') s.nround = true;
  if (s.corners !== 'sharp') s.corners = 'round';
  if (!FILL_STYLES.some(f => f[0] === s.fillStyle)) s.fillStyle = 'default';
  /* Task 558: the applied starter pack rides the state (unknown/hand-edited values land on
     null — no card marked, the exact pre-558 presentation). */
  if (!C.packs.some(pk => pk.key === s.pack)) s.pack = null;
  /* Task 593: the saved FR style packs ride the state — an array capped at five, each
     entry {id,name,ts,ids,images} whose images carry data:image/png URIs only; a tone
     pointing at a missing pack lands back on color (the heals-to-defaults doctrine). */
  if (!Array.isArray(s.frPacks)) s.frPacks = [];
  s.frPacks = s.frPacks.filter(p => p && typeof p === 'object' && typeof p.id === 'string'
    && p.images && typeof p.images === 'object'
    && Object.values(p.images).every(v => typeof v === 'string' && v.startsWith('data:image/png'))).slice(-5);
  if (typeof s.frPackId !== 'string' || !s.frPacks.some(p => p.id === s.frPackId)) s.frPackId = null;
  /* upstream chip (Tone + Color by importance) — additive state, old packs land on the defaults.
     Task 593: 'frpack' (a saved style pack selected beside B/W) is a real tone now. */
  if (s.colorBy !== 'tier') s.colorBy = 'group';
  if (s.tone !== 'mono' && s.tone !== 'bw' && s.tone !== 'frpack') s.tone = 'color';
  if (!hex6(s.mono)) s.mono = '#8fb4ff';
  for (const b of s.badges) { const c = CAT_B.get(b.id); if (c && b.base) { if (c.t) b.t = c.t; else delete b.t; if (c.tv) b.tv = 1; else delete b.tv; } }
  if (!hex6(s.accent)) s.accent = '#8fb4ff';
  if (!TABS.includes(s.tab)) s.tab = 'start'; // Task 514: additive field — old saved states land on Start
  /* Task 541 bug hunt: a JSON-valid corrupt pack (hand-edited localStorage, an old save
     file) could carry titles as null/number — renderPreview's S.titles.split then threw at
     boot and the error banner ate the app instead of the honest defaults. unpackSetup
     already guards this for the file path; the localStorage/parent paths now do too. */
  if (typeof s.titles !== 'string' || !s.titles.trim()) s.titles = C.samples.join('\n');
  /* Task 557 heal (found live by the task556 legacy-pack probe): a q-less pack (a hand-built
     fixture, an older save) landed S.q undefined and renderCatalog's S.q.trim() threw at
     boot — the error banner ate the app. Same doctrine as the titles heal above: a
     JSON-valid pack heals to honest defaults, never eats the editor. sel rides along. */
  if (typeof s.q !== 'string') s.q = '';
  if (s.sel === undefined) s.sel = null;
  if (!Array.isArray(s.deletedGroups)) s.deletedGroups = []; // Task 516: additive — slide-deleted catalogues stay deleted
  else s.deletedGroups = s.deletedGroups.filter(x => typeof x === 'string');
  /* Task 541 bug hunt: the degenerate `groups: []` pack used to resurrect colourless
     categories — the loop spread `s.groups[0]` (undefined) BEFORE the Task-519 zero-groups
     recovery ran, and since the array was non-empty by then the recovery never fired. The
     recovery now hoists ABOVE the resurrection so a corrupt pack boots styled presets, and
     the spread keeps a guard for any residual empty-array path. */
  if (!s.groups.length) {
    const p = PRESETS[s.preset] || PRESETS.ash;
    s.deletedGroups = [];
    s.groups = C.groups.map(g => ({ id: g.id, name: g.name, ...presetFor(p, g.id, s.fillStyle), open: false }));
  }
  const have = new Set(s.badges.map(b => b.id)), gh = new Set(s.groups.map(g => g.id));
  const del = new Set(s.deletedIds || []); // Task 513: owner-deleted catalog badges stay deleted across loads
  const delG = new Set(s.deletedGroups); // Task 516: owner-deleted catalog CATALOGUES stay deleted across loads
  C.groups.forEach(g => { if (!gh.has(g.id) && !delG.has(g.id)) s.groups.push({ ...(s.groups[0] || {}), id: g.id, name: g.name, open: false }); });
  C.badges.forEach(b => { if (!have.has(b.id) && !del.has(b.id)) s.badges.push({ ...b, base: true }); });
  /* Task 555 heal (found live by the new E2E's legacy-pack probe): a COLORLESS group — a
     hand-edited/legacy pack whose groups[] entries carry no fill/border/text/style — left
     resolve() with style undefined and `r.style.includes(...)` threw at boot: the error
     banner ate the app. The Task-541 doctrine is that a JSON-valid corrupt pack HEALS to
     honest defaults, never eats the editor. Every group paints: missing keys come from the
     pack's own preset. Painted (real) groups are untouched — every key present → no-op. */
  {
    const pDef = PRESETS[s.preset] || PRESETS.ash;
    for (const g of s.groups) {
      if (!g || (g.fill != null && g.border != null && g.text != null && g.style != null)) continue;
      const painted = presetFor(pDef, g.id, s.fillStyle);
      for (const k of ['fill', 'border', 'text', 'style']) if (g[k] == null) g[k] = painted[k];
    }
  }
  return s;
}
/* Task 515 (owner: "If user removes the badges tags and doesn't save the configuration ui then
   reset back again — as same like when user configure but doesn't saves and reload the page then
   do to default rest again"): the badge pack now follows the CONFIGURATION UI'S SAVE LAW — the
   same law every other section obeys (configure.js: "the server is touched ONLY by Save").
   Embedded (the dashboard's same-origin iframe) live edits NO LONGER write localStorage
   directly: they are posted to the parent (phoenix-badge-state) and held in the PARENT'S MEMORY
   only; the parent commits them to the committed store when its Save press succeeds. A page
   reload without a save therefore boots the LAST COMMITTED pack — the factory defaults for a
   never-saved browser — identical to every other configuration-UI section. Standalone /chip/
   visits keep the old local persistence (no parent, no save flow to join). */
const EMBED = (() => { try { return window.parent && window.parent !== window; } catch (e) { return false; } })();
function parentPack() {
  if (!EMBED) return null;
  try { const p = window.parent; return (p && p.__phoenixBadges) || null; } catch (e) { return null; }
}
function load() {
  const pp = parentPack();
  if (pp) {
    // The parent owns persistence now: the staged pack (unsaved edits, this page session)
    // boots over the committed one (the last saved pack). Same chip:v1 schema through normalize().
    const raw = (pp.staged != null && typeof pp.staged === 'string') ? pp.staged : pp.committed;
    /* Task 541 bug hunt: `groups`/`badges` must be ARRAYS — any truthy non-array (a string,
       an object) passed the old check and normalize() threw on .push/.map at boot. */
    if (raw) { try { const s = JSON.parse(raw); if (s && s.v === 1 && Array.isArray(s.groups) && Array.isArray(s.badges)) return normalize(s); } catch (e) { /* corrupt — fall to defaults */ } }
    return fresh();
  }
  try {
    const raw = localStorage.getItem(KEY);
    /* Task 541 bug hunt: same array-shape law as the parent path above. */
    if (raw) { const s = JSON.parse(raw); if (s && s.v === 1 && Array.isArray(s.groups) && Array.isArray(s.badges)) return normalize(s); }
  } catch (e) { /* storage unavailable */ }
  return fresh();
}
let saveT;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(flush, 250);
}
function flush() {
  clearTimeout(saveT);
  const body = JSON.stringify(S);
  const pp = parentPack();
  if (pp) {
    try { pp.staged = body; } catch (e) { /* parent gone */ }
    /* Task 555: the parent's phoenix-badge-state handler exists but nothing sent it — the
       same-origin shortcut wrote pp.staged silently, so the parent could not tell that the
       UNSAVED pack changed and its "Unsaved changes" banner never lit on badge-only edits.
       The DB-sync law (badge_pack rides the saved configuration now) needs the banner to
       react: every staged write also announces itself. Same payload the handler expects. */
    try { window.parent.postMessage({ type: 'phoenix-badge-state', state: body }, '*'); } catch (e) { /* parent gone */ }
    return;
  }
  try { localStorage.setItem(KEY, body); } catch (e) { /* ignore */ }
}
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

/* ---------- tabs (Task 514: the formatter-section tab pattern) ---------- */
function applyTab() {
  document.querySelectorAll('.sub.tabs button').forEach(b => {
    const on = b.dataset.tab === S.tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  for (const [tab, ids] of Object.entries(TAB_SECTIONS)) {
    for (const id of ids) { const n = document.getElementById(id); if (n) n.hidden = tab !== S.tab; }
  }
}
function setTab(t) {
  if (!TABS.includes(t)) return;
  S.tab = t;
  applyTab(); save();
  // Land on the top of the freshly shown tab (the tab bar + the section head) — the embed is
  // content-sized and the OUTER page scrolls, so the switch is forwarded through the same
  // anchor channel the ✎ editor jump uses. Standalone visits scroll natively.
  if (window.parent !== window) { try { window.parent.postMessage({ type: 'phoenix-badge-anchor', id: 'chip-top', top: 0 }, '*'); } catch (e) { /* parent gone */ } }
  else scrollTo({ top: 0, behavior: 'smooth' });
}

const G = id => S.groups.find(g => g.id === id) || S.groups[0];
const B = id => S.badges.find(b => b.id === id);
/* ---------- tone (upstream chip): keep the shape, change the colors ---------- */
const rgbOf = c => { const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const hexOf = a => '#' + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const grayOf = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
function toneRgb(rgb) { // one rule for every kind of badge
  const L = grayOf(rgb);
  if (S.tone === 'bw') return [L, L, L];
  const m = rgbOf(S.mono); return [L * m[0] / 255, L * m[1] / 255, L * m[2] / 255];
}
const toneColor = c => ((S.tone === 'mono' || S.tone === 'bw') && hex6(c)) ? hexOf(toneRgb(rgbOf(c))) : c; // Task 593: frpack recolors nothing — the pack IS the look
const toneKey = () => (S.tone === 'color' || S.tone === 'frpack') ? '' : S.tone + (S.tone === 'mono' ? S.mono : ''); // Task 593: frpack shares the color cache namespace — pack images bypass the caches
const embedOn = () => S.embed || S.tone !== 'color';
const toneCache = new Map(); const toneBusy = new Set(); let toneT;
function toneImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height), px = d.data;
      for (let i = 0; i < px.length; i += 4) { const t = toneRgb([px[i], px[i + 1], px[i + 2]]); px[i] = t[0]; px[i + 1] = t[1]; px[i + 2] = t[2]; }
      x.putImageData(d, 0, 0); res(c.toDataURL('image/png'));
    };
    img.onerror = () => rej(new Error('could not load a badge image'));
    img.src = src;
  });
}
function toneRefresh() { clearTimeout(toneT); if (!toneBusy.size) toneT = setTimeout(() => { renderPresets(); repaintBadges(); renderPreview(); renderExport(); }, 60); }
function toneLocal(url) { // a built-in artwork file, recolored; '' until it is ready
  if (S.tone === 'color' || S.tone === 'frpack') return url; // Task 593: frpack recolors nothing
  const k = toneKey() + '|' + url;
  if (toneCache.has(k)) return toneCache.get(k);
  if (!toneBusy.has(k)) { toneBusy.add(k); toneImage(url).then(u => toneCache.set(k, u)).catch(() => {}).finally(() => { toneBusy.delete(k); toneRefresh(); }); }
  return '';
}
/* ---------- color by importance (upstream chip): gold hero, muted info, red warnings ---------- */
const TIER_FS = { 'filled': 'filled', 'bordered': 'bordered', 'filled and bordered': 'both' };
const tierOn = b => S.colorBy === 'tier' && !!b.tv && !b.borrowed && (!b.img || b.imgOff); // Task 535: an imgOff badge IS a text badge
const resolve = b => {
  const g = G(b.g);
  const r = { fill: b.fill ?? g.fill, border: b.border ?? g.border, text: b.text ?? g.text, style: b.style ?? g.style };
  if (S.mode === 'text' && tierOn(b) && b.fill === undefined && b.border === undefined && b.text === undefined) {
    const tc = C.tiers[b.t];
    if (tc) return toned(b, restyle({ ...r, fill: tc, border: tc }, S.fillStyle !== 'default' ? S.fillStyle : (TIER_FS[r.style] || 'both')));
  }
  return toned(b, r);
};
const toned = (b, r) => (S.tone === 'color' || S.tone === 'frpack' || b.borrowed || (b.img && !b.imgOff)) ? r : { ...r, fill: toneColor(r.fill), border: toneColor(r.border), text: toneColor(r.text) }; // Task 535: imgOff badges tone like text. Task 593: frpack keeps every colour
const hex = c => (c === 'none' || !c) ? '#00000000' : c.toUpperCase();
function parseColor(c) {
  if (typeof c !== 'string') return undefined;
  const m = c.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (!m) return undefined;
  let h = m[1];
  if (h.length === 3) h = h.split('').map(x => x + x).join('');
  if (h.length === 8) { if (h.slice(0, 2) === '00') return 'none'; h = h.slice(2); } // AARRGGBB
  return '#' + h.toLowerCase();
}

/* ---------- regex ---------- */
const reCache = new Map();
function compile(p) {
  if (reCache.has(p)) return reCache.get(p);
  let s = p || '', flags = '', out;
  /* Task 559 (owner: "check whats the root cause of invalid pattern in those"): the owner's
     language/subtitle pack carries inline-flag PREFIXES beyond plain (?i) — (?is), (?ims)…
     — which are valid in Nuvio's native engine and were compiled by hand-stripping only
     (?i), so every one of them was flagged "Invalid pattern" even when the pattern body
     itself is fine. The prefix is now read properly: a leading (?flags) whose flags are all
     i/m/s maps onto the JS flags of the same names (s = dot-matches-newlines — irrelevant
     for single-line titles, harmless to honour); any other flag letter stays untouched and
     still reads as invalid — the health check must not go soft on patterns JS truly
     cannot run (the (?-i:…) scoped groups in that same pack remain invalid by design). */
  {
    /* Task 593: the merged FR-Badges catalog (farizmohd70/FR-Badges, MIT — the
       Create-a-stylish-pack editor) carries (?ius)… inline-flag prefixes — 'u' is a
       real JS flag, so the prefix law now maps i/m/s/u. Anything outside the four
       still reads as invalid (the Task-559 law). */
    const m = s.match(/^\(\?([a-z]+)\)/);
    if (m && /^[imsu]+$/.test(m[1])) { flags = [...new Set(m[1])].join(''); s = s.slice(m[0].length); }
  }
  /* Task 593: the FR core's own compile law, mirrored — a pattern whose only problem is
     a missing unicode flag (the merged language patterns use \p{L} classes) retries ONCE
     with 'u' appended; every other failure stays an honest err. */
  try { out = { re: new RegExp(s, flags) }; } catch (e) {
    try { out = { re: new RegExp(s, flags + 'u') }; }
    catch (e2) { out = { err: e2.message.replace(/^Invalid regular expression: /, '') }; }
  }
  reCache.set(p, out);
  // Task 519: typing a pattern caches every intermediate prefix — keep the cache bounded
  // so a long editing session cannot grow it without limit.
  if (reCache.size > 400) reCache.clear();
  return out;
}
const matches = (b, text) => { const c = compile(b.p); return !!(c.re && c.re.test(text)); };

/* ---------- export ---------- */
function baseUrl() {
  let u = (S.base || '').trim();
  if (!u) { try { u = new URL('badges/', location.href).href; } catch (e) { u = 'badges/'; } }
  return u.endsWith('/') ? u : u + '/';
}
const sfxFor = k => (S.corners === 'sharp' || (PRESETS[k] && PRESETS[k].noround)) ? '' : '-round';
const sfx = () => sfxFor(S.theme);
const artDir = b => S.theme + (tierOn(b) ? '-tier' : '') + sfx();
const customOn = b => S.mode === 'image' && S.theme === 'custom' && !b.img;
const artName = b => b.id.replace(/[^\w.-]/g, '_') + '.png';
/* Task 593: the selected style pack's own PNG for this badge (the tone beside B/W).
   The FR editor saves packs keyed on the FR catalog's ids; C.frIdMap (built by
   chip/tools/merge_fr_catalog.py) resolves every FR id to the OUR badge that
   represents it — itself for merged badges, the existing ours badge for duplicates —
   so a saved pack styles OUR rows in the Badges tab ("same like other pre build badges"). */
const FR_BY_OUR = (() => { const m = C.frIdMap || {}; const r = {}; for (const fr in m) { const our = m[fr]; if (!(our in r)) r[our] = fr; } return r; })();
const activeFrPack = () => (S.tone === 'frpack' && S.frPackId) ? (S.frPacks || []).find(p => p.id === S.frPackId) : null;
const frPackImg = b => {
  const p = activeFrPack();
  if (!p || !p.images) return '';
  return p.images[b.id] || p.images[FR_BY_OUR[b.id] || ''] || '';
};
function exportImg(b) {
  if (b.img && !b.imgOff) return b.img; // Task 535: logo off — no imageURL in the pack
  const fp = frPackImg(b); if (fp) return fp; // Task 593: the style pack look rides as the badge image
  if (customOn(b)) return embedOn() ? (pngGet(artSvg(b)) || (kickPng(artSvg(b)), '')) : `${baseUrl()}custom/${artName(b)}`;
  if (S.mode === 'image' && b.base) return S.tone === 'color' ? `${baseUrl()}${artDir(b)}/${b.id}.png?v=${C.artV}` : toneLocal(`badges/${artDir(b)}/${b.id}.png`);
  return '';
}
function previewImg(b) {
  if (b.img && !b.imgOff) return b.img; // Task 535: imgOff = the no/off-logo state — the URL stays but renders nothing
  const fp = frPackImg(b); if (fp) return fp; // Task 593: the style pack look shows everywhere previewImg paints
  if (customOn(b)) return customPreview(artSvg(b));
  if (S.mode === 'image' && b.base) { const u = `badges/${artDir(b)}/${b.id}.png`; return S.tone === 'color' ? u : (toneLocal(u) || u); }
  return '';
}
function ordered() { // enabled badges in export order
  const out = [];
  for (const g of S.groups) for (const b of S.badges) if (b.g === g.id && b.on) out.push(b);
  return out;
}
function build() {
  const groups = [], filters = [];
  for (const g of S.groups) {
    const items = S.badges.filter(b => b.g === g.id && b.on);
    if (!items.length) continue;
    groups.push({ borderColor: hex(toneColor(g.border)), color: hex(toneColor(g.fill)), id: g.id, isExpanded: true, name: g.name });
    for (const b of items) {
      const r = resolve(b), f = { borderColor: hex(r.border), groupId: g.id, id: b.id };
      /* Task 558 (owner: "when past that gist url to nuvio it says 60 or 70 badges but doesnt
         shows the newly added badges or configured badges … it doesnt shows that newly added
         either 8k, hdr other which we dont have but configured"): the key was OMITTED for
         text badges (exportImg '') and Nuvio DROPS every filter without the imageURL key —
         measured on the owner's own pack: 241 exported, Nuvio's Fusion preview showed
         exactly 217 = 241 − 24 (every dropped badge was one of the 24 without the key: 8K,
         VC-1, MPEG-2, 12BIT, 8BIT, DVD, SCREENER, TELECINE, TELESYNC …). The known-good
         PhoenixX pack the owner imports carries the key on ALL 221 filters (two as "").
         The key is ALWAYS emitted now — '' when the badge has no image — so Nuvio keeps
         every configured badge. Task 535's imgOff law is untouched: the URL stays in the
         editor field and the pack carries '' (a text badge), exactly like the owner's
         working pack. */
      f.imageURL = exportImg(b);
      Object.assign(f, { isEnabled: true, name: b.n, pattern: b.p, tagColor: hex(r.fill), tagStyle: r.style, textColor: hex(r.text), type: 'filter' });
      filters.push(f);
    }
  }
  return { groups, filters };
}

/* ---------- small UI parts ---------- */
function badgeEl(b) {
  const r = resolve(b), u = previewImg(b);
  if (u) return el('img', { className: 'badge-img', src: u, alt: b.n, title: b.n, loading: 'lazy', decoding: 'async' });
  const filled = r.style.includes('filled') && r.fill !== 'none';
  const bordered = r.style.includes('bordered') && r.border !== 'none';
  return el('span', { className: 'badge', title: b.n, style: {
    background: filled ? r.fill : 'transparent', borderColor: bordered ? r.border : 'transparent', color: r.text } }, b.n);
}

/* value: undefined = inherit, 'none', or '#rrggbb' */
function colorCtl(label, val, onChange, { inherit = false, onCommit, onAdopt } = {}) { // Task 535: onAdopt = the category-adoption hook
  const w = el('span', { className: 'col' });
  const inp = el('input', { type: 'color', value: (val && val !== 'none') ? val : '#000000', title: label, 'aria-label': label });
  const none = el('button', { className: 'sq', type: 'button', title: 'No color (transparent)', 'aria-label': label + ': transparent', textContent: '∅' });
  const inh = inherit ? el('button', { className: 'sq', type: 'button', title: 'Use category value', 'aria-label': label + ': inherit', textContent: '↺' }) : null;
  const paint = v => {
    w.classList.toggle('none', v === 'none'); w.classList.toggle('inh', v === undefined);
    none.classList.toggle('on', v === 'none'); if (inh) inh.classList.toggle('on', v === undefined);
  };
  paint(val);
  inp.addEventListener('input', () => { val = inp.value; paint(val); onChange(val); }); // Task 519: the two per-input listeners merged into one
  none.addEventListener('click', () => { const nv = val === 'none' ? (inherit ? undefined : inp.value) : 'none'; val = nv; paint(nv); onChange(nv); if (onAdopt) onAdopt(nv); });
  if (inh) inh.addEventListener('click', () => { val = undefined; paint(undefined); onChange(undefined); if (onAdopt) onAdopt(undefined); });
  /* Task 535: the COMMIT points — the native picker closing ('change') and the discrete ∅/↺
     clicks. The category/global rows hook their ADOPTION law here: a committed colour rules
     the whole category, a mid-drag pixel never mass-clears badge overrides. */
  inp.addEventListener('change', () => { if (onCommit) onCommit(inp.value); if (onAdopt) onAdopt(inp.value); });
  w.append(el('span', null, label), inp, none);
  if (inh) w.append(inh);
  return w;
}
function styleSel(val, onChange, { inherit = false } = {}) {
  const s = el('select', { 'aria-label': 'Tag style' });
  if (inherit) s.append(el('option', { value: '', textContent: 'Style: category' }));
  for (const st of STYLES) s.append(el('option', { value: st, textContent: st }));
  s.value = val ?? '';
  s.addEventListener('change', () => onChange(s.value || undefined));
  return s;
}

/* ---------- renderers ---------- */
let msgT;
/* Task 521 (owner: "show the after rest message to down footer not in random places for both
   rest everything and rest badges"): the toast was anchored to the visible band ONCE at show
   time — but both Resets immediately re-render the whole document, the content height changes,
   the parent re-fits the box and the anchor lands wherever the band was BEFORE the reflow:
   the message appeared "in random places". While the toast is visible it is now RE-ANCHORED
   EVERY FRAME to the bottom edge of the band the parent can actually see (the DOWN-FOOTER
   position), so parent scrolling, box re-fits and post-reset reflows cannot move it. The loop
   stops the moment the toast hides; standalone keeps the stylesheet's viewport-fixed bottom. */
let toastRaf = 0, toastTop = -1;
function placeToast(t) {
  const band = typeof window.chipBand === 'function' ? window.chipBand() : null;
  if (!band) return;
  const bodyBottom = document.body.getBoundingClientRect().bottom + window.scrollY;
  const h = t.offsetHeight || 40;
  // Clamp into the overlap of the parent's visible band AND the document itself — on a
  // SHORT tab (Start) the band bottom can sit below the document bottom, and an
  // absolutely-positioned toast past the document edge is just as invisible.
  const top = Math.max(8, Math.round(Math.min(band.top + band.height, bodyBottom) - h - 16));
  if (top === toastTop) return; // band unmoved — no style write this frame
  toastTop = top;
  t.style.position = 'absolute'; t.style.bottom = 'auto';
  t.style.top = top + 'px';
}
function toastFollow(t) {
  if (toastRaf) cancelAnimationFrame(toastRaf);
  const step = () => {
    toastRaf = 0;
    if (!t.classList.contains('show') || !t.isConnected) return; // hidden — stop the loop
    placeToast(t);
    toastRaf = requestAnimationFrame(step);
  };
  toastRaf = requestAnimationFrame(step);
}
function msg(text, err) {
  const t = $('#toast'); clearTimeout(msgT);
  t.textContent = text || ''; t.className = 'toast' + (err ? ' err' : '') + (text ? ' show' : '');
  // Task 514: in the EMBED the toast's position:fixed bottom edge is the BOTTOM OF THE WHOLE
  // content-sized iframe document (several thousand px down) — the Task-513 delete toast was
  // invisible for exactly this reason ("its not showing conform delete"). Task 521: anchor the
  // toast to the bottom of the band the parent can actually SEE (embed-bridge's chipBand) and
  // KEEP it there every frame while visible (toastFollow) — the down-footer law; standalone
  // keeps the viewport-fixed default.
  if (text) {
    placeToast(t);
    toastFollow(t);
  } else if (toastRaf) { cancelAnimationFrame(toastRaf); toastRaf = 0; }
  if (text && !text.endsWith('…')) msgT = setTimeout(() => t.classList.remove('show'), err ? 14000 : 5000);
}

const MINI = () => S.colorBy === 'tier'
  ? [['r-4k', 'gr', '4K', 'hero'], ['c-hevc', 'gc', 'HEVC', 'info'], ['q-cam', 'gq', 'CAM', 'warn']]
  : [['r-4k', 'gr', '4K'], ['v-dv', 'gv', 'DV'], ['a-atmos', 'ga', 'ATMOS']];
function miniBadge(p, gid, text, tier) {
  let c = presetFor(p, gid);
  if (tier && C.tiers[tier]) c = restyle({ ...c, fill: C.tiers[tier], border: C.tiers[tier] }, S.fillStyle !== 'default' ? S.fillStyle : (TIER_FS[c.style] || 'both'));
  return el('span', { className: 'badge', style: {
    background: c.style.includes('filled') && c.fill !== 'none' ? toneColor(c.fill) : 'transparent',
    borderColor: c.style.includes('bordered') ? toneColor(c.border) : 'transparent', color: toneColor(c.text) } }, text);
}
function presetCard(k, p) {
  const mini = p.art
    ? el('span', { className: 'pmini art' }, MINI().map(([id, g, n, t]) => {
        const tc = t && (CAT_B.get(id) || {}).tv ? C.tiers[t] : '';
        const d = tc ? { ...S.design, accent: tc, palette: { ...S.design.palette, [g]: tc } } : S.design;
        const url = `badges/${k}${tc ? '-tier' : ''}${sfxFor(k)}/${id}.png`;
        return el('img', { src: k === 'custom' ? customPreview(renderDesign(d, n, g)) : (toneLocal(url) || url), alt: '', className: 'badge-img', loading: 'lazy', decoding: 'async' });
      }))
    : el('span', { className: 'pmini' }, MINI().map(([id, g, n, t]) => miniBadge(p, g, n, t)));
  return el('button', { className: 'preset' + (k === 'custom' ? ' mine' : '') + (S.preset === k ? ' on' : ''), type: 'button', 'aria-pressed': String(S.preset === k), onclick: () => applyPreset(k) },
    el('span', { className: 'pname' }, k === 'custom' ? 'Yours · customize' : p.label), mini);
}
function renderPalette() { // the palette cards — their minis follow the fill style
  const colors = $('#presets'); colors.replaceChildren();
  for (const [k, p] of Object.entries(PRESETS)) if (!p.art && k !== 'custom' && k !== 'outline') colors.append(presetCard(k, p));
}
function renderDesigns() { // the artwork designs grid — static PNG artwork, independent of the fill style
  const designs = $('#designs'); designs.replaceChildren();
  const mine = el('div', { className: 'pgrid' }, presetCard('custom', PRESETS.custom)); designs.append(mine);
  for (const cat of ['Soft', 'Sharp', 'Technical', 'Minimal', 'Expressive']) {
    const grid = el('div', { className: 'pgrid' });
    for (const [k, p] of Object.entries(PRESETS)) if (p.art && p.cat === cat) grid.append(presetCard(k, p));
    designs.append(el('div', { className: 'sublbl', textContent: cat }), grid);
  }
}
function renderPresets() { renderPalette(); renderDesigns(); }
function applyPreset(k) {
  const p = PRESETS[k], prev = PRESETS[S.preset];
  if (p.art) S.mode = 'image'; else if (prev && prev.art) S.mode = 'text';
  S.preset = k; S.theme = p.theme;
  for (const g of S.groups) Object.assign(g, presetFor(p, g.id));
  for (const b of S.badges) if (!b.borrowed) { delete b.fill; delete b.border; delete b.text; delete b.style; }
  renderAll(); save();
}

function renderFillStyle() {
  const native = !PRESETS[S.preset].art;
  const seg = $('#fillstyle'); seg.replaceChildren();
  for (const [v, l] of FILL_STYLES) seg.append(el('button', { type: 'button', className: S.fillStyle === v ? 'on' : '', textContent: l,
    onclick: () => {
      S.fillStyle = v;
      if (!PRESETS[S.preset].art) {
        // Task 512 (owner): picking a fill style must NOT refresh everything
        // below it — the designs artwork grid, the starter packs and the
        // borrow box do not depend on the fill style at all. Recolor exactly
        // like applyPreset does, then re-render ONLY the fill-style-dependent
        // surfaces in place and hold the scroll position.
        const y = scrollY, p = PRESETS[S.preset];
        for (const g of S.groups) Object.assign(g, presetFor(p, g.id));
        for (const b of S.badges) if (!b.borrowed) { delete b.fill; delete b.border; delete b.text; delete b.style; }
        renderPalette(); renderFillStyle(); renderGlobal(); renderCatalog(); renderPreview(); renderExport();
        if (scrollY !== y) scrollTo(0, y);
      } else { renderFillStyle(); save(); }
      save();
    } }));
  $('#fill-wrap').hidden = !native;
  $('#yours-row').hidden = !(native && S.preset === 'yours');
  $('#yours-color').value = S.accent;
}
function renderColorBy() { // upstream chip: color badges by category or by importance
  const seg = $('#colorby'); seg.replaceChildren();
  for (const [v, l] of [['group', 'Group'], ['tier', 'Importance']]) seg.append(el('button', { type: 'button', className: S.colorBy === v ? 'on' : '', textContent: l,
    onclick: () => { S.colorBy = v; renderAll(); save(); } }));
  $('#colorby-note').textContent = S.colorBy === 'tier'
    ? 'Gold for the best facts (4K, Remux, Dolby Vision, lossless audio, cached), muted for quiet detail (codec, channels, services, editions), red for warnings. Everything else keeps its group color.'
    : 'Each category has its own color.';
}
function renderTone() { // upstream chip: keep a shape, change its colors
  const seg = $('#tone'); seg.replaceChildren();
  for (const [v, l] of [['color', 'Color'], ['mono', 'Mono'], ['bw', 'B/W']]) seg.append(el('button', { type: 'button', className: S.tone === v ? 'on' : '', textContent: l,
    onclick: () => { S.tone = v; renderAll(); save(); } }));
  /* Task 593 (owner: "After user creates his own badges pack and after saving make it
     appear in this style section beside of the B/W option. When user chooses that make
     it show in badges sections same like other pre build badges"): every saved style
     pack (the Create-a-stylish-pack editor) rides the Tone row DIRECTLY BESIDE B/W —
     selecting one makes the Badges tab render its badges with the pack's own images,
     exactly like the prebuilt styles; badges the pack does not cover keep their own
     look. Selecting a base tone leaves the pack untouched. */
  for (const p of (S.frPacks || [])) seg.append(el('button', {
    type: 'button',
    className: S.tone === 'frpack' && S.frPackId === p.id ? 'on' : '',
    textContent: p.name || 'My pack',
    title: 'Your saved style pack — ' + Object.keys(p.images || {}).length + ' badge image(s). Selecting it applies the pack look in the Badges tab.',
    onclick: () => { S.tone = 'frpack'; S.frPackId = p.id; renderAll(); save(); },
  }));
  $('#mono-row').hidden = S.tone !== 'mono'; $('#mono-color').value = S.mono;
  $('#tone-note').textContent = S.tone === 'frpack'
    ? 'Your style pack: every badge it covers shows the pack look (its own images); the rest keep their colors. Pick Color/Mono/B/W to leave the pack.'
    : S.tone === 'color' ? 'The colors the palette or design was made with.'
    : (S.tone === 'mono' ? 'One color for every badge, shaded by brightness. ' : 'Black, white and greys only. ') + 'Images are recolored in your browser and embedded in the pack. Borrowed images keep their own colors.';
}
function renderStyle() {
  renderTone();
  renderColorBy();
  renderPresets();
  renderFillStyle();
  renderLab();
  document.querySelectorAll('#mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.mode));
  $('#image-opts').hidden = S.mode !== 'image';
  document.querySelectorAll('#corners button').forEach(b => b.classList.toggle('on', b.dataset.c === S.corners));
  const th = $('#theme');
  if (!th.options.length) for (const [k, p] of Object.entries(PRESETS)) if (k !== 'yours') th.append(el('option', { value: k, textContent: p.label }));
  if (!PRESETS[S.theme]) S.theme = 'ash';
  th.value = S.theme;
  $('#base').value = S.base || '';
  $('#mode-hint').textContent = S.mode === 'text'
    ? 'Colored labels drawn by Nuvio from the settings below. Nothing needs hosting.'
    : 'Each badge uses a small PNG image from this site. Needs a public address (see below). Custom badges stay text unless you give them an image URL.';
  renderGlobal();
}
function renderGlobal() { // the "Apply to every category" row — shows the first group's live colors
  const g = $('#global'); g.replaceChildren();
  const first = S.groups[0] || {};
  const set = (key) => v => { for (const x of S.groups) x[key] = v; liveUpdate(); };
  /* Task 535: the same ADOPTION law as the per-category rows — a committed global colour
     clears that key's badge overrides across EVERY category, and an opaque fill committed
     while a category is styled 'bordered' flips that category to 'filled and bordered'
     (the site's own transparent→bordered flip, mirrored) so the fill actually shows. */
  const adoptAll = (key) => { for (const b of S.badges) if (!b.borrowed) delete b[key]; };
  const commit = (key) => () => { adoptAll(key); renderCatalog(); };
  /* Task 537: the rows hook the ADOPTION law through onAdopt (not onCommit alone) — the ∅/↺
     discrete clicks call only onAdopt, so before this fix a global ∅ set every category's
     fill to 'none' while every badge override survived (the exact blocking the Task-535 law
     kills), and the global commitFill flipped a 'bordered' category on a TRANSPARENT commit
     (the flip is the opaque pick's law only — the category rows always value-guarded it). */
  const commitFill = (v) => { adoptAll('fill'); if (v && v !== 'none') { for (const x of S.groups) if (x.style === 'bordered') x.style = 'filled and bordered'; adoptAll('style'); } renderCatalog(); };
  g.append(
    colorCtl('Fill', first.fill, set('fill'), { onAdopt: commitFill }),
    colorCtl('Border', first.border, set('border'), { onAdopt: commit('border') }),
    colorCtl('Text', first.text, set('text'), { onAdopt: commit('text') }),
    styleSel(first.style, v => { set('style')(v); adoptAll('style'); renderCatalog(); }));
}

/* Task 557 (owner: "when colapsing or expanding the colapsed or expanded for the categories
   in badges tabs it takes too long fix it also and make it quicker without breaking
   anything"): the open-category body builder — EXTRACTED byte-identical from renderCatalog
   so the collapse/expand toggle below can mount/unmount ONE category's body instead of
   rebuilding the whole catalog DOM (at the owner's 267-badge pack every toggle re-created
   every open category's rows and re-decoded every badge image). renderCatalog still calls
   this for every open group; the rows/pickers/handlers are unchanged. */
function buildGroupBody(g, all, list, q) {
      /* Task 535 (owner: "fix this FILL in a category in badges sections is not working, which
         ever color i choose its not changing fix it and make it work and adopt all colors that
         users chooses and use for all categories without breaking anything") — MEASURED live
         before coding: a badge with its OWN colour (one past edit, one LOOKS-card click, an
         imported pack) blocks the category colour forever (b.fill ?? g.fill), and a category
         styled 'bordered' paints no background at all, so a fill pick changed nothing visible.
         THE ADOPTION LAW: committing a category colour (picker close / ∅ click) clears that
         key's override on every badge in THIS category (borrowed badges keep their borrowed
         look, exactly like applyPreset's own mass-clear) — the chosen colour truly rules the
         whole category. THE FLIP LAW (the site's own transparent→bordered flip, mirrored):
         committing an OPAQUE fill while the category style is exactly 'bordered' flips the
         category to 'filled and bordered' and adopts the style, so the chosen fill SHOWS. */
      const adopt = (key) => { for (const b of S.badges) if (b.g === g.id && !b.borrowed) delete b[key]; };
      const commitFill = (v) => { adopt('fill'); if (v && v !== 'none' && g.style === 'bordered') { g.style = 'filled and bordered'; adopt('style'); } renderCatalog(); };
      const commit = () => {};
      /* Task 540 (owner, screenshot-circled: "Revert back the changes for the badge categories
         only, and remove this boarder with white circled not another, and move the copy
         category to that circled place and revert back the previous boarder option") — the
         Task-539 row change is PARTIALLY reverted, on the category rows ONLY: the Border
         picker is BACK in every category row (the pre-539 line, verbatim) and the thing the
         owner circled — the per-category STYLE dropdown showing "bordered" — is gone from the
         row, with COPY CATEGORY sitting exactly where that dropdown lived, right before
         + ADD. The row reads Fill / Border / Text / COPY CATEGORY / + ADD. The stored
         g.style / g.border values are untouched (existing packs render byte-identically
         through resolve()); per-category style still changes through the flip law (an opaque
         fill commit on a 'bordered' category flips it to 'filled and bordered') and through
         the Style tab's "Apply to every category" row — a separate surface that keeps its own
         three pickers + style dropdown (that is the "not another" the owner spared). */
      const gs = el('div', { className: 'grp-style' },
        colorCtl('Fill', g.fill, v => { g.fill = v; liveUpdate(); }, { onCommit: commit, onAdopt: commitFill }),
        colorCtl('Border', g.border, v => { g.border = v; liveUpdate(); }, { onCommit: commit, onAdopt: () => adopt('border') }),
        colorCtl('Text', g.text, v => { g.text = v; liveUpdate(); }, { onCommit: commit, onAdopt: () => adopt('text') }),
        // Task 538/540: COPY CATEGORY in the circled style dropdown's exact slot — one press
        // stores the category with its name, every badge and the exact on/off toggle states
        // (localStorage-backed like Badger's groupClipboard, so Paste works on a later visit).
        el('button', { className: 'btn add-badge', type: 'button', title: 'Copy this category with all its badges, colours and on/off states', 'aria-label': 'Copy category ' + g.name, textContent: 'COPY CATEGORY', onclick: () => copyCategory(g) }),
        // Task 514 (owner: "add option for ADD with + mark beside of the border selecting option
        // instead of the add custom badge at end for each catalogues"): every category — built-in
        // AND newly created — grows its own + ADD button beside its fill/border/text row.
        el('button', { className: 'btn add-badge', type: 'button', title: 'Add a badge to ' + g.name, 'aria-label': 'Add a badge to ' + g.name, textContent: '+ ADD', onclick: () => newBadgeIn(g) }));
      const rows = el('ul', { className: 'rows' });
      if (!list.length) rows.append(el('li', { className: 'empty' }, 'No badges in this category.'));
      for (const b of list) {
        const idx = all.indexOf(b);
        rows.append(el('li', { className: 'brow' + (b.on ? '' : ' off') + (S.sel === b.id ? ' sel' : ''), 'data-id': b.id },
          el('input', { type: 'checkbox', checked: b.on, 'aria-label': 'Include ' + b.n, onchange: e => { b.on = e.target.checked; afterToggle(); } }),
          el('span', { className: 'pv' }, badgeEl(b), el('span', { className: 'nm' }, b.base ? b.id : 'custom')),
          el('button', { className: 'sq', type: 'button', title: 'Move up', textContent: '↑', disabled: idx === 0 || !!q, onclick: () => { swapIn(all, idx, idx - 1); renderCatalog(); renderPreview(); renderExport(); save(); } }),
          el('button', { className: 'sq', type: 'button', title: 'Move down', textContent: '↓', disabled: idx === all.length - 1 || !!q, onclick: () => { swapIn(all, idx, idx + 1); renderCatalog(); renderPreview(); renderExport(); save(); } }),
          // Task 529: ✎ opens the Xperience badge editor BOX (openBadgeEditor) — no inline
          // section below the list anymore, so the old jump-to-editor scroll is gone with it.
          el('button', { className: 'sq' + (S.sel === b.id ? ' on' : ''), type: 'button', title: 'Edit', textContent: '✎', onclick: e => { S.sel = b.id; renderCatalog(); save(); openBadgeEditor(b, e.currentTarget); } }),
          el('button', { className: 'sq sq-del', type: 'button', title: 'Delete badge', 'aria-label': 'Delete ' + b.n, textContent: '✕', onclick: e => confirmDelete(b.n, e.currentTarget, () => delBadge(b)) })));
      }
      return el('div', { className: 'grp-body' }, gs, rows);
}
function renderCatalog() {
  const root = $('#catalog'); root.replaceChildren();
  const q = S.q.trim().toLowerCase();
  const total = S.badges.length, on = S.badges.filter(b => b.on).length;
  $('#count').textContent = `${on} of ${total} on.`;
  S.groups.forEach((g, gi) => {
    const all = S.badges.filter(b => b.g === g.id);
    const list = q ? all.filter(b => (b.n + ' ' + b.id).toLowerCase().includes(q)) : all;
    if (q && !list.length) return;
    const open = q ? true : g.open;
    const onN = all.filter(b => b.on).length;
    // Task 514: the ✎ on a CATEGORY renames it (the ✎ on a ROW still edits the badge). The
    // rename row replaces the toggle while active and survives unrelated re-renders.
    const toggle = renameId === g.id ? renameRow(g)
      : el('button', { className: 'grp-toggle', type: 'button', 'aria-expanded': String(open), onclick: () => {
          /* Task 557: MEASURED — the old path rebuilt the WHOLE catalog DOM on every toggle
             (renderCatalog; the owner's pack paid a full re-render + image re-decode per tap).
             The toggle now mounts/unmounts THIS category's body only and flips the caret in
             place. The full render stays for every path that genuinely rebuilds the tree
             (search mode, +/−/move/rename, the editor) — g.open remains the one source of
             truth, so a later full renderCatalog lands byte-identically. */
          g.open = !g.open;
          if (q) { renderCatalog(); save(); return; } // the search-filtered tree rebuilds
          const body = inner.querySelector('.grp-body');
          if (g.open) { if (!body) inner.append(buildGroupBody(g, all, all, '')); }
          else if (body) body.remove();
          const car = toggle.querySelector('.car'); if (car) car.textContent = g.open ? '▾' : '▸';
          toggle.setAttribute('aria-expanded', String(g.open));
          save();
        } },
        el('span', { className: 'car' }, open ? '▾' : '▸'), g.name, el('span', { className: 'n' }, `${onN}/${all.length}`));
    const head = el('div', { className: 'grp-head' },
      toggle,
      el('button', { className: 'sq', type: 'button', title: 'Turn category on', textContent: '+', onclick: () => { all.forEach(b => b.on = true); afterToggle(); } }),
      el('button', { className: 'sq', type: 'button', title: 'Turn category off', textContent: '−', onclick: () => { all.forEach(b => b.on = false); afterToggle(); } }),
      el('button', { className: 'sq', type: 'button', title: 'Move category up', textContent: '↑', disabled: gi === 0, onclick: () => { swap(S.groups, gi, gi - 1); renderCatalog(); renderPreview(); renderExport(); save(); } }),
      el('button', { className: 'sq', type: 'button', title: 'Move category down', textContent: '↓', disabled: gi === S.groups.length - 1, onclick: () => { swap(S.groups, gi, gi + 1); renderCatalog(); renderPreview(); renderExport(); save(); } }),
      el('button', { className: 'sq', type: 'button', title: 'Rename category', 'aria-label': 'Rename category ' + g.name, textContent: '✎', onclick: () => { renameId = g.id; renderCatalog(); } }));
    const sec = el('div', { className: 'grp', 'data-gid': g.id });
    // Task 516 (owner: "add this slide to delete feature from right to left only for
    // categories options with confirm delete option to delete it"): the card is a two-layer
    // slide unit — the red Delete panel sits BEHIND, the content slides left over it.
    const delPanel = el('div', { className: 'grp-del' },
      el('button', { className: 'btn danger', type: 'button', textContent: 'Delete', 'aria-label': 'Delete category ' + g.name,
        onclick: () => confirmDialog({
          title: 'Delete category?',
          copy: `"${g.name}" and its ${all.length} badge${all.length === 1 ? '' : 's'} will be removed from your badge pack. This cannot be undone.`,
          action: 'Delete', btn: delPanel, fn: () => delGroup(g),
        }) }));
    const inner = el('div', { className: 'grp-inner' }, head);
    sec.append(delPanel, inner);
    attachSwipe(inner); // AFTER the append — the swipe needs the .grp ancestor to exist
    if (open) inner.append(buildGroupBody(g, all, list, q)); // Task 557: the body builder lives in buildGroupBody() above
    root.append(sec);
  });
  if (!root.children.length) root.append(el('div', { className: 'empty' }, 'Nothing matches that search.'));
}
function swap(arr, i, j) { if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; }
function swapIn(groupList, i, j) { // swap two badges inside S.badges while keeping other badges where they are
  if (j < 0 || j >= groupList.length) return;
  const a = S.badges.indexOf(groupList[i]), b = S.badges.indexOf(groupList[j]);
  if (a < 0 || b < 0) return; // Task 519: a stale row (deleted mid-render) must never splice at -1
  [S.badges[a], S.badges[b]] = [S.badges[b], S.badges[a]];
}
function repaintBadges() {
  document.querySelectorAll('.brow[data-id]').forEach(r => {
    const b = B(r.dataset.id), pv = r.querySelector('.pv'); if (b && pv) pv.replaceChild(badgeEl(b), pv.firstChild);
  });
  // Task 529: the editor's live preview now lives in the modal box — repaint it too.
  if (xedNode && xedBadge) xedRepaint();
}
/* Task 519 (owner: "tune, polish, optimize our stream badge section all settings and option"):
   liveUpdate is the PER-PIXEL path — a color-picker drag fires one input event per pixel and
   each used to synchronously rebuild the preview AND re-stringify the whole export JSON
   (megabytes with embedded PNG artwork) plus the health list. The visual pass is COALESCED
   to one per animation frame; code that must READ the freshly rendered export (publish,
   copy, download) calls flushLive() first so a pending pass can never serve stale JSON. */
let liveRaf = 0;
function liveUpdate() {
  if (liveRaf) return;
  liveRaf = requestAnimationFrame(() => { liveRaf = 0; repaintBadges(); renderPreview(); renderExport(); save(); });
}
function flushLive() {
  if (liveRaf) { cancelAnimationFrame(liveRaf); liveRaf = 0; }
  repaintBadges(); renderPreview(); renderExport(); save();
}
/* Task 519: the search box rebuilt the WHOLE catalog DOM (every row, checkbox, color row)
   on every keystroke — coalesced to one rebuild per animation frame the same way. */
let catRaf = 0;
function scheduleCatalog() {
  if (catRaf) return;
  catRaf = requestAnimationFrame(() => { catRaf = 0; renderCatalog(); });
}
function renderPacks() {
  const box = $('#packs'); if (!box) return; box.replaceChildren();
  /* Task 558 (owner: "when user presses any of this preset it glows the blue box and auto
     removes or disappears fix this issue"): the starter-pack cards had NO persistent
     selected state — the tap glow was the browser's transient :focus/:active styling and
     it vanished the moment focus moved, so no card ever stayed marked. The applied pack
     now rides the state (S.pack, normalized) and each card carries the same .preset.on
     law the palette cards already have. */
  for (const pk of C.packs) box.append(el('button', { type: 'button', className: 'preset pack' + (S.pack === pk.key ? ' on' : ''), onclick: () => applyPack(pk) },
    el('span', { className: 'pname', textContent: pk.label }), el('span', { className: 'pdesc', textContent: pk.desc })));
  /* Task 593 (owner: "Add and integrate this new make a stylish pack and rename it to
     create a stylish pack after the everything option. With all same to same feature and
     same to same editor"): the card sits DIRECTLY AFTER the Everything starter pack and
     opens the vendored FR-Badges style-pack maker (farizmohd70/FR-Badges, MIT, served at
     /chip/fr/) in the studio overlay — same-to-same editor, every setting and option. A
     pack saved there becomes a style beside B/W in the Style tab (renderTone). */
  box.append(el('button', { type: 'button', className: 'preset pack frpack-card', onclick: () => openFrStudio() },
    el('span', { className: 'pname', textContent: 'CREATE A STYLISH PACK' }),
    el('span', { className: 'pdesc', textContent: 'Design one look in the badge style editor and save it as your own style beside B/W.' })));
}
function applyPack(pk) {
  const gs = new Set(pk.groups || []), ids = new Set(pk.ids || []), def = new Map(C.badges.map(b => [b.id, b.on]));
  let n = 0;
  for (const b of S.badges) {
    if (!b.base) continue;                      // your own badges stay as they are
    b.on = pk.all ? true : pk.rec ? !!def.get(b.id) : (ids.has(b.id) || gs.has(b.g));
    if (b.on) n++;
  }
  S.pack = pk.key;
  renderPacks(); // the 'on' marker moves NOW — afterToggle's renders never touch the packs grid
  afterToggle(); msg(`${pk.label}: ${n} badges on. Your own badges were not changed.`);
}
function afterToggle() { renderCatalog(); renderPreview(); renderExport(); save(); }

/* ═══════════════ Task 593: the Create-a-stylish-pack studio overlay ═══════════════
   The vendored FR-Badges style-pack maker (farizmohd70/FR-Badges, MIT) runs in a
   same-origin iframe at fr/stylepack.html, opened from the CREATE A STYLISH PACK card.
   The overlay follows the ✎ modal law: the background (this document AND the parent
   dashboard) is scroll-locked (xedLockScroll), the sheet sits inside the band the
   parent can actually see (chipBand), and re-places only on real viewport events.
   The editor page posts a finished pack over postMessage ({type:'fr-pack-save'} —
   the adapter block at the end of the vendored stylepack.js); saveFrPack stores it
   in the state (capped at five), selects it as the tone, and the pack appears
   beside B/W in the Style tab. */
let frStudioNode = null, frStudioUnlock = [], frStudioResize = [];
function placeFrStudio() {
  if (!frStudioNode) return;
  const sheet = frStudioNode.firstElementChild;
  const band = typeof window.chipBand === 'function' ? window.chipBand() : null;
  if (!band) { sheet.classList.remove('abs'); sheet.style.top = ''; sheet.style.height = ''; return; }
  sheet.classList.add('abs');
  const bodyBottom = document.body.getBoundingClientRect().bottom + window.scrollY;
  const top = Math.max(8, Math.min(band.top + 8, Math.max(8, bodyBottom - 320)));
  const bottom = Math.min(band.top + band.height, bodyBottom);
  const h = Math.max(320, bottom - top - 16);
  sheet.style.top = Math.round(top) + 'px';
  sheet.style.height = Math.round(h) + 'px';
}
function closeFrStudio() {
  if (!frStudioNode) return;
  frStudioNode.remove();
  for (const [, ev, fn] of frStudioResize) { try { window.removeEventListener(ev, fn); } catch (e) { /* detached */ } }
  try { if (window.parent && window.parent !== window) { for (const [, ev, fn] of frStudioResize) window.parent.removeEventListener(ev, fn); } } catch (e) { /* cross-origin */ }
  frStudioResize = [];
  for (const fn of frStudioUnlock) { try { fn(); } catch (e) { /* already restored */ } }
  frStudioUnlock = [];
  frStudioNode = null;
}
function openFrStudio() {
  if (frStudioNode) { placeFrStudio(); return; }
  const closeBtn = el('button', { className: 'frstudio-x', type: 'button', 'aria-label': 'Close the style pack editor', onclick: () => closeFrStudio() }, xSvg(XED_X, 16));
  const head = el('header', { className: 'frstudio-head' },
    el('div', null, el('b', null, 'CREATE A STYLISH PACK'), el('small', null, 'Design one look, pick the badges, save the pack — it appears beside B/W in Style.')),
    closeBtn);
  const frame = el('iframe', { className: 'frstudio-frame', src: 'fr/stylepack.html?v=20261147', title: 'Create a stylish pack — badge style editor' });
  const sheet = el('section', { className: 'frstudio', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Create a stylish pack' }, head, frame);
  const bd = el('div', { className: 'frstudio-backdrop' }, sheet);
  frStudioNode = bd;
  document.body.append(bd);
  frStudioUnlock = xedLockScroll(); // the same background-lock law the badge editor box obeys
  const repl = () => { if (frStudioNode) placeFrStudio(); };
  repl();
  for (const [t, ev] of [[window, 'resize'], [window, 'orientationchange']]) {
    const fn = repl;
    try { t.addEventListener(ev, fn); frStudioResize.push([t, ev, fn]); } catch (e) { /* detached */ }
  }
  try {
    if (window.parent && window.parent !== window) {
      for (const [t, ev] of [[window.parent, 'resize'], [window.parent, 'orientationchange']]) {
        const fn = repl;
        try { t.addEventListener(ev, fn); frStudioResize.push([t, ev, fn]); } catch (e) { /* cross-origin */ }
      }
    }
  } catch (e) { /* cross-origin parent — the band law still held at open */ }
}
function saveFrPack(data) {
  /* remap the pack onto OUR vocabulary first: hero-remux → q-remux, res-1080p stays
     itself (a merged badge) — first occurrence wins so the hero face beats a later
     codec duplicate of the same look. */
  const fmap = C.frIdMap || {};
  const images = {};
  for (const [frId, v] of Object.entries((data && data.images) || {})) {
    if (typeof frId !== 'string' || !frId || frId.length > 120 || typeof v !== 'string' || !v.startsWith('data:image/png') || v.length > 400000) continue;
    const ourId = fmap[frId] || frId;
    if (!(ourId in images)) images[ourId] = v;
  }
  const n = Object.keys(images).length;
  if (!n) return msg('The pack arrived without badge images — nothing was saved.', true);
  const name = String((data && data.name) || 'My style pack').replace(/[<>]/g, '').trim().slice(0, 60) || 'My style pack';
  const ids = Array.isArray(data && data.ids) ? data.ids.filter(x => typeof x === 'string').slice(0, 4000) : Object.keys(images);
  const pack = { id: 'frp-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, ts: Date.now(), ids, images };
  S.frPacks = [...(S.frPacks || []), pack].slice(-5); // keep the newest five (the normalize law mirrors this cap)
  S.tone = 'frpack'; S.frPackId = pack.id;
  closeFrStudio();
  renderAll(); save();
  msg(`Saved "${name}" — ${n} badge image(s). It now sits beside B/W in the Style tab.`);
}
/* the studio's save bridge — one listener, verified against the LIVE studio iframe:
   only the open editor's own document can hand the app a pack (the Task-541
   source-check doctrine). */
addEventListener('message', e => {
  if (!frStudioNode) return;
  let frame = null;
  try { frame = frStudioNode.querySelector('iframe'); } catch (err) { return; }
  if (!frame || e.source !== frame.contentWindow) return;
  if (e.data && e.data.type === 'fr-pack-save') { try { saveFrPack(e.data); } catch (err) { msg('Could not save that pack: ' + ((err && err.message) || err) + '.', true); } }
});

/* ---------- rename + catalogue (Task 514) ---------- */
let renameId = null;
function renameRow(g) {
  const inp = el('input', { type: 'text', value: g.name, 'aria-label': 'Category name', maxlength: '40', spellcheck: false,
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); commitRename(g, inp.value); } else if (e.key === 'Escape') { renameId = null; renderCatalog(); } } });
  const row = el('div', { className: 'grp-rename' }, inp,
    el('button', { className: 'sq', type: 'button', title: 'Save name', 'aria-label': 'Save name', textContent: '✓', onclick: () => commitRename(g, inp.value) }),
    el('button', { className: 'sq', type: 'button', title: 'Cancel', 'aria-label': 'Cancel rename', textContent: '✕', onclick: () => { renameId = null; renderCatalog(); } }));
  setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) { /* detached */ } }, 0);
  return row;
}
function commitRename(g, v) {
  const name = String(v || '').trim().slice(0, 40);
  if (name) g.name = name;
  renameId = null;
  // The name flows into the export JSON (build) and the editor's category select, so both
  // surfaces re-render with it.
  renderCatalog(); renderExport(); save();
}

/* ---------- Task 529: the XPERIENCE badge editor box ----------
   The old inline "Badge editor" section (the full-page form at the end of the
   Badges tab) is REPLACED by a modal box that is the same to same recreation of
   xperience-app.com's badge editor dialog (the owner: "when user try to edit
   existing or new badges, make it open as a box same like in this xperience
   website … make it same to same without changing and modifying anything from
   this website only for badge editor"). Measured from the live app itself —
   its compiled BadgeEditDialog/BadgeColorControl/BadgeLookSwap/BadgeChip
   components, its i18n strings and its design tokens (entry.CV5VNVki.css):
   title "Editing: {name}" + ✕, hint "Adjust this badge's colors, logo, and
   match pattern.", a live badge preview on the near-black surface, the LOOKS
   section (the Matched-looks dropdown + look cards, click applies the look,
   check badge on the active one — RETIRED by Task 535, see below), then
   Name / Image URL ("Leave blank for a
   text badge") / Match pattern (regex) / Background / Border / Text, each
   colour with a swatch-picker dot row (the site's exact 10 presets +
   checkerboard transparent + rainbow custom), Duplicate + Delete(-red) and a
   full-width "Done" footer button. Everything edits LIVE (no save step — the
   site's updateFilter-on-every-keystroke law) and "Done"/✕/backdrop/Escape
   only close. The chip-specific settings the old editor carried stay wired in
   the same visual language: Category, Style (filled/bordered/filled and
   bordered + follow-category), "Include in pack", the ↺ follow-category colour
   state and the base-badge Reset — every option the owner listed must keep
   working. Delete keeps the Task-513/514 confirmation law. In the EMBED the
   box is positioned dead-centre of the VISIBLE BAND (the confirm-dialog
   band law, Task 521) since position:fixed inside the content-sized iframe is
   pinned to the whole document.

   Task 535 (owner orders, measured before coding): ① the LOOKS section (the
   Matched-looks dropdown + the look-card grid) is REMOVED from the editor
   COMPLETELY — the xedLook* helpers, the Original-look snapshot machinery and
   their CSS die with it; the live preview stays. ② the previous editor's logo
   contract returns as an explicit "Show logo image" no/off switch placed BEFORE
   the Image URL (logo-loading) row — off = text badge even when a URL is set
   (additive b.imgOff state; the URL is never lost) — working everywhere: live
   preview, catalog rows, the export JSON (no imageURL while off), reopening.
   ③ Background/Border/Text colour rows re-proven working end to end. */
let xedNode = null, xedKey = null, xedOpener = null, xedBadge = null, xedUnlock = [], xedResize = [], xedRo = null;
let xedGalQ = ''; // Task 538: the Badge Gallery search query — lives while the box lives
/* Task 533 (owner: "The new you just created is showing glitches while scrolling up and
   down. Make it stable no background scrolling only show scroll for the pop up badge
   editor only.") — the site's own modal law, measured from its live compiled dialog
   (reka-ui DialogContent modal): while the editor is open NOTHING behind it may scroll.
   Both documents (this iframe and the parent dashboard page — same-origin) get
   overflow:hidden + scrollbar-gutter compensation, restored byte-exactly on close. With
   the background physically unable to scroll, the one-shot placement is exact for the
   box's whole lifetime and the Task-532 every-frame glue loop (the glitch source) is
   GONE — re-placing happens only on real viewport events (resize / rotation / keyboard). */
function xedLockScroll() {
  const locks = [];
  const lock = (doc, win) => {
    try {
      if (!doc || !doc.documentElement || !doc.body) return;
      const de = doc.documentElement, bd = doc.body;
      const sbw = Math.max(0, win.innerWidth - de.clientWidth); // classic scrollbar width (0 on overlay-scroll engines)
      const prevDe = de.getAttribute('style') || '', prevB = bd.getAttribute('style') || '';
      const sx = win.scrollX, sy = win.scrollY;
      de.style.overflow = 'hidden'; bd.style.overflow = 'hidden';
      de.style.scrollBehavior = 'auto'; bd.style.scrollBehavior = 'auto'; // the pin must never smooth-animate
      if (sbw > 0) de.style.paddingRight = sbw + 'px'; // the site's scroll-lock gutter compensation
      win.scrollTo(sx, sy); // some engines reset the scroll point when the root overflows
      /* the PIN — overflow:hidden stops USER scrolling, but a focus() reveal (the browser
         auto-scrolling the freshly-focused Name input into view) can still program-scroll
         an overflow:hidden ancestor — the exact drift the owner filmed. The site never
         meets this (its dialog is position:fixed, nothing to reveal), so while the box is
         open every scroll EVENT on this window is answered with an instant re-pin to the
         captured point. Event-driven — no per-frame loop. */
      const pin = () => { if (win.scrollX !== sx || win.scrollY !== sy) win.scrollTo(sx, sy); };
      win.addEventListener('scroll', pin, { passive: true });
      locks.push(() => {
        win.removeEventListener('scroll', pin);
        de.setAttribute('style', prevDe); bd.setAttribute('style', prevB); // the snapshot also restores scroll-behavior
        win.scrollTo(sx, sy);
      });
    } catch (e) { /* cross-origin or detached — the other document is still locked */ }
  };
  lock(document, window);
  try { if (window.parent && window.parent !== window && window.parent.document) lock(window.parent.document, window.parent); } catch (e) { /* cross-origin parent */ }
  return locks;
}
/* the Task-531 band∩document placement, now a one-shot + event-driven function.
   Task 536 (owner: "when typing url or name of the badge in badge editor its start to
   glitch and it doesnot show the editor pop up box"): the placement is now clamped to
   what the user can actually SEE — the band law intersected with THIS document's visual
   viewport AND the parent's (both same-origin). iOS opens the keyboard and input-zooms
   without ever resizing the layout: the visual viewport shrinks and pans while the
   layout numbers stand still, which is exactly how the box ended up cut off above the
   screen with only its footer showing. With an identity visual viewport every number is
   byte-identical to the old law — nothing moves on desktop. */
function placeXed() {
  if (!xedNode) return;
  const box = xedNode.firstElementChild;
  const band = typeof window.chipBand === 'function' ? window.chipBand() : null;
  if (!band) { box.classList.remove('abs'); box.style.top = ''; box.style.maxHeight = ''; return; } // standalone: the stylesheet's own centring + caps rule
  box.classList.add('abs');
  const bodyBottom = document.body.getBoundingClientRect().bottom + window.scrollY;
  let availTop = Math.max(0, band.top);
  let availBottom = Math.max(availTop + 248, Math.min(band.top + band.height, bodyBottom));
  const vis = win => { // a window's visual viewport in THIS document's coordinates
    try {
      const vv = win.visualViewport;
      if (!vv || !vv.height) return null;
      return { top: win.scrollY + (vv.offsetTop || 0), bottom: win.scrollY + (vv.offsetTop || 0) + vv.height };
    } catch (e) { return null; }
  };
  const t = vis(window);
  if (t && t.bottom > t.top) { availTop = Math.max(availTop, t.top); availBottom = Math.min(availBottom, t.bottom); }
  try { // the parent's visual viewport, mapped into iframe-doc coordinates: band.top already IS -feTop/z, so the visual pan just adds offsetTop/z on top of it
    const p = window.parent;
    if (p && p !== window && p.visualViewport && window.frameElement) {
      const z = (typeof window.chipZoom === 'function') ? window.chipZoom() : 1;
      const pTop = band.top + (p.visualViewport.offsetTop || 0) / z;
      const pBottom = pTop + p.visualViewport.height / z;
      if (pBottom > pTop) { availTop = Math.max(availTop, pTop); availBottom = Math.min(availBottom, pBottom); }
    }
  } catch (e) { /* cross-origin parent — the band law alone still rules */ }
  if (availBottom - availTop < 248) { // degenerate (mid-zoom frame) — fall back to the band law alone
    availTop = Math.max(0, band.top);
    availBottom = Math.max(availTop + 248, Math.min(band.top + band.height, bodyBottom));
  }
  const maxH = Math.max(240, Math.min(672, availBottom - availTop - 16)); // the site's own 42rem dialog cap, bounded by the visible band
  box.style.maxHeight = Math.round(maxH) + 'px';
  const dh = box.offsetHeight || 320;
  let top = availTop + Math.max(8, (availBottom - availTop - dh) / 2);
  top = Math.min(top, availBottom - dh - 8);
  top = Math.max(availTop + 8, top);
  box.style.top = Math.round(top) + 'px';
}
/* The site's exact swatch row (BadgeColorControl: 10 presets, checkerboard
   transparent, conic rainbow custom). 8-digit hexes are converted to the chip's
   own colour vocabulary (opaque FF-alpha strips to 6 digits, 00-alpha = 'none'). */
const XED_SWATCHES = ['#0B0B0B', '#1A1A1A', '#FFFFFF', '#FF858283', '#7C5CFF', '#00A8E1', '#84BD00', '#E50914', '#F7941D', '#00000000'];
const xedSwatchVal = h => h === '#00000000' ? 'none' : (/^#[0-9a-fA-F]{8}$/.test(h) && h.slice(1, 3).toUpperCase() === 'FF' ? '#' + h.slice(3).toLowerCase() : h.toLowerCase());
function xedIsTransparent(c) { return c === undefined || c === 'none'; } // undefined = follows category (renders through the palette the same way)
const xedHex6 = c => /^#[0-9a-fA-F]{6}$/.test(c || '');
function xedInputColorVal(b, k) { // the native <input type=color> wants a 6-digit hex
  const v = b[k];
  if (xedHex6(v)) return v;
  const g = G(b.g);
  return xedHex6(g[k]) ? g[k] : '#000000';
}
/* the BadgeChip replica — the site renders every badge as a 34px (sm 26px)
   rounded-[6px] pill: fill only in `filled` style, border only in `bordered`
   style, text bold 13px (sm 12px), or the image logo with 2px 3px padding. */
function xedChipEl(b, size) {
  const r = resolve(b), u = previewImg(b), h = size === 'sm' ? 26 : 34;
  const wrap = el('span', { className: 'xbadge' + (u ? ' has-img' : ''), title: b.n, style: {
    height: h + 'px',
    background: r.style.includes('filled') && r.fill !== 'none' ? r.fill : 'transparent',
    borderColor: r.style.includes('bordered') && r.border !== 'none' ? r.border : 'transparent',
    color: r.text,
    padding: u ? '2px 3px' : '0 8px',
  } });
  if (u) wrap.append(el('img', { src: u, alt: b.n, style: { height: '100%', width: 'auto', maxWidth: '100%', objectFit: 'contain', display: 'block' }, loading: 'lazy', decoding: 'async' }));
  else wrap.append(el('span', { style: { fontSize: size === 'sm' ? '12px' : '13px' } }, b.n));
  return wrap;
}
function xedRepaint() { // refresh the LIVE surfaces inside the open box (never rewrites a value the user is typing)
  if (!xedNode || !xedBadge) return;
  const chip = xedNode.querySelector('.xed-preview'); if (chip) chip.replaceChildren(xedChipEl(xedBadge, 'md'));
  xedRepaintStats();
  for (const k of ['fill', 'border', 'text']) {
    const row = xedNode.querySelector(`[data-xed-color="${k}"]`); if (!row) continue;
    row.classList.toggle('inh', xedBadge[k] === undefined);
    row.classList.toggle('none', xedBadge[k] === 'none');
    const eff = row.querySelector('.xed-hex');
    if (eff && document.activeElement !== eff) {
      const g = G(xedBadge.g);
      eff.placeholder = xedHex6(g[k]) ? g[k].toUpperCase() : 'follows category';
      eff.value = xedBadge[k] === 'none' ? 'transparent' : (xedHex6(xedBadge[k]) ? xedBadge[k].toUpperCase() : '');
    }
  }
  const st = xedNode.querySelector('[data-xed-style]');
  if (st && document.activeElement !== st) st.value = xedBadge.style || '';
  // Task 538: the gallery tile of the badge being edited follows the live edits (preview
  // chip, name, on/off dimming) — Badger's scheduleBadgePreview law: ONE tile, no rebuild.
  // Every edit path that matters already rides liveUpdate → repaintBadges → xedRepaint.
  const tile = xedNode.querySelector(`.xed-g-tile[data-bid="${CSS.escape(xedBadge.id)}"]`);
  if (tile) {
    const prev = tile.querySelector('.xed-g-prev'); if (prev) prev.replaceChildren(xedChipEl(xedBadge, 'sm'));
    const nm = tile.querySelector('.xed-g-name'); if (nm) nm.textContent = xedBadge.n;
    tile.classList.toggle('is-disabled', !xedBadge.on);
  }
}
function xedRepaintStats() {
  const stat = xedNode && xedNode.querySelector('.xed-stat'); if (!stat || !xedBadge) return;
  const name = xedBadge.n.trim(), pat = xedBadge.p.trim();
  if (!name || !pat) { stat.className = 'xed-stat'; stat.textContent = "Nuvio won't show this badge - it needs a name and a match pattern."; return; } // the site's own hint
  const c = compile(pat);
  if (c.err) { stat.className = 'xed-stat bad'; stat.textContent = 'Invalid pattern: ' + c.err; return; }
  const lines = S.titles.split('\n').map(x => x.trim()).filter(Boolean);
  const n = lines.filter(t => matches(xedBadge, t)).length;
  stat.className = 'xed-stat'; stat.textContent = `Valid. Matches ${n} of ${lines.length} preview titles.`;
}
function xedColorRow(label, key, opts = {}) {
  const row = el('div', { className: 'xed-row xed-color', 'data-xed-color': key });
  row.append(el('label', { className: 'xed-lbl', textContent: label }));
  const main = el('div', { className: 'xed-color-main' });
  const inp = el('input', { type: 'color', value: xedInputColorVal(xedBadge, key), title: label, 'aria-label': label });
  const hex = el('input', { type: 'text', className: 'xed-hex xed-in mono', spellcheck: false, 'aria-label': label + ' hex value' });
  const syncHex = () => {
    // inherited (↺) colours show the CATEGORY value as the placeholder — the field reads
    // alive like the site's, while the value itself stays honestly empty until typed.
    const g = G(xedBadge.g);
    hex.classList.remove('bad'); // Task 537: a blur that restores the last valid value also clears the stale red border
    hex.placeholder = xedHex6(g[key]) ? g[key].toUpperCase() : 'follows category';
    hex.value = xedBadge[key] === 'none' ? 'transparent' : (xedHex6(xedBadge[key]) ? xedBadge[key].toUpperCase() : '');
  };
  syncHex();
  const setVal = v => {
    if (v === 'none') xedBadge[key] = 'none';
    else if (v === undefined) delete xedBadge[key];
    else xedBadge[key] = v;
    inp.value = xedInputColorVal(xedBadge, key);
    if (key === 'fill') {
      if (xedBadge[key] === 'none') { if (xedBadge.style !== 'bordered') xedBadge.style = 'bordered'; } // the site's law: an explicitly transparent background flips the badge to bordered
      else if (xedBadge[key] === undefined && xedBadge.style === 'bordered' && G(xedBadge.g).style !== 'bordered') delete xedBadge.style; // Task 537: the ↺ (follow the category colour) must not PIN bordered — the transparent flip is the only thing that should have written it, so on a non-bordered category the pin dissolves and the badge follows the category look again (an explicit bordered pick on a non-bordered category is indistinguishable from the flip's pin — follow-category wins)
      else if (xedHex6(xedBadge[key]) && (xedBadge.style ?? G(xedBadge.g).style) === 'bordered') xedBadge.style = 'filled and bordered'; // Task 536 (owner: "editor for new badges background color is not working properly"): the Task-535 category flip law, mirrored per badge — a NEW badge follows its category, and a 'bordered' category paints NO background, so the pick changed nothing visible; the opaque fill now flips the style so it SHOWS
    }
    row.classList.toggle('none', xedBadge[key] === 'none');
    row.classList.toggle('inh', xedBadge[key] === undefined);
    syncHex();
    if (opts.flipsBg) { const st = xedNode && xedNode.querySelector('[data-xed-style]'); if (st && document.activeElement !== st) st.value = xedBadge.style || ''; }
    xedRepaint(); liveUpdate();
  };
  inp.addEventListener('input', () => setVal(inp.value.toLowerCase()));
  hex.addEventListener('input', () => {
    const t = hex.value.trim().toLowerCase();
    if (!t) return; // empty while typing — keep the last valid value
    if (t === 'none' || t === 'transparent') return setVal('none');
    const m = t.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
    if (!m) { hex.classList.add('bad'); return; }
    hex.classList.remove('bad');
    let h = m[1];
    if (h.length === 3) h = h.split('').map(x => x + x).join('');
    if (h.length === 8) { if (h.slice(0, 2) === '00') return setVal('none'); h = h.slice(2); } // AARRGGBB — chip's own import law
    setVal('#' + h);
  });
  hex.addEventListener('blur', syncHex);
  main.append(inp, hex);
  row.append(main);
  const dots = el('div', { className: 'xed-dots' });
  dots.append(el('button', { className: 'xed-dot inh', type: 'button', textContent: '↺', title: 'Follow the category colour', 'aria-label': label + ': follow category', onclick: () => setVal(undefined) }));
  for (const sw of XED_SWATCHES) {
    const v = xedSwatchVal(sw);
    /* Task 537: the tooltip/label showed the RAW 8-digit swatch hex (#FF858283) while the
       value actually applied everywhere is the 6-digit one (xedSwatchVal strips the alpha) —
       they now read the same. */
    const dot = el('button', { className: 'xed-dot' + (v === 'none' ? ' checker' : ''), type: 'button', title: v === 'none' ? 'Transparent' : v.toUpperCase(), 'aria-label': label + ': ' + (v === 'none' ? 'transparent' : v.toUpperCase()), style: v === 'none' ? {} : { background: v }, onclick: () => setVal(v) });
    dots.append(dot);
  }
  const custom = el('label', { className: 'xed-dot rainbow', title: 'Custom colour', 'aria-label': label + ': custom colour' });
  const customInp = el('input', { type: 'color', value: xedInputColorVal(xedBadge, key), 'aria-label': label + ': custom colour' });
  customInp.addEventListener('input', e => setVal(e.target.value.toLowerCase()));
  custom.append(customInp);
  dots.append(custom);
  row.append(dots);
  row.classList.toggle('none', xedBadge[key] === 'none');
  row.classList.toggle('inh', xedBadge[key] === undefined);
  return row;
}
/* Task 538: the gallery's render + tile-switch — same-to-same with Badger's
   renderBadgeGallery: the query filters name + pattern, the count reads
   "(N shown / M total)", every tile carries data-bid / aria-pressed / .active /
   .is-disabled, and a click selects that badge as the editor's target. */
function xedRenderGallery() {
  if (!xedNode || !xedBadge) return;
  const body = xedNode.querySelector('.xed-g-body'); if (!body) return;
  const q = xedGalQ.trim().toLowerCase();
  const list = S.badges.filter(b => !q || (b.n + ' ' + b.p).toLowerCase().includes(q));
  const count = xedNode.querySelector('.xed-g-count');
  if (count) count.textContent = `(${list.length} shown / ${S.badges.length} total)`;
  const grid = el('div', { className: 'xed-g-grid' });
  for (const b of list) {
    const active = b.id === xedBadge.id;
    const tile = el('button', { type: 'button', className: 'xed-g-tile' + (active ? ' active' : '') + (b.on ? '' : ' is-disabled'),
      'data-bid': b.id, 'aria-label': 'Edit ' + b.n, 'aria-pressed': String(active), title: 'Edit ' + b.n },
      el('span', { className: 'xed-g-prev' }, xedChipEl(b, 'sm')),
      el('span', { className: 'xed-g-name', textContent: b.n }));
    tile.addEventListener('click', () => xedGalleryOpen(b.id));
    grid.append(tile);
  }
  if (!list.length) grid.append(el('p', { className: 'xed-g-empty', textContent: 'No badges match.' }));
  body.replaceChildren(grid);
}
function xedGalleryOpen(id) {
  if (!xedNode) return;
  const nb = B(id);
  if (!nb || nb === xedBadge) return;
  /* Task 539 (owner: "fix when switching the badges from badge gallery its showing glitch
     of box disappears and opens again. Make it smooth changes and switching the badges
     without closing and opening") — the old switch path ran closeBadgeEditor() +
     openBadgeEditor(), so every tile click REMOVED the box node and appended a new one
     (the visible disappear/reopen), unlocked and re-locked the Task-533 scroll lock, and
     handed focus back to the catalog row in between. The switch now happens IN PLACE: the
     backdrop node SURVIVES (the wheel/touch guards, the scroll lock, the Task-536
     re-placers, the focusin law and the Tab trap keep running untouched), only the box
     content is rebuilt and swapped synchronously before the next paint, placeXed() re-fits
     it in the same frame, and the search text + active-tile focus ride over exactly as the
     Task-538 law demands. Nothing closes; nothing reopens. */
  const search = xedNode.querySelector('.xed-g-search');
  if (search) xedGalQ = search.value;
  xedBadge = nb;
  const built = buildXedBox(nb, { noAnim: true }); // Task 540: the swap must not replay the entry pop — see buildXedBox
  xedNode.replaceChildren(built.box);
  placeXed();
  xedRepaint();
  built.gSearch.value = xedGalQ;
  xedRenderGallery();
  const t = built.gBody.querySelector('.xed-g-tile.active');
  if (t) { try { t.focus({ preventScroll: true }); } catch (e) { /* detached */ } }
}
function buildXedBox(b, opts = {}) {
  /* Task 540 (owner: the gallery-switch glitch — "box disappears and opens again", still
     seen on the phone AFTER the Task-539 in-place swap): the swap was already in place, but
     built.box is a NEW section.xed, and .xed carries the entry pop (animation:xedPop .1s
     ease, from{opacity:0;scale(.95)}) — so every switch replayed the OPEN animation on the
     swapped-in node: the old content vanished instantly and the new box started invisible
     and popped in, reading exactly as a close+reopen. A switch now builds the box with
     noAnim — .xed.no-anim{animation:none} — so the content swap is a same-frame change on
     the open, already-positioned box: nothing disappears, nothing re-opens. A genuine open
     (openBadgeEditor) keeps the pop. */
  const box = el('section', { className: 'xed' + (opts.noAnim ? ' no-anim' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'xed-title' });
  const title = el('h2', { id: 'xed-title', textContent: 'Editing: ' + b.n });
  const head = el('header', { className: 'xed-head' },
    title,
    el('p', { className: 'xed-sub', textContent: "Adjust this badge's colors, logo, and match pattern." }),
    el('button', { className: 'xed-x', type: 'button', 'aria-label': 'Close', onclick: () => closeBadgeEditor() }, xSvg(XED_X, 16)));
  // the site's DialogScrollBody: the scroller is .xed-body (-mx-4 min-h-0) and the padded
  // content lives in .xed-content. Task 593: ONE column now — the Badge Gallery on top,
  // then the FR repo's badge editor, then the chip settings strip.
  const body = el('div', { className: 'xed-body' }, el('div', { className: 'xed-content xed-content-fr' }));
  /* Task 538 (owner: "add this Badge Gallery and show all the available/on badges that the
     selected pack or custom templates or available templates that our stream badge provides
     at the top above of the black screen of our badge editor, only show this when user open
     the badge editor and easy to acces other badges as well with same search feature and all
     same to same"): the Nintle/Badger Badge Gallery, ported same-to-same, sits at the TOP —
     Badger's own structure: header row (Badge Gallery title + "(N shown / M total)" count +
     the 180px "Search badges..." input), then the scrollable tile grid of EVERY badge the
     pack carries across ALL categories, each tile the badge's own rendered chip + its name.
     The gallery exists only inside the open box. UNCHANGED by Task 593 — the owner scoped
     the FR-editor swap to "below of gallery badge". */
  const gCount = el('span', { className: 'xed-g-count' });
  const gSearch = el('input', { type: 'search', className: 'xed-g-search xed-in', placeholder: 'Search badges...', spellcheck: false, 'aria-label': 'Search badges', style: { width: '180px', maxWidth: '100%' } });
  const gBody = el('div', { className: 'xed-g-body' });
  const gallery = el('div', { className: 'xed-gal' },
    el('div', { className: 'xed-g-head' },
      el('h3', { className: 'xed-g-title' }, 'Badge Gallery', gCount),
      gSearch),
    gBody);
  gSearch.addEventListener('input', () => { xedGalQ = gSearch.value; xedRenderGallery(); });
  /* Task 593 (owner: "Only change bellow of gallery badge to same to same of this new repo
     editor"): BELOW the gallery the editor is now the FR repo's own badge editor — the
     vendored farizmohd70/FR-Badges create page (MIT) running in a same-origin iframe:
     the live canvas preview with its "532 × 240 px … Nuvio limit 5.75" meta line, the
     Looks / Text / Icon / Colours / Shape / Pattern / Share tabs, Undo / Redo /
     Surprise me / Save — every setting and option same-to-same. The editor's own
     Pattern and name fields drive THIS badge live (the same rows the old form drove):
     pattern → b.p (the validity line below keeps announcing), name → b.n + the title.
     "Use design" (in the actions row) reads the editor's canvas and applies the drawn
     PNG to the badge. The chip-specific rows keep living in the strip below the editor
     so every chip setting the editor has always carried stays wired (the Task-529 law). */
  const frFrame = el('iframe', { className: 'xed-fr', src: 'fr/create.html?v=20261147', title: 'Badge design editor (FR Badges)' });
  const frWrap = el('div', { className: 'xed-frwrap' }, frFrame);
  frFrame.addEventListener('load', () => {
    try {
      const d = frFrame.contentDocument;
      if (!d) return;
      const q = sel => d.querySelector(sel);
      // pre-seed: the badge's own name and pattern start the design; the FR page's own
      // input listeners drive its render/test loops from the dispatched events.
      const pat = q('#pat'), txt = q('#txt'), nm = q('#nm');
      if (pat && b.p) { pat.value = b.p; pat.dispatchEvent(new Event('input', { bubbles: true })); }
      if (txt && b.n) { txt.value = b.n.slice(0, 24); txt.dispatchEvent(new Event('input', { bubbles: true })); }
      if (nm && b.n) { nm.value = b.n.slice(0, 40); nm.dataset.t = '1'; }
      // live bindings — the FR editor's own fields write the badge state as the user types
      if (pat) pat.addEventListener('input', () => { b.p = pat.value; xedRepaintStats(); liveUpdate(); });
      if (nm) nm.addEventListener('input', () => { b.n = nm.value.slice(0, 120); title.textContent = 'Editing: ' + b.n; liveUpdate(); xedRepaintStats(); });
    } catch (e) { /* same-origin only — the editor still works, just unbound */ }
  });
  // the chip settings strip — every row the pre-593 editor carried stays wired
  const nameIn = el('input', { type: 'text', className: 'xed-in', value: b.n, spellcheck: false, 'aria-label': 'Name', maxlength: '120' });
  nameIn.addEventListener('input', () => { b.n = nameIn.value; title.textContent = 'Editing: ' + b.n; liveUpdate(); xedRepaintStats(); });
  const imgIn = el('input', { type: 'url', className: 'xed-in mono', value: b.img || '', spellcheck: false, placeholder: 'Leave blank for a text badge', 'aria-label': 'Image URL' });
  imgIn.addEventListener('input', () => { b.img = imgIn.value.trim() || undefined; liveUpdate(); });
  /* Task 535 (owner: "add and integrate this no/off logo with working settings for badge
     editor before of loading logo on our new badge editor from our previous editor"): the
     previous editor's logo contract ("Image URL override — leave empty for a text badge"),
     integrated as an explicit no/off switch placed BEFORE the logo-loading (Image URL) row.
     ON = the badge's logo image shows; OFF = the no/off-logo state (additive b.imgOff; the
     URL is never lost; the previous editor's own leave-empty law still holds). Working
     settings everywhere: the live preview, the catalog rows, the export JSON and reopening
     the box all follow b.imgOff.
     Task 536 (owner: "on and off logo is not showing in the badge editor … you said already
     fixed and already added but its not there"): the row now renders for EVERY badge —
     borrowed badges included. They were skipped before, so the owner's borrowed pack had
     NO switch at all in the editor. Off on a borrowed badge hides the borrowed image and
     the badge falls back to its own look through the same previewImg/exportImg chain every
     badge follows; On brings it back. A fresh borrow always starts shown; undo-borrow
     clears the flag; nothing else moved. */
  const logoChk = el('input', { type: 'checkbox', checked: !b.imgOff, 'aria-label': 'Show logo image' });
  logoChk.addEventListener('change', () => { if (logoChk.checked) delete b.imgOff; else b.imgOff = true; liveUpdate(); xedRepaint(); });
  const logoRow = el('label', { className: 'xed-chk', title: b.borrowed ? 'Off = hide the borrowed image (the badge falls back to its own look)' : 'Off = text badge even when an image URL is set' }, logoChk, el('span', null, 'Show logo image'));
  const stat = el('p', { className: 'xed-stat', role: 'status', 'aria-live': 'polite' }); // Task 537: the validity line is announced (Valid. Matches N of M… / Invalid pattern)
  const grp = el('select', { className: 'xed-in', 'aria-label': 'Category' }, S.groups.map(g => el('option', { value: g.id, textContent: g.name, selected: g.id === b.g })));
  grp.addEventListener('change', () => { b.g = grp.value; G(b.g).open = true; renderCatalog(); xedRepaint(); liveUpdate(); });
  const styleSel = el('select', { className: 'xed-in', 'aria-label': 'Tag style', 'data-xed-style': '1' },
    el('option', { value: '', textContent: 'Follow category' }),
    STYLES.map(st => el('option', { value: st, textContent: st, selected: b.style === st })));
  styleSel.addEventListener('change', () => { if (styleSel.value) b.style = styleSel.value; else delete b.style; xedRepaint(); liveUpdate(); });
  const inc = el('input', { type: 'checkbox', checked: b.on, 'aria-label': 'Include in pack' });
  inc.addEventListener('change', () => { b.on = inc.checked; renderCatalog(); liveUpdate(); });
  const preview = el('div', { className: 'xed-preview' }, xedChipEl(b, 'md'));
  const strip = el('div', { className: 'xed-strip' },
    el('div', { className: 'xed-striprow' }, preview, stat),
    el('div', { className: 'xed-row' }, el('label', { className: 'xed-lbl', textContent: 'Name' }), nameIn),
    logoRow,
    el('div', { className: 'xed-row' }, el('label', { className: 'xed-lbl', textContent: 'Image URL' }), imgIn),
    xedColorRow('Background', 'fill', { flipsBg: true }),
    xedColorRow('Border', 'border'),
    xedColorRow('Text', 'text'),
    /* chip law (Task 529 owner order: EVERY chip setting the old editor carried stays
       wired, connected and working) — Category / Style / Include render as the site's own
       rows; the match pattern now lives in the FR editor's own Pattern tab above (its
       field writes b.p live), and the validity stat rides beside the live preview. */
    el('div', { className: 'xed-row' }, el('label', { className: 'xed-lbl', textContent: 'Category' }), grp),
    el('div', { className: 'xed-row' }, el('label', { className: 'xed-lbl', textContent: 'Style' }), styleSel),
    el('label', { className: 'xed-chk' }, inc, el('span', null, 'Include in pack')));
  const applyDesign = () => {
    try {
      const cv = frFrame.contentDocument && frFrame.contentDocument.querySelector('#cv');
      if (!cv || !cv.width) return msg('The design editor is still loading — try again in a moment.', true);
      b.img = cv.toDataURL('image/png');
      delete b.imgOff;
      liveUpdate(); xedRepaint();
      msg('Design applied to "' + b.n + '" — the badge now shows the drawn PNG.');
    } catch (e) { msg('Could not read the design canvas.', true); }
  };
  const actions = el('div', { className: 'xed-actions' },
    el('button', { className: 'xed-btn', type: 'button', title: 'Apply the design drawn in the editor above to this badge', onclick: applyDesign }, 'Use design'),
    el('button', { className: 'xed-btn', type: 'button', onclick: () => { dupBadge(b); closeBadgeEditor(); } }, xSvg(XED_COPY, 14), 'Duplicate'),
    b.base ? null : el('button', { className: 'xed-btn destructive', type: 'button', onclick: ev => {
      confirmDialog({
        title: 'Delete badge?',
        copy: `"${b.n}" will be removed from your badge pack. This cannot be undone.`,
        action: 'Delete', btn: ev.currentTarget, fn: () => { closeBadgeEditor(); delBadge(b); },
      });
    } }, xSvg(XED_TRASH, 14), 'Delete'),
    b.base ? el('button', { className: 'xed-btn', type: 'button', onclick: () => { resetBadge(b); xedRepaint(); } }, 'Reset') : null);
  body.firstElementChild.append(gallery, frWrap, strip, actions);
  const foot = el('footer', { className: 'xed-foot' },
    el('button', { className: 'xed-done', type: 'button', textContent: 'Done', onclick: () => closeBadgeEditor() }));
  box.append(head, body, foot);
  return { box, nameIn, gSearch, gBody }; // Task 539: the box builder — openBadgeEditor mounts it; xedGalleryOpen swaps it in place
}
function openBadgeEditor(b, opener, opts = {}) {
  closeBadgeEditor();
  xedBadge = b; xedOpener = opener || (document.activeElement && document.activeElement.nodeType ? document.activeElement : null);
  const { box, nameIn, gSearch, gBody } = buildXedBox(b);
  const bd = el('div', { className: 'xed-backdrop', onclick: e => { if (e.target === bd) closeBadgeEditor(); } }, box);
  xedNode = bd;
  document.body.append(bd);
  // THE SITE'S MODAL LAW (Task 533, owner: "Make it stable no background scrolling only
  // show scroll for the pop up badge editor only"): the background — this document AND the
  // parent dashboard page — is LOCKED the whole time the box is open, exactly like the
  // site's reka-ui modal dialog. Nothing behind the box can scroll, so the box can never
  // drift or glitch while scrolling; only the popup's own body scrolls (the Task-531
  // band∩document placement, one-shot + re-placed on real viewport events only).
  const stopScroll = e => { if (e.target === bd) e.preventDefault(); }; // wheel/touch that START on the dimmed area can never scroll anything
  bd.addEventListener('wheel', stopScroll, { passive: false });
  bd.addEventListener('touchmove', stopScroll, { passive: false });
  xedUnlock = xedLockScroll();
  placeXed();
  const repl = () => { if (xedNode) placeXed(); };
  const rtargets = [[window, 'resize'], [window, 'orientationchange']];
  try { if (window.visualViewport) rtargets.push([window.visualViewport, 'resize']); } catch (e) { /* old engine */ }
  try {
    if (window.parent && window.parent !== window) {
      rtargets.push([window.parent, 'resize'], [window.parent, 'orientationchange']);
      if (window.parent.visualViewport) rtargets.push([window.parent.visualViewport, 'resize']);
    }
  } catch (e) { /* cross-origin parent — the band law still held at open */ }
  for (const [t, ev] of rtargets) { try { t.addEventListener(ev, repl); xedResize.push([t, ev, repl]); } catch (e) { /* detached */ } }
  /* Task 536 (owner: "when typing url or name of the badge in badge editor its start to
     glitch and it doesnot show the editor pop up box"): two more event-driven re-placers.
     ① the document behind the box CHANGES SIZE on every keystroke (the live catalog rows
     repaint, images decode, category switches rebuild) — a ResizeObserver on the body (the
     one signal for all of them; the box is position:absolute, so its own placement can
     never feed back) keeps the box glued to the visible band while typing. ② the focus
     moment (the keyboard's cue): place FIRST, then reveal the focused field INSIDE the
     box's own scroller — so the browser never needs to reveal-scroll the locked page
     (the scroll-pitch fight the owner filmed). Nothing loops. */
  try { if (typeof ResizeObserver === 'function') { xedRo = new ResizeObserver(repl); xedRo.observe(document.body); } } catch (e) { xedRo = null; }
  const onFocus = e => {
    if (!xedNode) return;
    placeXed();
    const t = e.target;
    if (t && t.closest && t.closest('.xed-body')) { try { t.scrollIntoView({ block: 'nearest' }); } catch (e2) { /* old engine */ } }
  };
  bd.addEventListener('focusin', onFocus);
  xedResize.push([bd, 'focusin', onFocus]);
  xedRepaint();
  xedKey = e => {
    // A confirm dialog (Delete) sits ON TOP of this box — while it is open its own
    // window-level key handler owns Escape and Tab; this box must not react.
    if (dlgNode) return;
    if (e.key === 'Escape') { closeBadgeEditor(); return; }
    if (e.key !== 'Tab' || !xedNode) return;
    const f = [...xedNode.querySelectorAll('button,input,select,textarea')].filter(n => !n.disabled);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (!xedNode.contains(document.activeElement)) { e.preventDefault(); first.focus({ preventScroll: true }); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus({ preventScroll: true }); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus({ preventScroll: true }); }
  };
  addEventListener('keydown', xedKey);
  // Task 538 gallery boot: the query rides in from a gallery switch (the search keeps its
  // text across the switch, Badger's behavior), the tiles render once, and a box opened
  // from a gallery tile focuses its own active tile instead of stealing the Name field.
  xedGalQ = opts.galleryQ || '';
  gSearch.value = xedGalQ;
  xedRenderGallery();
  if (opts.fromGallery) { const t = gBody.querySelector('.xed-g-tile.active'); if (t) { try { t.focus({ preventScroll: true }); } catch (e) { /* detached */ } } }
  else setTimeout(() => { try { nameIn.focus({ preventScroll: true }); nameIn.select(); } catch (e) { /* detached */ } }, 0);
}
function closeBadgeEditor() {
  if (xedKey) { removeEventListener('keydown', xedKey); xedKey = null; }
  for (const [t, ev, fn] of xedResize.splice(0)) { try { t.removeEventListener(ev, fn); } catch (e) { /* detached */ } } // Task 533: the event-driven re-placers die with the box
  if (xedRo) { try { xedRo.disconnect(); } catch (e) { /* detached */ } xedRo = null; } // Task 536: the body-size re-placer dies with the box
  while (xedUnlock.length) { try { xedUnlock.pop()(); } catch (e) { /* detached */ } } // Task 533: background scroll restores exactly as it was
  if (xedNode) { xedNode.remove(); xedNode = null; }
  xedBadge = null;
  // Task 519 focus law: hand focus BACK to the control that opened the box. The catalog
  // re-renders BEFORE the box opens (the ✎ handler), so the captured opener can be a
  // detached node — fall through to the live row's own ✎ (or the + ADD button).
  if (xedOpener && xedOpener.isConnected && xedOpener !== document.body) { try { xedOpener.focus(); } catch (e) { /* detached */ } }
  else if (S.sel) { try { const row = document.querySelector(`.brow[data-id="${CSS.escape(S.sel)}"] .sq[title="Edit"]`); if (row) row.focus(); } catch (e) { /* detached */ } }
  xedOpener = null;
}


function uid() { return 'c-' + Math.random().toString(36).slice(2, 8); }
function newBadgeIn(g) {
  // Task 514: the per-catalogue + ADD path — the badge is born in THIS category (the group is
  // opened if needed). Task 529: it opens straight into the Xperience editor BOX.
  const b = { id: uid(), g: g.id, n: 'NEW', p: '(?i)\\bnew\\b', on: true, base: false };
  S.badges.push(b); S.sel = b.id; g.open = true;
  renderAll(); save();
  openBadgeEditor(B(b.id), null);
}
function newCatalogue() {
  // Task 514 (owner: "change the add custom badge to add new catalogue and create a new
  // catalogue like resolution, codex and like other with add an option to rename the
  // catalogue"): the old end-of-list "+ New custom badge" is now "+ New catalogue". The new
  // category behaves like every built-in one (toggle rows, +/−, reorder, + ADD, rename) and
  // the rename row opens straight away so it can be named on the spot.
  const proto = S.groups[0] || {};
  // Task 538 (owner: "Change the label from NEW CATALOGUE to NEW CATEGORY. For our stream
  // badge sections for creating new category."): the created category's default name follows
  // the button — "New category".
  const g = { id: 'g-' + Math.random().toString(36).slice(2, 8), name: 'New category', fill: proto.fill, border: proto.border, text: proto.text, style: proto.style, open: true };
  S.groups.push(g);
  renameId = g.id;
  renderAll(); save();
  const node = document.querySelector(`.grp[data-gid="${g.id}"]`);
  if (node && window.parent !== window) { try { const z = (typeof window.chipZoom === 'function') ? window.chipZoom() : 1; window.parent.postMessage({ type: 'phoenix-badge-anchor', id: 'catalog', top: (node.getBoundingClientRect().top + window.scrollY) * z }, '*'); } catch (e) { /* parent gone */ } }
  else if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- Task 538: COPY / PASTE CATEGORY (the Nintle/Badger law, same-to-same) ----------
   Owner: "add this copy category option beside of add in every category section. And also add
   option for paste category below of add new category option. Make sure copy category copies
   all the badges it has with category names and everything fully and working, and when press
   the paste category automatically paste and show all the pasted category name and badges
   under it has all toggled on and off all badges without needing to manually paste the copied
   category." MEASURED in the Nintle/Badger repo before a line of code (index.html):
   buildCopiedGroupPayload snapshots the WHOLE group + every filter with spread copies (so
   names, colours and the isEnabled toggle states ride along), saveCopiedGroupToStorage keeps
   it in localStorage under a v1 clipboard key with an in-memory fallback, and
   pasteCopiedGroupIntoState re-ids the group + badges through makeUniqueId, pushes them,
   OPENS the pasted group and re-renders — no manual clipboard paste anywhere. The same law
   here: COPY CATEGORY (beside each category's + ADD) snapshots {group, badges} with the
   exact on/off states; Paste category (below + New category) mints unique ids, appends,
   opens the pasted category so its name and badges SHOW immediately, and the toggles come
   back exactly as copied (on stays on, off stays off — nothing pre-toggled for the user to
   redo). Pasted badges follow the Duplicate precedent (base:false — they are pack entries
   now, deletable, never catalog-resurrected; borrowed badges keep riding their borrowed
   image exactly like a Duplicate does). */
const CAT_CLIP_KEY = 'streamBadge.categoryClipboard.v1';
let copiedCatPayload = null;
function saveCopiedCategory(p) {
  copiedCatPayload = p;
  try { localStorage.setItem(CAT_CLIP_KEY, JSON.stringify(p)); } catch (e) { /* storage unavailable — the in-memory copy keeps working */ }
}
function loadCopiedCategory() {
  try {
    const raw = localStorage.getItem(CAT_CLIP_KEY);
    if (raw) { const p = JSON.parse(raw); if (p && p.group && Array.isArray(p.badges)) { copiedCatPayload = p; return p; } }
  } catch (e) { /* corrupt — fall through to the in-memory copy */ }
  return (copiedCatPayload && copiedCatPayload.group && Array.isArray(copiedCatPayload.badges)) ? copiedCatPayload : null;
}
function copyCategory(g) {
  const all = S.badges.filter(b => b.g === g.id);
  saveCopiedCategory({ version: 1, copiedAt: new Date().toISOString(), group: { ...g }, badges: all.map(b => ({ ...b })) });
  // Task 539 (owner: "remove this extra details showing after copying the category … Only
  // show COPIED CATEGORY \"RESOLUTIONS\" … only"): the toast is EXACTLY this — no badge
  // count, no next-step sentence (Badger's own status is the same one-liner shape).
  msg(`COPIED CATEGORY "${g.name}"`);
}
function makeUniqueId(seed, existing, prefix) {
  const base = String(seed || '').trim().replace(/\s+/g, '-').replace(/[^a-zA-Z0-9_-]/g, '').replace(/^-+/, '').toLowerCase() || (prefix + '-' + (existing.size + 1));
  let c = base, i = 2;
  while (existing.has(c)) { c = base + '-' + i; i++; }
  existing.add(c);
  return c;
}
function pasteCategory() {
  const p = loadCopiedCategory();
  if (!p) return msg('No copied category found yet. Copy a category first.', true);
  const gids = new Set(S.groups.map(g => g.id));
  const bids = new Set(S.badges.map(b => b.id));
  const ngid = makeUniqueId(p.group.id || p.group.name, gids, 'g');
  // Task 539 (owner: "change the categories name from resolution to other as per the user
  // copy and pasted"): the pasted category never keeps the copied name — the site's own
  // duplicate naming law ("{name} copy", the dupBadge/Task-529 precedent), deduped through
  // Badger's own counter law ("{name} copy 2", "{name} copy 3", …) when taken. The badges
  // inside keep their names (they ARE the copies); only the category is renamed.
  const base = String(p.group.name || '').trim() || 'Category';
  const taken = new Set(S.groups.map(x => String(x.name || '').trim().toLowerCase()));
  let nm = base + ' copy', i = 2;
  while (taken.has(nm.toLowerCase())) { nm = base + ' copy ' + i; i++; }
  const ng = { ...p.group, id: ngid, name: nm, open: true };
  const added = p.badges.map(b => ({ ...b, id: makeUniqueId(b.id || b.n, bids, 'b'), g: ngid, base: false }));
  S.groups.push(ng);
  S.badges.push(...added);
  renderAll(); save();
  // Task 539: the toast is EXACTLY this — no badge count, no toggle sentence.
  msg(`PASTED CATEGORY "${nm}"`);
}
function dupBadge(b) {
  // Task 529: the copy naming follows the site's duplicateFilter law ("{name} copy"),
  // inserted after the original and selected — the editor box then closes onto the list.
  const c = { ...b, id: uid(), base: false, n: b.n + ' copy' };
  S.badges.splice(S.badges.indexOf(b) + 1, 0, c); S.sel = c.id; G(c.g).open = true;
  renderAll(); save();
}
function delBadge(b) {
  // Task 513: owner-deleted catalog badges persist as deleted (normalize() would otherwise
  // resurrect them on every load, so their ids land in S.deletedIds — additive state field;
  // v1 stays v1, old saved states load fine). Since Task 514 the confirmation that guards
  // this is the formatter-style DIALOG (confirmDelete) instead of the two-tap arm.
  S.badges.splice(S.badges.indexOf(b), 1);
  if (b.base) (S.deletedIds ||= []).push(b.id);
  if (S.sel === b.id) S.sel = null;
  renderAll(); save();
}
function delGroup(g) {
  // Task 516: the slide-to-delete CATEGORY delete (owner: "add this slide to delete feature
  // from right to left only for categories options with confirm delete option to delete it").
  // The group AND its badges leave the pack; base badge ids land in S.deletedIds (the
  // Task-513 law — normalize() would otherwise resurrect them) and the group id lands in the
  // additive S.deletedGroups list (v1 schema unchanged, old saved states load fine) so the
  // catalogue does not come back on the next load either. Both Resets (the badges-section
  // ↺ Reset and Start's Reset everything) restore deleted catalogues.
  // Task 519: the pack needs at least ONE catalogue — deleting the last one used to leave
  // an editor whose Import path (S.groups[0]) would throw. Refuse honestly instead.
  if (S.groups.length <= 1) {
    renderCatalog();
    msg('Keep at least one category — badges need a category to live in. Reset brings the defaults back.', true);
    return;
  }
  const idx = S.groups.indexOf(g); if (idx >= 0) S.groups.splice(idx, 1);
  const gone = S.badges.filter(b => b.g === g.id);
  S.badges = S.badges.filter(b => b.g !== g.id);
  for (const b of gone) if (b.base) (S.deletedIds ||= []).push(b.id);
  (S.deletedGroups ||= []).push(g.id);
  if (S.sel && !B(S.sel)) S.sel = null;
  renderAll(); save();
  msg(`Category "${g.name}" deleted. Reset brings it back.`);
}
/* Task 516: the right-to-left slide gesture on a CATEGORY card. Pointer-event based (touch
   and mouse), RIGHT-TO-LEFT ONLY (the owner's "from right to left only"): the content layer
   slides left over the red Delete panel that sits behind it in .grp. Vertical scrolling stays
   native (touch-action: pan-y on the card; the gesture is only claimed after it proves
   horizontal — |dx| > |dy| past 8px), a dragged card never fires the row's toggle click
   (capture-phase suppression), a release past the latch keeps the panel open, and any
   re-render simply rebuilds the card closed. */
function attachSwipe(slider) {
  const DEL_W = 86, LATCH = 52;
  let sx = 0, sy = 0, pid = null, locked = null, dx = 0, open = false, dragged = false;
  const card = slider.closest('.grp');
  const setX = x => { slider.style.transform = x ? `translateX(${x}px)` : ''; };
  slider.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (slider.querySelector('.grp-rename')) return; // renaming — never steal the input's gesture
    pid = e.pointerId; sx = e.clientX; sy = e.clientY; locked = null; dx = 0; dragged = false;
  }, { passive: true });
  slider.addEventListener('pointermove', e => {
    if (pid === null || e.pointerId !== pid) return;
    const mx = e.clientX - sx, my = e.clientY - sy;
    if (locked === null) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      locked = Math.abs(mx) > Math.abs(my) ? 'h' : 'v';
      if (locked === 'h') { try { slider.setPointerCapture(pid); } catch (err) { /* detached */ } slider.classList.add('dragging'); } // Task 537: the transition rides a class — the old `[style*="translateX"]` selector still matched at RELEASE (the transform is inline), so the latch snap never animated
    }
    if (locked !== 'h') return;
    dragged = Math.abs(mx) > 8;
    dx = Math.max(-DEL_W - 12, Math.min(0, open ? -DEL_W + mx : mx)); // right-to-left only
    setX(dx);
  }, { passive: true });
  const end = e => {
    if (pid === null || e.pointerId !== pid) return;
    if (locked === 'h') {
      slider.classList.remove('dragging'); // Task 537: removed BEFORE the final transform so the .18s ease actually plays
      open = dx <= -LATCH;
      setX(open ? -DEL_W : 0);
      if (dragged) { // a horizontal drag must never also toggle the category open/closed
        card.dataset.swipeSup = '1';
        setTimeout(() => { delete card.dataset.swipeSup; }, 350);
      }
    }
    pid = null; locked = null; dx = 0;
  };
  slider.addEventListener('pointerup', end, { passive: true });
  slider.addEventListener('pointercancel', e => {
    if (pid === null || e.pointerId !== pid) return;
    slider.classList.remove('dragging');
    open = false; setX(0); pid = null; locked = null; dx = 0;
  }, { passive: true });
  card.addEventListener('click', e => {
    if (card.dataset.swipeSup) { e.stopPropagation(); e.preventDefault(); }
  }, true);
}
/* Task 529: inline SVG builders for the editor box's action icons — the site draws the
   lucide copy + trash glyphs on its Duplicate/Delete buttons; unicode emoji would render
   coloured and out of place. Two rounded rects (copy) and the trash-2 paths. */
const XED_X = ['M18 6 6 18', 'm6 6 12 12']; // lucide x — the site's DialogContent close glyph
const XED_COPY = ['M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1', 'M9 9h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z'];
const XED_TRASH = ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M10 11v6', 'M14 11v6'];
function xSvg(paths, size) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size || 14); s.setAttribute('height', size || 14);
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  for (const d of paths) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
}
/* Task 514 (owner: "Use the same remove option that you have used in formatter saved sections
   for saved formats with confirmation as well — its not showing confirm delete"): the two-tap
   arm + toast from Task 513 was INVISIBLE in the embed — the toast is position:fixed at the
   bottom of the whole content-sized iframe document, several thousand px below the visible
   band. Replaced with the formatter's own saved-template dialog (configure.js deleteConfirm):
   backdrop + alertdialog, "will be removed … This cannot be undone.", Delete (red) first,
   Cancel last, backdrop/✕/Escape cancel. The dialog is anchored to the TAPPED BUTTON's
   document position (the user just tapped there, so it is on screen by construction; the
   visible-band clamp via chipBand() refines it), so no parent round-trip is needed. */
let dlgNode = null, dlgKey = null, dlgOpener = null, dlgUnlock = null;
function closeDeleteDialog() {
  if (dlgKey) { removeEventListener('keydown', dlgKey); dlgKey = null; }
  if (dlgNode) { dlgNode.remove(); dlgNode = null; }
  /* Task 537: the dialog's own scroll lock (when it opened WITHOUT the editor box, whose
     lock is already holding both documents) restores byte-exactly — the same law the
     Task-533 editor lock follows. */
  if (dlgUnlock) { while (dlgUnlock.length) { try { dlgUnlock.pop()(); } catch (e) { /* detached */ } } dlgUnlock = null; }
  if (dlgOpener) { try { dlgOpener.focus(); } catch (e) { /* detached */ } dlgOpener = null; }
}
/* Task 515: the Task-514 delete dialog generalized (same DOM, same order, same focus law —
   the deletes keep their exact copy through confirmDelete below). The pack Reset uses it with
   its own wording. */
/* Task 521 (owner: "fix for this reset conformation to show same like our account reset, in
   the middle not on the left top corner … for both reset in stream badge sections start tabs
   reset everything and badge sections reset badges options"): opts.center rendered the dialog
   CENTERED IN THE VISIBLE BAND — the same dead-center presentation the dashboard's account
   reset modal (install-modal-backdrop grid place-items:center) gives on the parent document;
   the badge/catalogue DELETE dialogs kept the Task-514 anchor-to-the-tapped-button placement. */
/* Task 554 (owner: "fix this issue its showing in random places fix it to show in middle
   while deleteing in stream badge sections" — the screenshots show the DELETE CATEGORY box
   landing at a different spot every time): the anchor-to-button placement is RETIRED. The
   band clamp that kept the Task-514 box on screen also made it land wherever the clamped
   button happened to sit — which reads as a random position on a phone. EVERY confirm dialog
   (the badge ✕ deletes, the category slide-panel deletes, the editor-box Delete and both
   Resets) now renders dead-center of the VISIBLE band — the account-reset presentation the
   owner already approved in Task 521 — and stays horizontally centered (left:50% +
   translateX(-50%) from the .dlg rules). Centering keeps the box on screen by construction:
   the band IS what the parent can currently see. Standalone keeps the stylesheet's own fixed
   viewport centering (no band → no .abs). btn keeps its Task-519 focus-return role;
   opts.center is gone — nothing passes it and nothing anchors anymore. */
function confirmDialog(opts) {
  closeDeleteDialog();
  const box = el('section', { className: 'dlg', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'dlg-title' },
    el('div', { className: 'dlg-head' },
      el('h2', { id: 'dlg-title', textContent: opts.title }),
      el('button', { className: 'sq', type: 'button', 'aria-label': 'Cancel', textContent: '✕', onclick: closeDeleteDialog })),
    el('p', { className: 'dlg-copy' }, opts.copy),
    el('div', { className: 'dlg-actions' },
      el('button', { className: 'btn danger', type: 'button', textContent: opts.action, onclick: () => { closeDeleteDialog(); opts.fn(); } }),
      el('button', { className: 'btn', type: 'button', textContent: 'Cancel', onclick: closeDeleteDialog })));
  const bd = el('div', { className: 'dlg-backdrop', onclick: e => { if (e.target === bd) closeDeleteDialog(); } }, box);
  dlgNode = bd;
  /* Task 537: the confirm dialog locks background scroll exactly like the Task-533 editor
     box does — in the embed, wheeling the dimmed backdrop scrolled the PARENT page and could
     carry the absolutely-anchored dialog out of view. Only when the editor box is NOT open
     (its own lock already holds both documents; the dialog then opens on top of it). */
  if (!xedNode) dlgUnlock = xedLockScroll();
  dlgOpener = (opts.btn && opts.btn.nodeType) ? opts.btn : (document.activeElement || null); // Task 519: focus return target
  document.body.append(bd);
  // Task 554: in the embed the dialog sits dead-center of the VISIBLE band (iframe scrollY
  // is 0 — the content-sized document never scrolls internally), clamped into the
  // band ∩ document overlap. Horizontally centered by the .dlg rules (left:50% +
  // translateX(-50%)); the .abs class swaps fixed for the band-absolute positioning.
  const band = typeof window.chipBand === 'function' ? window.chipBand() : null;
  if (band) {
    box.classList.add('abs');
    const dh = box.offsetHeight;
    const bodyBottom = document.body.getBoundingClientRect().bottom + window.scrollY;
    const bandBottom = Math.min(band.top + band.height, bodyBottom);
    let top = band.top + Math.max(8, (band.height - dh) / 2);
    top = Math.max(band.top + 8, Math.min(top, bandBottom - dh - 8));
    box.style.top = Math.max(8, Math.round(top)) + 'px';
  }
  dlgKey = e => {
    if (e.key === 'Escape') { closeDeleteDialog(); return; }
    // Task 519: keep Tab cycling INSIDE the dialog (a real focus trap — the page behind a
    // modal must not take focus while the dialog is open).
    if (e.key !== 'Tab' || !dlgNode) return;
    const f = [...dlgNode.querySelectorAll('button,[href],input,select,textarea')].filter(n => !n.disabled);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (!dlgNode.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  addEventListener('keydown', dlgKey);
  const del = box.querySelector('.btn.danger'); if (del) del.focus();
}
function confirmDelete(label, btn, fn) {
  confirmDialog({ title: 'Delete badge?', copy: `"${label}" will be removed from your badge pack. This cannot be undone.`, action: 'Delete', btn, fn });
}
function resetBadge(b) {
  const d = C.badges.find(x => x.id === b.id); if (!d) return;
  /* Task 537: `borrowed` died with the reset too — Reset restores the badge's OWN catalog
     look, so a borrowed badge reset to a text badge kept `borrowed: true`: the Style tab kept
     counting it ("N badges use borrowed images"), the borrow credit stayed, and the preset /
     colour mass-clears kept skipping it forever. Same flag set undoBorrow clears. */
  Object.assign(b, { n: d.n, p: d.p, g: d.g }); delete b.fill; delete b.border; delete b.text; delete b.style; delete b.img; delete b.imgOff; delete b.borrowed;
  renderAll(); save();
}

function renderCoverage(box, lines, list) {
  // Task 519: the summary was a fresh <details> on every pass, so TYPING in the titles box
  // or the editor collapsed it mid-read. Reopen it when it was open before the rebuild.
  const wasOpen = !!box.querySelector('details')?.open;
  box.replaceChildren();
  if (!lines.length || !list.length) { box.hidden = true; return; }
  box.hidden = false;
  const counts = new Map(list.map(b => [b, 0])), bare = [];
  for (const t of lines) {
    let any = false;
    for (const b of list) if (matches(b, t)) { counts.set(b, counts.get(b) + 1); any = true; }
    if (!any) bare.push(t);
  }
  const unused = list.filter(b => !counts.get(b)), used = list.filter(b => counts.get(b)).sort((a, b) => counts.get(b) - counts.get(a));
  const chip = (b, n) => el('span', { className: 'ccount' }, b.n, n == null ? '' : el('i', null, ` ×${n}`));
  const sum = `${lines.length - bare.length} of ${lines.length} titles get a badge · ${used.length} of ${list.length} badges matched`;
  const d = el('details', { className: 'cov' }, el('summary', null, 'Coverage: ' + sum));
  if (wasOpen) d.open = true; // Task 519: typing no longer collapses the coverage summary
  if (bare.length) d.append(el('p', { className: 'hint' }, 'Titles with no badge (check your patterns, or these titles are missing tags):'),
    el('ul', { className: 'cbare' }, bare.slice(0, 8).map(t => el('li', null, t))));
  if (used.length) d.append(el('p', { className: 'hint' }, 'Matched most often:'), el('div', { className: 'cwrap' }, used.slice(0, 12).map(b => chip(b, counts.get(b)))));
  if (unused.length) d.append(el('p', { className: 'hint' }, `Never matched by these ${lines.length} title${lines.length === 1 ? '' : 's'} (fine if they are rare; paste more titles to test them):`),
    el('div', { className: 'cwrap' }, unused.map(b => chip(b))));
  box.append(d);
}
/* Task 557: the FULL export JSON lives here (renderExport refreshes it every pass);
   #out only shows a bounded preview of it — see the Task-557 note in renderExport. */
const EXPORT_PREVIEW_CAP = 50000;
let exportFull = '';

function renderPreview() {
  const box = $('#cards'); box.replaceChildren();
  const lines = S.titles.split('\n').map(x => x.trim()).filter(Boolean);
  const list = ordered();
  const cov = $('#coverage'); if (cov) renderCoverage(cov, lines, list);
  for (const t of lines) {
    const hits = list.filter(b => matches(b, t));
    box.append(el('div', { className: 'card' }, el('div', { className: 't' }, t),
      el('div', { className: 'b' }, hits.length ? hits.map(badgeEl) : el('span', { className: 'none' }, 'no badges match'))));
  }
  if (!lines.length) box.append(el('div', { className: 'card' }, el('span', { className: 'none' }, 'Add a stream title above to see badges.')));
}

function renderExport() {
  const pack = build();
  /* Task 557 (owner: "when moving from any tabs to export it takes too long to open export
     tabs, fix it to make it quicker"): MEASURED live at phone-class CPU (4x throttle, the
     owner's real 221-filter/571KB pack) — the 571KB JSON cost ~5ms to stringify and ~1ms
     to assign, but UNHIDING the export section laid out the giant textarea for ~490ms of
     frozen main thread on every tab open. THE FIX: the #out textarea shows a bounded
     PREVIEW (the first EXPORT_PREVIEW_CAP chars + an honest note) while every consumer
     that needs the whole pack — Copy JSON, Download, the gist push, the share-link
     snapshot and the staleness check — reads exportFull (the FULL string, refreshed here
     on every render). Packs under the cap render byte-identically to before. */
  exportFull = JSON.stringify(pack, null, 2);
  $('#out').value = exportFull.length > EXPORT_PREVIEW_CAP
    ? exportFull.slice(0, EXPORT_PREVIEW_CAP) + '\n… (truncated preview — the full ' + Math.round(exportFull.length / 1024) + ' KB pack rides Copy JSON, Download and the gist push)'
    : exportFull;
  const un = $('#url-note'); if (un && !$('#url-box').hidden) {
    const stale = urlFor && urlFor !== exportFull;
    $('#url-box').classList.toggle('stale', !!stale);
    un.dataset.stale = stale ? '1' : '';
    const base = un.textContent.replace(/ ⚠.*$/, '');
    un.textContent = stale ? base + ' ⚠ You changed the pack since this link was made. Create a new link.' : base;
  }
  const h = $('#health'); h.replaceChildren();
  const add = (ok, text, warn) => h.append(el('li', { className: ok ? '' : (warn ? 'w' : '') }, el('b', null, ok ? '✓' : (warn ? '·' : '!')), text));
  const list = ordered();
  if (!list.length) add(false, 'The pack is empty. Turn on at least one badge.');
  else add(true, `${pack.filters.length} badges in ${pack.groups.length} categories.`);
  const bad = list.filter(b => compile(b.p).err);
  if (bad.length) add(false, `Invalid pattern in: ${bad.map(b => b.n).join(', ')}. Nuvio may ignore these.`);
  else if (list.length) add(true, 'Every pattern compiles in this browser.');
  const blank = list.filter(b => !b.n.trim() || !b.p.trim());
  if (blank.length) add(false, 'Some badges have an empty name or pattern.');
  const seen = {}; list.forEach(b => { const k = b.g + '|' + b.n; seen[k] = (seen[k] || 0) + 1; });
  const dup = Object.keys(seen).filter(k => seen[k] > 1).map(k => k.split('|')[1]);
  if (dup.length) add(false, `Same name twice in a category: ${[...new Set(dup)].join(', ')}.`, true);
  const lines = S.titles.split('\n').map(x => x.trim()).filter(Boolean);
  if (lines.length) {
    const dead = list.filter(b => !compile(b.p).err && !lines.some(t => matches(b, t)));
    add(true, `${list.length - dead.length - bad.length} of ${list.length} badges match at least one preview title.`, true);
  }
  const ab = $('#art-box'); ab.hidden = !(S.mode === 'image' && S.theme === 'custom');
  $('#embed').checked = embedOn(); $('#embed').disabled = S.tone !== 'color';
  if (!ab.hidden) {
    if (embedOn()) add(true, `Images are embedded in the JSON (about ${Math.round(exportFull.length / 1024)} KB), so nothing needs hosting. If badges show empty in Nuvio, untick Embed and use the ZIP.`, true);
    else add(true, `Upload the artwork ZIP so the files are reachable at ${baseUrl()}custom/`, true);
  }
  if (S.mode === 'image' && S.theme !== 'custom' && S.tone !== 'color') add(true, `Recolored images are embedded in the JSON (about ${Math.round(exportFull.length / 1024)} KB), so nothing needs hosting.`, true);
  else if (S.mode === 'image' && !(S.theme === 'custom' && embedOn())) {
    const u = baseUrl();
    if (/^(file:|https?:\/\/(localhost|127\.|192\.168\.|10\.))/i.test(u)) add(false, 'Image badges point at a local address. Deploy the site (or set "Hosted at") before importing into Nuvio.');
    else add(true, 'Image badges point at ' + u);
  }
  add(true, 'Patterns are tested with JavaScript regex here. Nuvio uses its own engine, so check a real stream after importing.', true);
}

/* Task 538 (owner: "Remove this credit notes and credit sections from all the badger tabs in
   stream badge section"): the pack-credits render path is GONE — the footer it fed no longer
   exists in index.html, so the pack list and the borrow credit line died with it. */

/* ---------- design lab: a small parametric SVG badge engine ---------- */
const FONTS = { sans: 'Inter,Helvetica,Arial,sans-serif', mono: 'DejaVu Sans Mono,Menlo,Consolas,monospace', serif: 'Georgia,Times New Roman,serif' };
const mctx = document.createElement('canvas').getContext('2d');
const measure = (t, size, weight, fam) => { mctx.font = `${weight} ${size}px ${fam}`; return mctx.measureText(t).width; };
const mixc = (c, k) => { const n = parseInt(c.slice(1), 16); return '#' + [n >> 16 & 255, n >> 8 & 255, n & 255].map(x => Math.min(255, Math.round(x * k)).toString(16).padStart(2, '0')).join(''); };
const xesc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;').replace(/"/g, '&quot;');
const dataUri = svg => 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
/* Task 519: the SVG string is cached in artCache, but its data URI (a full btoa of the
   markup) was recomputed for EVERY placement — preview rows, preview cards, preset minis,
   the design lab. Cache the URI beside the SVG; cleared wherever artCache clears. */
const dUriCache = new Map();
const svgUri = svg => { let u = dUriCache.get(svg); if (!u) { u = dataUri(svg); if (dUriCache.size < 500) dUriCache.set(svg, u); } return u; };

const BASE = { shape: 'box', radius: 0, height: 24, padX: 9, borderW: 1, borderStyle: 'solid', borderColor: 'accent',
  fillMode: 'solid', fill: '#18181a', fill2: 'accentMid', bar: 'none', tag: false, shadow: 'none', shadowColor: '#f4f4f5',
  font: 'sans', weight: 700, size: 14, tracking: 0, caps: 'asis', textColor: '#f4f4f5', prefix: '', cursor: false,
  single: false, accent: '#8fb4ff' };
const SEEDS = {
  clean: { label: 'Clean box' },
  pill: { label: 'Pill', radius: 12, fillMode: 'solid', fill: 'accentDark', padX: 14 },
  capsule: { label: 'Capsule', radius: 12, fill: 'accent', borderW: 0, borderColor: 'none', textColor: '#0e0e0f', padX: 14 },
  sticker: { label: 'Sticker', radius: 4, fill: 'accent', borderColor: '#0e0e0f', borderW: 2, textColor: '#0e0e0f', padX: 11 },
  bare: { label: 'Bare text', shape: 'none', fillMode: 'none', borderW: 0, textColor: 'accent', padX: 4 },
  notch: { label: 'Notch', shape: 'chamfer', bar: 'left', borderColor: '#3a3a40', padX: 10 },
  plate: { label: 'Plate', tag: true },
  brackets: { label: 'Brackets', shape: 'brackets', fillMode: 'none', borderW: 1.5, padX: 11 },
  underline: { label: 'Underline', shape: 'none', fillMode: 'none', borderW: 0, bar: 'bottom', padX: 5 },
  terminal: { label: 'Terminal', font: 'mono', prefix: '>', cursor: true, borderColor: '#234d31', fill: '#0a0e0b', textColor: '#7dff9b' },
  brutal: { label: 'Brutal', fill: 'accent', borderColor: '#0e0e0f', borderW: 1.5, shadow: 'hard', textColor: '#0e0e0f', padX: 10 },
  hatch: { label: 'Hatch', fillMode: 'hatch', fill: '#121214', padX: 18 },
  duotone: { label: 'Duotone', fillMode: 'gradient', fill: 'accentDark', fill2: 'accentMid', textColor: '#ffffff', padX: 13 },
  ticket: { label: 'Ticket', shape: 'ticket', padX: 10 },
  stamp: { label: 'Stamp', fillMode: 'none', borderW: 1.5, borderStyle: 'double', textColor: 'accent', size: 12.5, padX: 14 },
};
function seedDesign(k) { const { label, ...o } = SEEDS[k] || SEEDS.clean; return { ...BASE, ...o, palette: { ...C.palette } }; }

function renderDesign(d, label, gid) {
  const acc = d.single ? d.accent : (d.palette[gid] || d.accent);
  const Co = v => v === 'accent' ? acc : v === 'accentDark' ? mixc(acc, .16) : v === 'accentMid' ? mixc(acc, .62) : v;
  const fam = FONTS[d.font] || FONTS.sans, H = d.height, bw = d.borderW, sh = d.shadow === 'hard' ? 2 : 0;
  const t = (d.prefix ? d.prefix + ' ' : '') + (d.caps === 'upper' ? label.toUpperCase() : d.caps === 'lower' ? label.toLowerCase() : label);
  const tw = (measure(t, d.size, d.weight, fam) + d.tracking * t.length) * 1.05;
  const code = C.codes[gid] || '';
  const tagW = d.tag && code ? measure(code, 9.5, 700, FONTS.sans) * 1.05 + 11 : 0;
  const stub = d.shape === 'ticket' ? 16 : 0, bar = d.bar === 'left' ? 5 : 0, curW = d.cursor ? 9 : 0;
  const x0 = bar + stub + tagW;
  const w0 = Math.round(x0 + d.padX * 2 + tw + curW), W = w0 + sh, HT = H + sh;
  const i = bw / 2, hasStroke = bw > 0 && d.borderColor !== 'none';
  const stroke = hasStroke ? Co(d.borderColor) : 'none';
  const dash = d.borderStyle === 'dashed' ? ' stroke-dasharray="3 2"' : '';
  const sattr = `stroke="${stroke}" stroke-width="${hasStroke ? bw : 0}"${dash}`;
  const ch = Math.min(7, H / 3), r = 4, solid = ['box', 'chamfer', 'ticket'].includes(d.shape);
  const geom = extra => d.shape === 'chamfer'
      ? `<polygon points="${i},${i} ${w0 - ch - i},${i} ${w0 - i},${ch + i} ${w0 - i},${H - i} ${ch + i},${H - i} ${i},${H - ch - i}" ${extra}/>`
    : d.shape === 'ticket'
      ? `<path d="M${i},${i} H${w0 - i} V${H / 2 - r} A${r},${r} 0 0 0 ${w0 - i},${H / 2 + r} V${H - i} H${i} V${H / 2 + r} A${r},${r} 0 0 0 ${i},${H / 2 - r} Z" ${extra}/>`
    : d.shape === 'box'
      ? `<rect x="${i}" y="${i}" width="${w0 - bw}" height="${H - bw}" rx="${d.radius}" ${extra}/>`
    : `<rect x="0" y="0" width="${w0}" height="${H}" ${extra}/>`;
  let defs = `<clipPath id="c">${geom('')}</clipPath>`, parts = [];
  let fillRef = 'none';
  if (d.fillMode === 'solid' || d.fillMode === 'hatch') fillRef = Co(d.fill);
  if (d.fillMode === 'gradient') {
    defs += `<linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${Co(d.fill)}"/><stop offset="1" stop-color="${Co(d.fill2)}"/></linearGradient>`;
    fillRef = 'url(#g)';
  }
  if (sh) parts.push(`<rect x="${sh}" y="${sh}" width="${w0}" height="${H}" fill="${Co(d.shadowColor)}"/>`);
  if (solid) {
    if (d.fillMode === 'hatch') {
      let lines = ''; for (let x = -H; x < w0; x += 6) lines += `<line x1="${x}" y1="${H}" x2="${x + H}" y2="0" stroke="${acc}" stroke-opacity="0.5" stroke-width="1.2"/>`;
      parts.push(geom(`fill="${fillRef}" stroke="none"`), `<g clip-path="url(#c)">${lines}</g>`, geom(`fill="none" ${sattr}`),
        `<rect x="${x0 + 9}" y="4" width="${Math.max(2, w0 - x0 - 18)}" height="${H - 8}" fill="${fillRef}"/>`);
    } else parts.push(geom(`fill="${fillRef}" ${sattr}`));
    if (d.borderStyle === 'double' && hasStroke && d.shape !== 'ticket') {
      const k = bw + 2.5; parts.push(`<rect x="${k}" y="${k}" width="${Math.max(1, w0 - 2 * k)}" height="${Math.max(1, H - 2 * k)}" fill="none" stroke="${stroke}" stroke-width="0.75"/>`);
    }
  } else if (d.shape === 'brackets') {
    const L = 6, a = 0.75, bs = Math.max(bw, 1.5);
    parts.push(`<path d="M${a},${L} V${a} H${L} M${w0 - L},${a} H${w0 - a} V${L} M${w0 - a},${H - L} V${H - a} H${w0 - L} M${L},${H - a} H${a} V${H - L}" fill="none" stroke="${hasStroke ? stroke : acc}" stroke-width="${bs}"/>`);
  }
  if (d.bar === 'left') parts.push(`<rect x="0" y="0" width="5" height="${H}" fill="${acc}" clip-path="url(#c)"/>`);
  if (d.bar === 'top') parts.push(`<rect x="0" y="0" width="${w0}" height="3" fill="${acc}" clip-path="url(#c)"/>`);
  if (d.bar === 'bottom') parts.push(d.shape === 'none' ? `<rect x="0" y="${H - 5}" width="${w0}" height="3" fill="${acc}"/>`
    : `<rect x="0" y="${H - 3}" width="${w0}" height="3" fill="${acc}" clip-path="url(#c)"/>`);
  if (stub) parts.push(`<line x1="${bar + 15}" y1="4" x2="${bar + 15}" y2="${H - 4}" stroke="${acc}" stroke-width="1" stroke-dasharray="2 2"/><rect x="${bar + 6}" y="${H / 2 - 2}" width="4" height="4" fill="${acc}"/>`);
  if (tagW) parts.push(`<rect x="${bar + stub}" y="${i}" width="${tagW.toFixed(1)}" height="${H - bw}" fill="${acc}"/>`,
    `<text x="${(bar + stub + tagW / 2).toFixed(1)}" y="${(H / 2 + 3.4).toFixed(1)}" text-anchor="middle" font-family="${FONTS.sans}" font-size="9.5" font-weight="700" fill="#0e0e0f">${xesc(code)}</text>`);
  const ty = (H / 2 + d.size * 0.35 - (d.shape === 'none' && d.bar === 'bottom' ? 2 : 0)).toFixed(1);
  const ls = d.tracking > 0 ? ` letter-spacing="${d.tracking}"` : '';
  const tx = d.cursor ? (x0 + d.padX).toFixed(1) : ((x0 + w0) / 2).toFixed(1);
  parts.push(`<text xml:space="preserve" x="${tx}" y="${ty}" text-anchor="${d.cursor ? 'start' : 'middle'}" font-family="${fam}" font-size="${d.size}" font-weight="${d.weight}"${ls} fill="${Co(d.textColor)}">${xesc(t)}</text>`);
  if (d.cursor) parts.push(`<rect x="${(x0 + d.padX + tw / 1.05 + 3).toFixed(1)}" y="${H / 2 - 5}" width="6" height="10" fill="${Co(d.textColor)}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${HT}" viewBox="0 0 ${W} ${HT}"><defs>${defs}</defs>${parts.join('')}</svg>`;
}
const artCache = new Map(); let artKey = '';
/* SVG -> 4x PNG in the browser (Nuvio's examples and Badger use PNG for image badges) */
const pngCache = new Map(); const pngBusy = new Set(); let pngT;
function rasterize(svg, scale = 4) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = Math.round((img.naturalWidth || 60) * scale); c.height = Math.round((img.naturalHeight || 24) * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL('image/png'));
    };
    img.onerror = () => rej(new Error('could not draw a badge image'));
    img.src = dataUri(svg);
  });
}
const pk = svg => svg + '|' + toneKey();
const pngGet = svg => pngCache.get(pk(svg));
const rasterTone = svg => rasterize(svg).then(u => (S.tone === 'color' || S.tone === 'frpack') ? u : toneImage(u)); // Task 593: frpack keeps the drawn colours
const customPreview = svg => (S.tone === 'color' || S.tone === 'frpack') ? svgUri(svg) : (pngGet(svg) || (kickPng(svg), svgUri(svg))); // Task 593: frpack previews the drawn SVG directly
function kickPng(svg) {
  const k = pk(svg);
  if (pngCache.has(k) || pngBusy.has(k)) return;
  pngBusy.add(k);
  rasterTone(svg).then(u => { pngCache.set(k, u); }).catch(() => {}).finally(() => { pngBusy.delete(k); clearTimeout(pngT); if (!pngBusy.size) pngT = setTimeout(() => { renderPresets(); repaintBadges(); renderPreview(); renderExport(); }, 60); });
}
async function ensurePngs() {
  /* Task 541 bug hunt: the bare `return` made TEXT mode (the default) answer `undefined`, and
     the Task-537 gate `if (!(await ensurePngs())) return;` reads `!undefined` as true — so
     Copy JSON and Download JSON did NOTHING in the very mode every fresh visitor boots in.
     Text mode has no images to draw: the contract is a plain `true`. */
  if (S.mode !== 'image') return true;
  const jobs = [];
  if (S.theme === 'custom' && embedOn()) for (const b of ordered().filter(b => customOn(b))) { const v = artSvg(b), k = pk(v); if (!pngCache.has(k)) jobs.push(rasterTone(v).then(u => pngCache.set(k, u))); }
  if (S.theme !== 'custom' && S.tone !== 'color' && S.tone !== 'frpack') for (const b of ordered().filter(b => b.base && !b.img)) { // Task 593: frpack recolors no built-in artwork
    const u = `badges/${artDir(b)}/${b.id}.png`, k = toneKey() + '|' + u;
    if (!toneCache.has(k)) jobs.push(toneImage(u).then(d => toneCache.set(k, d)));
  }
  if (!jobs.length) return true;
  msg('Drawing the badge images…');
  /* Task 537: one failing image (a blocked request, a dead host) rejected the whole
     Promise.all OUT of the awaiting button handlers — an unhandled rejection + the '…'
     toast (which never auto-hides) stuck on screen forever. The failure is now an honest
     error toast and a `false` return the Copy/Download handlers honour (they stop, so the
     error toast stays — it used to be replaced a beat later by the success toast). */
  try { await Promise.all(jobs); } catch (e) { msg('Some badge images could not be drawn — check your connection and the image URLs, then try again.', true); return false; }
  renderExport(); msg('');
  return true;
}
const b64bytes = u => { const s = atob(u.split(',')[1]), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
function artSvg(b) {
  const tc = tierOn(b) ? C.tiers[b.t] : '';
  const k = artKey + '|' + b.g + '|' + b.n + '|' + tc;
  let v = artCache.get(k);
  if (!v) {
    const d = tc ? { ...S.design, accent: tc, palette: { ...S.design.palette, [b.g]: tc } } : S.design;
    v = renderDesign(d, b.n, b.g); artCache.set(k, v);
  }
  // Task 519: typing a badge name caches every prefix SVG — keep the cache bounded.
  if (artCache.size > 400) { artCache.clear(); dUriCache.clear(); }
  return v;
}
function designChanged() {
  artKey = JSON.stringify(S.design); artCache.clear(); dUriCache.clear();
  renderPresets(); renderLabPreview(); repaintBadges(); renderPreview(); renderExport(); save();
}

const SAMPLE_ART = [['4K', 'gr'], ['REMUX', 'gq'], ['DV', 'gv'], ['HDR10+', 'gv'], ['HEVC', 'gc'], ['ATMOS', 'ga'], ['DTS-HD MA', 'ga'],
  ['5.1', 'gh'], ['NETFLIX', 'gs'], ['JA', 'gl'], ["DIRECTOR'S CUT", 'ge'], ['CACHED', 'gp']];
const lumOf = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0); };
const ratioOf = (a, b) => { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
function lowContrast() {
  const d = S.design, bgs = [];
  for (const g of C.groups) {
    const acc = d.single ? d.accent : (d.palette[g.id] || d.accent);
    const co = v => v === 'accent' ? acc : v === 'accentDark' ? mixc(acc, .16) : v === 'accentMid' ? mixc(acc, .62) : v;
    const fills = d.fillMode === 'none' || d.fill === 'none' ? ['#121214'] : d.fillMode === 'gradient' ? [co(d.fill), co(d.fill2)] : [co(d.fill)];
    for (const f of fills) if (/^#[0-9a-f]{6}$/i.test(f) && /^#[0-9a-f]{6}$/i.test(co(d.textColor)) && ratioOf(co(d.textColor), f) < 3) return g.name;
  }
  return '';
}
function renderLabPreview() {
  const box = $('#labprev'); if (!box) return; box.replaceChildren();
  const w = $('#labwarn'); if (w) { const bad = lowContrast(); w.textContent = bad ? `Heads up: text is hard to read on the ${bad} category (and maybe others). Try a lighter or darker text color.` : ''; }
  for (const [n, g] of SAMPLE_ART) box.append(el('img', { src: svgUri(renderDesign(S.design, n, g)), alt: n, className: 'badge-img', loading: 'lazy', decoding: 'async' }));
}

function renderLab() {
  const lab = $('#lab'); lab.hidden = S.preset !== 'custom';
  if (lab.hidden) return;
  const ctl = $('#labctl'); ctl.replaceChildren();
  const seed = $('#seed');
  if (!seed.options.length) {
    seed.append(el('option', { value: '', textContent: 'Choose…' }));
    for (const [k, v] of Object.entries(SEEDS)) seed.append(el('option', { value: k, textContent: v.label }));
  }
  const D = () => S.design;
  const field = (label, node) => el('label', { className: 'lctl' }, el('span', null, label), node);
  const sel = (label, key, opts, after) => {
    const s2 = el('select', { onchange: e => { const v = e.target.value; D()[key] = typeof BASE[key] === 'number' ? Number(v) : v; designChanged(); if (after) renderLab(); } },
      opts.map(([v, l]) => el('option', { value: String(v), textContent: l })));
    s2.value = String(D()[key]); return field(label, s2);
  };
  const num = (label, key, min, max, step) => {
    const out = el('b', null, String(D()[key]));
    const inp = el('input', { type: 'range', min, max, step, value: D()[key], oninput: e => { D()[key] = Number(e.target.value); out.textContent = e.target.value; designChanged(); } });
    return field(label, el('span', { className: 'rng' }, inp, out));
  };
  const chk = (label, key) => field(label, el('input', { type: 'checkbox', checked: !!D()[key], onchange: e => { D()[key] = e.target.checked; designChanged(); } }));
  const TOK = [['accent', 'Category accent'], ['accentMid', 'Mid accent'], ['accentDark', 'Dark accent']];
  const tok = (label, key, { none = false } = {}) => {
    const toks = TOK.concat(none ? [['none', 'None']] : []).concat([['custom', 'Custom color']]);
    const v = D()[key], isTok = toks.some(([k]) => k === v && k !== 'custom');
    const s2 = el('select'), inp = el('input', { type: 'color', value: isTok ? '#ffffff' : v, hidden: isTok });
    toks.forEach(([k, l]) => s2.append(el('option', { value: k, textContent: l })));
    s2.value = isTok ? v : 'custom';
    s2.addEventListener('change', () => { inp.hidden = s2.value !== 'custom'; D()[key] = s2.value === 'custom' ? inp.value : s2.value; designChanged(); });
    inp.addEventListener('input', () => { D()[key] = inp.value; designChanged(); });
    return field(label, el('span', { className: 'tokc' }, s2, inp));
  };
  const group = (title, ...kids) => el('fieldset', { className: 'lgrp' }, el('legend', null, title), el('div', { className: 'lgrid' }, ...kids));

  ctl.append(
    group('1 · Shape',
      sel('Shape', 'shape', [['box', 'Box'], ['chamfer', 'Cut corners'], ['ticket', 'Ticket'], ['brackets', 'Corner marks'], ['none', 'No shape']]),
      num('Corner radius', 'radius', 0, 12, 1), num('Height', 'height', 20, 34, 1), num('Padding', 'padX', 3, 24, 1)),
    group('2 · Fill',
      sel('Fill', 'fillMode', [['solid', 'Solid'], ['gradient', 'Gradient'], ['hatch', 'Hatch'], ['none', 'None']]),
      tok('Fill color', 'fill', { none: true }), tok('Gradient end', 'fill2')),
    group('3 · Border',
      num('Border width', 'borderW', 0, 3, 0.5), sel('Border style', 'borderStyle', [['solid', 'Solid'], ['dashed', 'Dashed'], ['double', 'Double']]),
      tok('Border color', 'borderColor', { none: true }),
      sel('Shadow', 'shadow', [['none', 'None'], ['hard', 'Hard offset']]), tok('Shadow color', 'shadowColor')),
    el('fieldset', { className: 'lgrp' }, el('legend', null, '4 · Colors'),
      el('div', { className: 'lgrid' }, chk('Same accent for every category', 'single'),
        field('Single accent', el('input', { type: 'color', value: D().accent, oninput: e => { D().accent = e.target.value; designChanged(); } }))),
      el('div', { className: 'pal' }, C.groups.map(g => el('label', { className: 'lctl' }, el('span', null, g.name),
        el('input', { type: 'color', value: D().palette[g.id] || '#ffffff', oninput: e => { D().palette[g.id] = e.target.value; designChanged(); } }))))),
    group('5 · Content',
      chk('Category tag (RES, AUD…)', 'tag'), sel('Accent bar', 'bar', [['none', 'None'], ['left', 'Left'], ['top', 'Top'], ['bottom', 'Bottom']]),
      sel('Prefix', 'prefix', [['', 'None'], ['>', '>'], ['#', '#'], ['/', '/'], ['•', '•'], ['▸', '▸']]),
      chk('Block cursor', 'cursor'), sel('Case', 'caps', [['asis', 'As written'], ['upper', 'UPPER'], ['lower', 'lower']])),
    group('Text',
      sel('Font', 'font', [['sans', 'Sans'], ['mono', 'Mono'], ['serif', 'Serif']]),
      sel('Weight', 'weight', [[500, 'Medium'], [700, 'Bold'], [800, 'Extra bold']]),
      num('Size', 'size', 9, 17, 0.5), num('Letter spacing', 'tracking', 0, 2, 0.25),
      tok('Text color', 'textColor')));
  renderLabPreview();
}

/* minimal ZIP writer (stored, no compression) */
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function makeZip(files) {
  const enc = new TextEncoder(), chunks = [], cd = []; let off = 0;
  for (const f of files) {
    const n = enc.encode(f.name), d = f.bytes || enc.encode(f.text), crc = crc32(d);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(12, 0x21, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, d.length, true); lh.setUint32(22, d.length, true); lh.setUint16(26, n.length, true);
    chunks.push(new Uint8Array(lh.buffer), n, d);
    const ce = new DataView(new ArrayBuffer(46));
    ce.setUint32(0, 0x02014b50, true); ce.setUint16(4, 20, true); ce.setUint16(6, 20, true); ce.setUint16(8, 0x0800, true); ce.setUint16(14, 0x21, true);
    ce.setUint32(16, crc, true); ce.setUint32(20, d.length, true); ce.setUint32(24, d.length, true); ce.setUint16(28, n.length, true); ce.setUint32(42, off, true);
    cd.push(new Uint8Array(ce.buffer), n);
    off += 30 + n.length + d.length;
  }
  const cdSize = cd.reduce((a, c) => a + c.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob([...chunks, ...cd, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
async function downloadArt() {
  let files;
  try { files = await Promise.all(S.badges.map(async b => ({ name: 'custom/' + artName(b), bytes: b64bytes(await rasterize(artSvg(b))) }))); }
  catch (e) { return msg('Could not create the images: ' + e.message + '.', true); }
  const url = URL.createObjectURL(makeZip(files));
  const a = el('a', { href: url, download: 'stream-badge-custom-artwork.zip' }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  msg(`Downloaded ${files.length} PNG files. Unzip into your repo's badges/ folder so they sit at badges/custom/.`);
}

function renderAll() { renderPacks(); renderBorrow(); renderStyle(); renderCatalog(); renderPreview(); renderExport(); }

/* ---------- import ---------- */
/* Task 555 (owner: "when I imported the json file for the badges its importing to different
   category while codec is showing different categories, specially tags in different
   categories, release edition categories, channel edition categories, fix it properly to
   import in proper category. Also fix it showing new categories automatically without
   creating any new categories"): the old import trusted the pack's raw group IDs — but the
   PhoenixX pack vocabulary COLLIDES with the catalog's ids while meaning something else
   (pack `gc`=Channels vs catalog `gc`=Codec → 5.1/7.1 landed in CODEC; pack `ge`=Encoder vs
   catalog `ge`=Release / Edition → HEVC/AVC landed in RELEASE / EDITION), and unknown pack
   ids (gst/glang/gsub) were ensureGroup()-ed into NEW duplicate categories ("Special Tags",
   a SECOND "Language"…). The law is now:
   ① a pack group resolves to an EXISTING category — normalized NAME match first (name is the
     semantic key: pack "Channels" must hit the catalog's Channels even though its id is gc),
   ② then the curated synonyms table for the known PhoenixX pack vocabulary,
   ③ then id match (the chip's own export round-trip, incl renamed categories — AFTER the
     name/synonym laws because the pack ids COLLIDE with catalog ids of different meanings),
   ④ then a relaxed contains-match, ⑤ then the first existing category — and the import
   NEVER CREATES a category (ensureGroup is gone). ⑥ A badge matches its existing row by id,
   else by normalized NAME inside the resolved category (the pack's "PROPER" updates the
   catalog's PROPER instead of adding a duplicate), else it is added. ⑦ Non-catalog junk
   categories that THIS import emptied (every member re-homed) are removed — the e-pack /
   e-proper … leftovers of the old mis-imports clean themselves out; categories the user
   created and stocked by hand (or catalog groups) are never touched. */
const PACK_GROUP_SYNONYMS = { specialtags: 'ge', quality: 'gq', visual: 'gv', encoder: 'gc', subtitle: 'gl' };
// name normalizer: the module's own normName (borrow section) — identical law, reused
function importPack(data) {
  const filters = Array.isArray(data) ? data : (data && Array.isArray(data.filters) ? data.filters : []);
  const groups = data && Array.isArray(data.groups) ? data.groups : [];
  if (!filters.length) throw new Error('No "filters" array found in that JSON.');
  if (!S.groups.length) S.groups = C.groups.map(g => ({ id: g.id, name: g.name, open: false })); // degenerate guard (normalize's law)
  const groupNameOf = new Map(groups.filter(g => g && g.id).map(g => [String(g.id), g.name]));
  const byNameG = new Map(S.groups.map(g => [normName(g.name), g]));
  const byIdG = new Map(S.groups.map(g => [g.id, g]));
  const resolveGroup = (packGid) => {
    const packName = normName(groupNameOf.get(packGid));
    if (packName && byNameG.has(packName)) return byNameG.get(packName);          // ① name is the semantic key
    if (packName && PACK_GROUP_SYNONYMS[packName]) {                              // ② known pack vocabulary
      const g = S.groups.find(x => x.id === PACK_GROUP_SYNONYMS[packName]);
      if (g) return g;
    }
    if (byIdG.has(packGid)) return byIdG.get(packGid);                            // ③ id match (own-export round trip, incl renamed categories)
    if (packName) {                                                               // ④ relaxed contains-match
      const g = S.groups.find(x => x !== S.groups[0] && (normName(x.name).includes(packName) || packName.includes(normName(x.name))));
      if (g) return g;
    }
    const firstCatId = C.groups.map(g => g.id).find(id => byIdG.has(id));
    return (firstCatId && byIdG.get(firstCatId)) || S.groups[0];                  // ⑤ honest fallback — a KNOWN catalog category, never a new one, never junk
  };
  const byId = new Map(S.badges.map(b => [b.id, b]));
  const beforeMembers = new Map(S.groups.map(g => [g.id, S.badges.filter(b => b.g === g.id).length]));
  const used = new Set(), order = [];
  let added = 0, matched = 0, dup = 0;
  for (const f of filters) {
    if (!f || typeof f !== 'object') continue;
    let id = String(f.id || uid());
    if (used.has(id)) id = id + '-' + (++dup); // duplicate id inside one pack — disambiguate like the old forEach index did
    used.add(id);
    let b = byId.get(id);
    if (!b && f.groupId) { // ⑥ name de-dupe inside the RESOLVED category (no id → no false cross-group hits)
      const g = resolveGroup(String(f.groupId));
      const nn = normName(f.name);
      if (nn) b = S.badges.find(x => x.g === g.id && normName(x.n) === nn);
    }
    const gid = f.groupId ? resolveGroup(String(f.groupId)).id : (b ? b.g : S.groups[0].id);
    if (b) matched++;
    else { b = { id, g: gid, n: 'BADGE', p: '', base: false }; byId.set(id, b); added++; }
    b.g = gid; b.on = f.isEnabled !== false;
    if (typeof f.name === 'string') b.n = f.name;
    if (typeof f.pattern === 'string') b.p = f.pattern;
    b.fill = parseColor(f.tagColor); b.border = parseColor(f.borderColor); b.text = parseColor(f.textColor);
    b.style = STYLES.includes(f.tagStyle) ? f.tagStyle : undefined;
    b.img = typeof f.imageURL === 'string' && f.imageURL ? f.imageURL : undefined;
    /* Task 541 bug hunt: imgOff died with the import whether or not the pack carries a URL —
       the imported pack IS the badge state (the Task-535 law). A stale imgOff on a
       no-URL badge re-surfaced the moment the user typed a fresh Image URL: the
       'Show logo image' switch rendered OFF (checked: !b.imgOff) and the logo stayed
       hidden — the exact Task-536 'logo not showing' complaint class. */
    delete b.imgOff;
    delete b.borrowed; // Task 537: the imported pack IS the badge state — a badge it redefines can no longer be riding a borrowed image (the flag blocked recolours and kept the borrow counter lying)
    for (const k of ['fill', 'border', 'text', 'style', 'img']) if (b[k] === undefined) delete b[k];
    order.push(b);
  }
  const orderSet = new Set(order);
  S.badges.forEach(b => { if (!orderSet.has(b)) b.on = false; });
  S.badges = [...order, ...S.badges.filter(b => !orderSet.has(b))]; // every ordered badge is already here first — the old re-push loop was dead (Task 519)
  S.pack = null; // Task 558: an import IS the badge state — the starter-pack marking no longer describes it
  /* ⑦ the cleanup: a NON-catalog category that HELD badges before the import and holds none
     after (every member re-homed by the mapping above) is the debris of the old mis-imports —
     it goes. Hand-made empty categories, hand-stocked categories and catalog groups never do. */
  const catIds = new Set(C.groups.map(g => g.id));
  S.groups = S.groups.filter(g => {
    if (catIds.has(g.id)) return true;
    return (beforeMembers.get(g.id) || 0) === 0 || S.badges.some(b => b.g === g.id);
  });
  S.sel = null;
  renderAll(); save();
  msg(`Imported ${filters.length} badges into your existing categories (${matched} matched, ${added} added). No new categories were created.`);
}
function tryImport(text) {
  try { importPack(JSON.parse(text)); }
  catch (e) { msg(e instanceof SyntaxError ? 'That is not valid JSON: ' + e.message : e.message, true); }
}


/* ---------- import URL ---------- */
let urlFor = '';
const NET_MS = window.CHIP_NET_MS || 10000;
async function tfetch(url, opts = {}, ms = NET_MS) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ac.signal }); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'timed out' : 'blocked or offline'); }
  finally { clearTimeout(t); }
}
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
/* Task 558 (owner: "save that gist only in server database … without catching or saving
   local browser or device"): the gist bookkeeping lives in SESSION MEMORY only now — the
   old 'chip:gist' localStorage key is GONE. The id + login ride the server remember
   (gist_gist_id / gist_login columns, restored by the credential-gated status call on
   login) or the publishes of this visit; a logged-out visit that published earlier
   sessions starts a fresh Gist — the honest cost of holding nothing in the browser. */
let gistSession = null; // { id, login } — memory only, never persisted
const gistInfo = () => gistSession;

/* ---------- Task 560 (owner: "Check if first if the user has already published and if
   there is already published gist url or not which shows the gist url in export section
   after published the gist … Do check first before showing publish to gist and update the
   gist, if user still has the published gist … verify first if still exists the published
   gist url in website and in github gist after verifying then show update gist and always
   update on the published gist by stream badge not other gists … doesn't match the gist
   url we have in the export section then only show publish to gist and create a new gist,
   after that do update on the newly created gist every time user updates. Do verify …
   after user logins the uuid and credentials for all main addon and all config versions
   automatically without needing to verify manually … Also show real time valid or invalid
   for GitHub token same like api key real time valid or invalid checking, do automatically
   on every login.") ----------
   The button label no longer TRUSTS the remembered bookkeeping — it reflects a LIVE
   GitHub verdict, the dashboard's API-key Valid/Invalid chip law mirrored here:
   ① TOKEN verdict — GET /user with the pasted/restored token: 200 → "Valid" chip (+ the
      account name + latency), 401 → "Invalid" chip, network fail → an honest "couldn't
      check". Runs AUTOMATICALLY on every login (the credential-gated status restore)
      and debounced on every paste — zero manual presses anywhere.
   ② GIST verdict — GET /gists/<id> on the remembered gist: 200 with OUR owner login AND
      our pack file ('PhoeniX-badges.json', or the legacy 'chip-badges.json' a pre-557
      gist still carries — the first update renames it) → "exists"; 404 → "missing";
      any other owner / neither file → "mismatch" (that gist is not our Stream Badge
      gist anymore — "always update on the published gist by stream badge not other
      gists").
   ③ LABEL LAW — verified "exists" → "Update Gist" (every press PATCHes THAT id, never
      another gist); verified "missing"/"mismatch" → the dead bookkeeping is cleared and
      the button reads "Publish to Gist" BEFORE any press (the owner's create-new law);
      "unknown" (offline / no token) keeps the bookkeeping label — a publish there still
      self-corrects on the PATCH 404 (Task 559), so a network hiccup can never fork a
      duplicate gist.
   ④ On "exists" the export section shows the gist's CURRENT pinned import URL straight
      from the GET reply's own history version — the already-published URL, verified
      live, without republishing (never clobbers a URL this session produced).
   Every in-flight check is seq-guarded: a publish or a newer check invalidates the old
   one's writes, so verdicts can never land stale over fresh state. */
let gistVerify = null; // { token, tokenLogin, tokenMsg, tokenMs, gist, gistMsg, gistMs, legacyFile, at }
/* Task 562: the pre-557 pack filename. A gist that still carries it gets it deleted in the
   SAME update (the Task-558 atomic rename) — but ONLY when a verdict actually SAW it there:
   GitHub's own Update-a-gist contract reads "Each key must match the current filename
   (including extension) of the targeted gist file", so a null delete entry keyed on a file
   the gist does NOT have is a Validation Failed 422 (the owner's fresh pack gist, measured
   live 2026-11-14: files=[PhoeniX-badges.json only], update pressed → 422). */
const LEGACY_GIST_FILE = 'chip-badges.json';
let verifySeq = 0;
let lastStatusRes = null;
let verifyTimer = 0;
const nowMs = () => (window.performance && performance.now) ? performance.now() : Date.now();
function hintChip(el, chipText, chipCls, detail) {
  el.hidden = false; el.textContent = '';
  if (chipText) {
    const s = document.createElement('span');
    s.className = 'vchip ' + chipCls; s.textContent = chipText;
    el.appendChild(s); el.appendChild(document.createTextNode(' '));
  }
  if (detail) el.appendChild(document.createTextNode(detail));
}
/* Task 567 (owner: "Move the valid status for GitHub token beside of the text, same way
   like in our subtitles providers valid an invalid"): the verdict renders the PROVIDER-CARD
   law — the chip ALONE beside the label, the long reason rides the chip's hover title
   (configure.js Task 268/474: "Don't show below of api key"; Task 474: "the long reason
   survives as the chip's hover title"). The could-not-complete case reads the dashboard's
   own honest Retry law (Task 450/474: muted non-verdict, never a red lie). The realtime
   verdict law itself (auto-check on login restore + every paste, Task 560) is untouched. */
function renderTokenStatus() {
  const el = $('#gist-token-status'); if (!el) return;
  const v = gistVerify;
  const hasToken = !!($('#gist-token') && $('#gist-token').value.trim());
  if (!v || (!hasToken && v.token !== 'invalid')) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false; el.textContent = '';
  const chip = (text, cls, detail) => {
    const s = document.createElement('span');
    s.className = 'vchip ' + cls; s.textContent = text; s.title = detail;
    el.appendChild(s);
  };
  if (v.token === 'valid') chip('Valid', 'is-ok', 'GitHub token' + (v.tokenLogin ? ' — signed in as ' + v.tokenLogin : '') + (v.tokenMs ? ' (' + v.tokenMs + 'ms)' : '') + '.');
  else if (v.token === 'invalid') chip('Invalid', 'is-bad', v.tokenMsg || 'GitHub rejected this token — create a new one and paste it again.');
  else if (v.token === 'checking') chip('Checking…', 'is-wait', 'Checking the token with GitHub…');
  else chip('Retry', 'is-wait', v.tokenMsg || "Couldn't check the token (offline or GitHub busy).");
}
function renderGistVerify() {
  const el = $('#gist-verify'); if (!el) return;
  const v = gistVerify, gi = gistInfo();
  if (!v || v.gist == null) { el.hidden = true; el.textContent = ''; return; }
  if (v.gist === 'checking') return hintChip(el, 'Checking…', 'is-wait', 'Verifying your published gist on GitHub…');
  if (v.gist === 'exists') return hintChip(el, 'Live', 'is-ok', 'Gist ' + (gi && gi.id ? gi.id : '') + ' verified on GitHub' + (v.gistMs ? ' (' + v.gistMs + 'ms)' : '') + ' — updates go to THIS gist, never another.');
  if (v.gist === 'missing') return hintChip(el, 'Gone', 'is-bad', v.gistMsg || 'The published gist is gone — the next publish creates a new one.');
  if (v.gist === 'mismatch') return hintChip(el, 'Not ours', 'is-bad', v.gistMsg || "That gist is not your Stream Badge gist anymore — the next publish creates a new one.");
  return hintChip(el, '', '', v.gistMsg || "Couldn't verify the gist right now — the next publish still self-corrects on GitHub's answer.");
}
function showVerifiedUrl(j) {
  const box = $('#url-box');
  if (!box || !box.hidden) return; // never clobber a URL this session already produced
  const gi = gistInfo(); if (!gi) return;
  /* Task 561: the exists verdict REQUIRES the PhoeniX-badges.json file now — the name is
     not a choice anymore. A raw-probe verdict (no API body) builds the version-less link,
     which serves the latest revision and never changes — the owner's own wording. */
  const ver = j && j.history && j.history[0] && j.history[0].version;
  showUrl(`https://gist.githubusercontent.com/${gi.login || (j && j.owner && j.owner.login) || 'github'}/${gi.id}/raw/${ver ? ver + '/' : ''}PhoeniX-badges.json`,
    'Your published gist, verified live on GitHub just now. This link serves the pack as of your last update — after every Update Gist the pinned link changes: copy the new one into Nuvio.');
}
async function verifyGistState() {
  const seq = ++verifySeq;
  const token = ($('#gist-token') && $('#gist-token').value.trim()) || '';
  const gi = gistInfo();
  if (!token && !gi) {
    gistVerify = { token: null, tokenLogin: '', tokenMsg: '', tokenMs: 0, gist: null, gistMsg: '', gistMs: 0, at: Date.now() };
    renderTokenStatus(); renderGistVerify(); updateUrlUI();
    return;
  }
  gistVerify = { ...(gistVerify || { tokenMs: 0, gistMs: 0 }), token: token ? 'checking' : hasTokStateNone(gi), gist: gi ? 'checking' : ((gistVerify && gistVerify.gist) || null) };
  renderTokenStatus(); renderGistVerify();
  /* ① TOKEN verdict — the Task-560 law stands: 200 → Valid (+account), 401 → Invalid,
     network → an honest couldn't-check. Runs only when a token is pasted. */
  const hdr = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' };
  const t0 = nowMs();
  let tokState = 'unknown', tokLogin = '', tokMsg = '';
  if (token) {
    try {
      const r = await tfetch('https://api.github.com/user', { headers: hdr });
      const ms = Math.round(nowMs() - t0);
      if (r.status === 200) { tokState = 'valid'; try { const j = await r.json(); tokLogin = (j && j.login) || ''; } catch (e) { /* body unreadable — the 200 still stands */ } }
      else if (r.status === 401) { tokState = 'invalid'; tokMsg = 'GitHub rejected this token (401) — create a new one and paste it again.'; }
      else tokMsg = 'GitHub replied ' + r.status + ' while checking the token.';
    } catch (e) { tokMsg = "Couldn't check the token (" + ((e && e.message) || e) + ').'; }
    if (seq !== verifySeq) return; // superseded by a newer check or a publish
    gistVerify = { ...(gistVerify || { gist: null, gistMsg: '', gistMs: 0 }), token: tokState, tokenLogin: tokLogin, tokenMsg: tokMsg, tokenMs: tokState === 'valid' ? Math.round(nowMs() - t0) : 0, at: Date.now() };
    renderTokenStatus();
  }
  /* ② GIST verdict — Task 561 GIST-FIRST (owner: "If users tokens expires or changes to new
     token but already has valid and not removed published gists and its still working then
     direct update to the existing valid published gist, don't create new until the published
     gist url is invalid or removed or url doesn't match"): the remembered gist is verified
     EVEN WITHOUT a usable token. An absent/rejected token used to freeze the gist verdict at
     "unknown", which let a stale bookkeeping keep saying "Update Gist" over a DEAD gist (the
     owner's own screenshot: empty token input + deleted gist + "Update Gist" shown). Now:
       - a VALID token rides the GET (it also sees its owner's secret gists);
       - otherwise the GET runs HEADERLESS (a public gist answers to everyone);
       - a headerless 404 falls back to the pinned raw import URL probe (serves public AND
         secret gists — measured: it needs the exact login segment + PhoeniX-badges.json).
     Only a VERIFIED-dead/mismatched gist flips the label to "Publish to Gist"; a network or
     rate-limit answer stays "unknown" and can never fork a duplicate gist. */
  const g2 = gistInfo();
  if (!g2) { renderGistVerify(); updateUrlUI(); return; }
  const gt0 = nowMs();
  let gistState = 'unknown', gistMsg = '', gistMs = 0, gistJson = null;
  try {
    const ghHdr = tokState === 'valid' ? hdr : { Accept: 'application/vnd.github+json' }; // an invalid Authorization would 401 the GET
    const r = await tfetch('https://api.github.com/gists/' + encodeURIComponent(g2.id), { headers: ghHdr });
    const ms = Math.round(nowMs() - gt0);
    if (seq !== verifySeq) return;
    gistMs = ms;
    if (r.status === 200) {
      gistJson = await r.json().catch(() => null);
      if (gistJson) gistState = 'exists';
      else gistMsg = 'GitHub replied with an unreadable gist body.';
    } else if (r.status === 404) {
      if (tokState === 'valid') {
        gistState = 'missing'; gistMsg = 'The published gist is gone from GitHub (deleted) — the next publish creates a new one.';
      } else {
        const rp = await probeRawGist(g2);
        if (rp === true) gistState = 'exists';
        else if (rp === false) { gistState = 'missing'; gistMsg = 'The published gist is gone from GitHub (deleted) — the next publish creates a new one.'; }
        else gistMsg = "Couldn't verify the gist right now — the next publish still self-corrects on GitHub's answer.";
      }
    } else gistMsg = 'GitHub replied ' + r.status + ' while checking the gist.';
  } catch (e) {
    if (seq !== verifySeq) return;
    gistMsg = "Couldn't reach GitHub (" + ((e && e.message) || e) + ") — the next publish still self-corrects on GitHub's answer.";
  }
  /* ③ VERDICT laws on a live gist (Task 561): the owner must match — with a valid token the
     TOKEN's own account must own the gist (owner: "or check if the tokens anything matches
     with the published gist" — a different-account token could never PATCH this gist);
     without a token verdict, the REMEMBERED login must own it. And the pack file must be
     EXACTLY PhoeniX-badges.json (owner: "only this PhoeniX-badges.json doesn't change …
     match this before showing publish to gist or update gist") — a legacy chip-badges.json
     gist no longer counts as ours. */
  if (gistState === 'exists' && gistJson) {
    const owner = gistJson.owner && gistJson.owner.login;
    const files = gistJson.files || {};
    const ourFile = Object.prototype.hasOwnProperty.call(files, 'PhoeniX-badges.json');
    const norm = (s) => String(s || '').toLowerCase();
    const ownerOk = !owner || (tokLogin ? norm(owner) === norm(tokLogin) : !!(g2.login && norm(owner) === norm(g2.login)));
    if (!ownerOk) {
      gistState = 'mismatch';
      gistMsg = 'Gist ' + g2.id + ' belongs to ' + owner + (tokLogin ? ' but your token signs in as ' + tokLogin : '') + ' — the next publish creates a new one for your Stream Badge pack.';
    } else if (!ourFile) {
      gistState = 'mismatch';
      gistMsg = 'Gist ' + g2.id + ' carries no PhoeniX-badges.json pack file — the next publish creates a new one.';
    }
  }
  /* Task 562: does the live gist still carry the legacy chip-badges.json? publishGist keys
     its null DELETE entry on THIS flag — a null entry for an ABSENT file breaks GitHub's
     "each key must match the current filename" contract and 422s the whole update (the
     owner's fresh pack gist carries only PhoeniX-badges.json). A raw-probe verdict has no
     file list: null = unknown → publish rides the always-valid content-only PATCH with the
     422 belt as the net. */
  const legacyFile = gistJson ? Object.prototype.hasOwnProperty.call(gistJson.files || {}, LEGACY_GIST_FILE) : null;
  if (seq !== verifySeq) return;
  gistVerify = { ...(gistVerify || { tokenMs: 0 }), token: (gistVerify && gistVerify.token) || hasTokStateNone(g2), tokenLogin: (gistVerify && gistVerify.tokenLogin) || tokLogin, tokenMsg: (gistVerify && gistVerify.tokenMsg) || tokMsg, gist: gistState, gistMsg, gistMs, legacyFile, at: Date.now() };
  if (gistVerify.gist === 'exists') showVerifiedUrl(gistJson); // the verified URL (version-less when the body was the raw probe)
  /* the owner's dead-gist law: a VERIFIED-dead bookkeeping stops being the update
     target — the label flips to "Publish to Gist" and the next press creates anew. */
  if (gistVerify.gist === 'missing' || gistVerify.gist === 'mismatch') {
    gistSession = null;
    renderRemembered(lastStatusRes);
  }
  renderGistVerify(); updateUrlUI();
}
/* Task 561: the no-token existence probe — the pinned raw import URL itself, the same URL
   Nuvio imports. Measured live (2026-11-14): the URL needs the EXACT login segment and the
   EXACT PhoeniX-badges.json name (wrong login / no login / wrong file all 404), and it
   serves public AND secret gists alike. true = live, false = gone, null = cannot tell (no
   remembered login, odd status, network) — "cannot tell" NEVER flips the label. */
async function probeRawGist(gi) {
  if (!gi || !gi.id || !gi.login) return null;
  try {
    const r = await tfetch('https://gist.githubusercontent.com/' + encodeURIComponent(gi.login) + '/' + encodeURIComponent(gi.id) + '/raw/PhoeniX-badges.json', { redirect: 'follow' });
    if (r.status === 200) return true;
    if (r.status === 404) return false;
    return null;
  } catch (e) { return null; }
}
function hasTokStateNone(gi) { return gi ? 'unknown' : null; }

/* ---------- Task 516: the GitHub token NEVER lives in this browser ----------
   Old builds kept a remembered token in localStorage ('chip:token') — a plaintext
   secret at rest. The owner's law now mirrors the account password exactly: the
   token may be remembered ONLY as a salted hash stored on the addon's server,
   bound to the logged-in configuration account, and this browser keeps NOTHING.
   The PARENT (configure.js) performs the authenticated server calls through the
   phoenix-badge-token channel — the chip never learns the account UUID or
   password. A hash cannot be turned back into the token, so a new visit pastes
   the token again to publish — the same way a password is re-entered to log in.
   Standalone /chip/ visits have no account to bind to, so the remember option
   hides there and nothing is ever persisted. */
let tokenReqSeq = 0;
const tokenRpcWaiters = new Map();
function tokenRpc(payload) {
  return new Promise(resolve => {
    if (!EMBED) return resolve({ error: 'standalone' });
    const id = 'tk' + (++tokenReqSeq);
    tokenRpcWaiters.set(id, resolve);
    const bail = setTimeout(() => { if (tokenRpcWaiters.has(id)) { tokenRpcWaiters.delete(id); resolve({ error: 'timed out' }); } }, 15000);
    try {
      window.parent.postMessage({ type: 'phoenix-badge-token', id, ...payload }, '*');
    } catch (e) { clearTimeout(bail); tokenRpcWaiters.delete(id); resolve({ error: 'parent gone' }); }
  });
}
addEventListener('message', e => {
  /* Task 541 bug hunt: the token RPC replies and status nudges only ever come from OUR
     parent — without a source check any same-page frame could resolve an in-flight
     waiter with a forged payload (waiter ids are sequential and guessable) and write a
     fake gist id into chip:gist. Standalone pages have no parent to hear from. */
  if (window.parent !== window && e.source !== window.parent) return;
  if (e.data && e.data.type === 'phoenix-badge-token' && tokenRpcWaiters.has(e.data.id)) {
    const resolve = tokenRpcWaiters.get(e.data.id);
    tokenRpcWaiters.delete(e.data.id);
    resolve(e.data.res || {});
  }
  // Task 516: the parent pushes a status nudge whenever the account session changes
  // (login / sign-out) so the remembered line never goes stale on a live embed.
  if (e.data && e.data.type === 'phoenix-badge-token-status') {
    tokenStatus().then(renderRemembered).catch(() => {});
  }
  // Task 561 (owner: "after user set their github token in export tabs, and after user saved
  // the configuration ui then keep that github token safe and when user relogin their uuid
  // and password then make it show same like the api keys"): the parent fires this on EVERY
  // Save Configuration (the one moment edits become saved). If a token is typed in the
  // export tab, it is remembered on the account RIGHT THEN — publish is no longer the only
  // path that persists it. An empty input saves nothing (Forget token remains the only
  // clearer), and a logged-out visit answers {error:'no-account'} which is ignored.
  if (e.data && e.data.type === 'phoenix-badge-token-commit' && EMBED) {
    const tok = ($('#gist-token') && $('#gist-token').value.trim()) || '';
    if (tok) {
      tokenRpc({ action: 'save', token: tok, gistId: gistSession ? gistSession.id : undefined, login: gistSession ? gistSession.login : undefined })
        .then((res) => {
          if (!res || res.error) return; // no-account / standalone / network — nothing to show
          lastStatusRes = { ...(lastStatusRes || {}), ...res, remembered: true };
          renderRemembered(lastStatusRes);
        })
        .catch(() => {});
    }
  }
  // Task 557: the parent re-seeded the committed pack (login / restore / activation) AFTER
  // this embed booted. The prewarm law mounts the chip at the dashboard's FIRST tick —
  // before a manual login ever lands — so the chip read the OLD committed (factory
  // defaults on a fresh device) and never re-read it: the owner's "after login show the
  // configured settings and options in stream badge as well" law silently missed the
  // manual-login path (measured live). The nudge re-reads + re-renders. The restore law
  // applies unchanged: restored bytes win over this session's staged edits, so NO save()
  // here — the pack lands as committed, exactly like every other section on login.
  if (e.data && e.data.type === 'phoenix-badge-pack-reset' && EMBED) {
    S = load();
    artKey = JSON.stringify(S.design); artCache.clear(); dUriCache.clear();
    $('#titles').value = S.titles; S.q = ''; $('#search').value = ''; // Task 557: the restore lands like a fresh boot (the useSetup law)
    $('#nround').checked = !!S.nround; $('#cards').classList.toggle('nround', !!S.nround);
    updateUrlUI(); renderAll();
  }
});
async function tokenStatus() {
  const res = await tokenRpc({ action: 'status' });
  lastStatusRes = res; // Task 560: kept for the dead-gist re-render of the remembered line
  /* Task 558: a credential-verified status now restores the remembered token itself —
     the chip pre-fills the input (memory only, never stored) and re-aims the gist
     target, so a logged-in visit publishes WITHOUT re-pasting and keeps updating the
     SAME gist. Zero browser bytes: nothing here touches localStorage. */
  if (res && !res.error) {
    let touched = false;
    if (typeof res.token === 'string' && res.token) {
      const inp = $('#gist-token'); if (inp) inp.value = res.token;
    }
    if (res.gistId) { gistSession = { id: res.gistId, login: res.login || '' }; touched = true; }
    if (touched) updateUrlUI(); // the boot-time label ran BEFORE this async answer — re-aim it ("Update Gist")
    /* Task 560 (owner: "do automatically on every login"): the credential-verified restore
       immediately verifies BOTH secrets live — the token (GET /user) and the remembered
       gist (GET /gists/<id>) — so the button's label is a GitHub verdict, not a memory.
       Fire-and-forget: the restore itself must never wait on GitHub. */
    if (typeof res.token === 'string' && res.token) verifyGistState().catch(() => {});
    else if (res.gistId) verifyGistState().catch(() => {}); // hash-only legacy row: the no-token branch explains it
  }
  return res;
}
function renderRemembered(res) {
  const line = $('#gist-remembered'); if (!line) return;
  if (!res || res.error === 'standalone' || res.error === 'no-account') { line.hidden = true; return; }
  if (res.error) { line.hidden = false; line.textContent = 'Could not reach the token store (' + res.error + '). Nothing was remembered.'; return; }
  if (res.remembered) {
    const gi = gistInfo();
    line.hidden = false;
    // Task 517 (owner: "want the remembered-token fingerprint wording tweaked"): leads with
    // the token state, the fingerprint reads GitHub-style (····abcd) without the doubled
    // word "token". Task 558: a restored visit says plainly that publishing needs no
    // re-paste; a hash-only (pre-558) remember still asks for one re-paste to upgrade.
    line.textContent = res.token
      ? 'Token remembered on your account' + (res.fp ? ' (····' + res.fp + ')' : '') +
        ' and restored for this visit — publish without pasting it again.' +
        (gi && gi.id ? ' Your pack lives in Gist ' + gi.id + '.' : '')
      : 'Token remembered on your account' + (res.fp ? ' (····' + res.fp + ')' : '') +
        '. Only an encrypted copy is stored on the server — paste the token once to re-remember it here.' +
        (gi && gi.id ? ' Your pack lives in Gist ' + gi.id + '.' : '');
  } else line.hidden = true;
}

/* Task 557: the share-link snapshot rides exportFull — the FULL pack, never the preview */
function showUrl(url, note) {
  urlFor = exportFull; $('#url-out').value = url; $('#url-box').hidden = false;
  $('#url-note').textContent = note; renderExport(); $('#url-out').select();
}
function updateUrlUI() {
  const gist = S.urlMode === 'gist';
  document.querySelectorAll('#urlmode button').forEach(b => b.classList.toggle('on', b.dataset.m === S.urlMode));
  $('#gist-box').hidden = !gist; $('#manual-box').hidden = gist;
  /* Task 560 label law: "Update Gist" only while a gist is remembered AND not verified
     dead (a verified missing/mismatch clears the bookkeeping in verifyGistState — this
     dead check is belt); otherwise "Publish to Gist", exactly what the press will do. */
  const gi = gistInfo();
  const dead = gi && gistVerify && (gistVerify.gist === 'missing' || gistVerify.gist === 'mismatch');
  $('#btn-url').textContent = gist ? (gi && !dead ? 'Update Gist' : 'Publish to Gist') : 'Copy JSON & open Gist';
}
function readyToUpload() {
  if (!ordered().length) { msg('Turn on at least one badge first.', true); return false; }
  if (S.mode === 'image' && S.theme === 'custom' && !embedOn() && !confirm('Your design artwork still has to be uploaded to your site (Download artwork ZIP). Create the link anyway?')) return false;
  return true;
}

async function publishGist() {
  const token = $('#gist-token').value.trim();
  if (!token) return msg('Paste a GitHub token first. "Create a token" opens the right page.', true);
  // Task 516: the token is NEVER written to this browser (the old plaintext
  // chip:token remember is gone). Remembering = the parent stores a salted hash
  // of the token on the logged-in account, exactly like the account password.
  const hdr = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
  /* Task 557 (owner: "when user push to github the gist use PhoeniX label not chip"): the
     gist file + description carry the PhoeniX name now. The raw URL below is built from
     the same file name, so the link the owner pastes into Nuvio keeps matching. Nothing
     server-side keys on the file name (measured: zero repo references outside this push).
     Task 557: the content rides exportFull — the FULL pack, never the bounded preview. */
  const files = { 'PhoeniX-badges.json': { content: exportFull } };
  /* Task 559 (owner: "fix publish is not working, its showing this error 422"): the
     Task-558 rename put the legacy delete entry ('chip-badges.json': null) into ONE files
     object shared by BOTH paths — but GitHub only accepts a null file entry on PATCH
     (update semantics); on POST /gists (CREATE) a null-content entry fails validation and
     GitHub answers 422 Validation Failed. That is exactly the owner's first-publish path:
     the remembered gist is gone → PATCH 404 → POST with the null entry → 422 forever. The
     delete entry now rides the PATCH body ONLY; a create body carries the pack file alone.
     Task 558's atomic-rename law is untouched: every UPDATE still deletes the legacy file.
     Task 559 belt: a fine-grained token cannot create a PUBLIC gist (GitHub's own 422) —
     a 422 on the public create retries once as a secret gist (the raw link still works for
     Nuvio; only listing/search hides it), and GitHub's validation text is surfaced instead
     of the opaque status code so any future 422 is diagnosable from the toast. */
  /* Task 562 (owner: "after i published the gist and i tried to update the gist now it shows
     this 422 error again while updating, while it already says live and i havent remove the
     published gist, fix it to update if the gist is not removed"): the Task-559 shape keyed
     'chip-badges.json': null on EVERY PATCH, but GitHub's Update-a-gist contract requires
     "each key must match the current filename of the targeted gist file" — the owner's fresh
     pack gist carries ONLY PhoeniX-badges.json (measured live: files=[PhoeniX-badges.json
     832129B], history=1), so every update 422'd Validation Failed before it could rename
     anything. The delete entry now rides the PATCH ONLY when the verify verdict actually saw
     the legacy file on the gist (gistVerify.legacyFile === true); any other state (never
     verified, raw-probe verdict, fresh pack gist) patches CONTENT-ONLY, which is always
     valid. Belt: a 422 on the delete-bearing PATCH retries ONCE content-only, so a stale or
     unknown verdict can never wedge the update. The atomic-rename law stands for every gist
     that still carries the legacy file. */
  const legacySeen = !!(gistVerify && gistVerify.legacyFile === true);
  const patchFiles = legacySeen ? { ...files, [LEGACY_GIST_FILE]: null } : { ...files };
  /* Task 560: a publish is the freshest writer of the verdict state — invalidate any
     in-flight verify so its stale answer can never overwrite what this publish proves. */
  verifySeq++;
  /* Task 560 belt (owner: "always update on the published gist by stream badge not other
     gists"): a gist verified missing/mismatched is not the update target even if the
     bookkeeping somehow still holds it — this press is a CREATE. */
  let g = gistInfo(), r;
  if (g && gistVerify && (gistVerify.gist === 'missing' || gistVerify.gist === 'mismatch')) { g = null; gistSession = null; updateUrlUI(); }
  /* Task 563 (owner: "after the gist is updated show updated message like this publishing, so
     user can know same way"): the in-progress feedback must NAME what this press actually is,
     the same way publishing does — the button carries the matching progress word and the toast
     says Updating on the PATCH path, Publishing on the create path (the Task-559 404 flip below
     re-labels mid-flight when a remembered-gone gist turns the update into a create). */
  $('#btn-url').textContent = g ? 'Updating…' : 'Publishing…';
  msg(g ? 'Updating to GitHub…' : 'Publishing to GitHub…');
  /* Task 559: GitHub's error bodies carry the real reason — read them for the toast. */
  /* Task 562: GitHub's validation errors[] ride per-field OBJECTS that usually carry no
     .message (e.g. {resource:'Gist', code:'unprocessable', field:'data.<file>'}) — the old
     x.message || x mapping rendered them to the owner as "Validation Failed: [object
     Object]". Flatten the useful parts, JSON the rest; no opaque blobs in the toast. */
  const ghErr = async (status) => {
    let d = '';
    try {
      const j = await r.json();
      const fmt = (x) => {
        if (x == null) return '';
        if (typeof x === 'string') return x;
        if (typeof x.message === 'string' && x.message) return x.message;
        const parts = [x.resource, x.code, x.field].filter(Boolean).join(' ');
        return parts || JSON.stringify(x);
      };
      d = [j.message, ...(Array.isArray(j.errors) ? j.errors.map(fmt).filter(Boolean) : [])].filter(Boolean).join(': ');
    } catch (e) { /* body unreadable */ }
    if (status === 401) return 'GitHub rejected the token' + (d ? ' — ' + d : '');
    if (status === 403 || status === 404) return 'the token needs the "gist" permission (or GitHub is rate limiting you)' + (d ? ' — ' + d : '');
    return 'GitHub replied ' + status + (d ? ' — ' + d : '');
  };
  try {
    if (g) {
      r = await tfetch('https://api.github.com/gists/' + g.id, { method: 'PATCH', headers: hdr, body: JSON.stringify({ files: patchFiles, description: 'PhoeniX Stream Badge pack for Nuvio' }) });
      /* Task 562 belt: if the delete-bearing PATCH somehow 422s (a stale legacyFile verdict),
         retry ONCE with the always-valid content-only body — the owner's update still lands
         on the SAME gist. A content-only retry 422 would mean the pack body itself is
         invalid, and that must surface, not loop. */
      if (r.status === 422 && legacySeen) {
        r = await tfetch('https://api.github.com/gists/' + g.id, { method: 'PATCH', headers: hdr, body: JSON.stringify({ files, description: 'PhoeniX Stream Badge pack for Nuvio' }) });
      }
      /* Task 559 (owner: "don't show update when the user creates a new gist"): a 404 means
         the remembered gist is GONE — this publish is a CREATE. The session gist is cleared
         and the label flips to "Publish to Gist" BEFORE the create fires, so the button
         never lies about what the press will do; after the create lands it reads
         "Update Gist" again (the owner's after-published law). */
      if (r.status === 404) { g = null; gistSession = null; gistVerify = { ...(gistVerify || { tokenMs: 0, gistMs: 0 }), token: gistVerify && gistVerify.token || 'unknown', gist: 'missing', gistMsg: 'The remembered gist is gone — creating a new one instead.', gistMs: 0, at: Date.now() }; renderGistVerify(); updateUrlUI(); msg('Publishing to GitHub…'); } /* Task 563: this press became a CREATE — the TOAST follows. The BUTTON keeps the Task-559 law (it must read "Publish to Gist" while the create is in flight — the label never lies about a create; updateUrlUI in this branch already restored it). */
    }
    if (!g) {
      r = await tfetch('https://api.github.com/gists', { method: 'POST', headers: hdr, body: JSON.stringify({ description: 'PhoeniX Stream Badge pack for Nuvio', public: true, files }) });
      /* Task 559: fine-grained tokens can only create SECRET gists — GitHub 422s the
         public create. Retry the identical body as a secret gist once; the raw URL keeps
         working in Nuvio either way (secret gists are URL-accessible). */
      if (r.status === 422) {
        r = await tfetch('https://api.github.com/gists', { method: 'POST', headers: hdr, body: JSON.stringify({ description: 'PhoeniX Stream Badge pack for Nuvio', public: false, files }) });
      }
    }
    if (!r.ok) {
      /* Task 560: a 401 here is GitHub's own word that the token is dead — the real-time
         chip says Invalid immediately, the same law as the API-key chips. */
      if (r.status === 401) { gistVerify = { ...(gistVerify || { gistMs: 0 }), token: 'invalid', tokenLogin: '', tokenMsg: 'GitHub rejected this token (401) — create a new one and paste it again.', tokenMs: 0, gist: gistInfo() ? gistVerify && gistVerify.gist || null : null, gistMsg: gistVerify && gistVerify.gistMsg || '', at: Date.now() }; renderTokenStatus(); }
      throw new Error(await ghErr(r.status));
    }
    const j = await r.json(), login = j.owner && j.owner.login;
    if (!j.id || !login) throw new Error('unexpected reply from GitHub');
    gistSession = { id: j.id, login }; // Task 558: session memory — the browser keeps nothing
    /* Task 560: a successful publish IS the live proof of both verdicts — the token just
       created/updated a gist, the gist exists under our login with our pack file. */
    gistVerify = { token: 'valid', tokenLogin: login, tokenMsg: '', tokenMs: gistVerify && gistVerify.tokenMs || 0, gist: 'exists', gistMsg: '', gistMs: 0, at: Date.now() };
    renderTokenStatus(); renderGistVerify();
    updateUrlUI();
    /* Task 563: success must be VISIBLE the same way the in-progress toast is — the old code
       wiped the toast with msg(''), so an update that landed looked identical to a press that
       did nothing. Name the outcome: the PATCH path says Gist updated, the create path says
       Published; both point at the pinned import URL that showUrl reveals just below. */
    msg(g ? 'Gist updated — copy the new import URL below.' : 'Published to GitHub — copy the import URL below.');
    /* Task 561: the Remember checkbox is GONE — every publish remembers the token on the
       logged-in account (the owner's persistence law: set the token, save/publish, relogin
       → it shows and works, the same law as the API keys). Outside the embed the RPC
       answers {error:'standalone'} and the remembered line stays hidden. */
    const rem = await tokenRpc({ action: 'save', token, gistId: j.id, login });
    renderRemembered(rem && rem.error ? rem : { ...rem, remembered: true, fp: rem && rem.fp, gistId: j.id, login });
    if (rem && rem.error === 'no-account') msg((g ? 'Gist updated. ' : 'Published. ') + 'Log in to the configuration UI to remember the token on your account.', false);
    const ver = j.history && j.history[0] && j.history[0].version;
    showUrl(`https://gist.githubusercontent.com/${login}/${j.id}/raw/${ver ? ver + '/' : ''}PhoeniX-badges.json`,
      'Public Gist. This link is pinned to this exact version, so Nuvio and GitHub cannot serve an older copy. After every Update Gist the link changes: copy the new one and import it (remove the old pack in Nuvio first).');
  } catch (e) { msg('Could not publish: ' + e.message + '.', true); }
}

async function manualGist() {
  /* Task 559: the duplicated copy fallback is gone — manualGist rides the same
     iOS-robust copyText ladder (full text, visible-element rung) as Copy JSON. */
  const ok = await copyText(exportFull);
  /* Task 541 bug hunt: this open rides AFTER an await, so iOS/Safari often drop the transient
     user activation and silently block the tab — the old toast still promised a "new Gist
     tab" the user never got. window.open answers null when blocked: say so honestly. */
  const w = window.open('https://gist.github.com/', '_blank', 'noopener');
  msg(ok ? (w ? 'Pack copied. Paste it into the new Gist tab.' : 'Pack copied — allow pop-ups for this site, then paste into a gist.github.com tab.') : (w ? 'Could not copy automatically. Use Copy JSON, then paste it into the Gist tab.' : 'Could not copy automatically, and the Gist tab was blocked — allow pop-ups for this site, then use Copy JSON and paste.'), !ok || !w);
}
async function createUrl() {
  flushLive(); // Task 519: publish reads the RENDERED export — force any pending coalesced pass first
  if (!readyToUpload()) return;
  /* Task 541 bug hunt: ensurePngs stopped throwing in Task 537 (it returns `false` + shows
     the honest toast), so this catch was dead code and a drawing failure published a pack
     with missing images anyway. Honour the `false` like Copy/Download do; the catch stays
     as a belt-and-braces guard for anything unexpected. */
  try { if (!(await ensurePngs())) return; } catch (e) { return msg('Could not draw the images: ' + ((e && e.message) || e) + '.', true); }
  const btn = $('#btn-url'); btn.disabled = true;
  if (S.urlMode === 'gist') btn.textContent = 'Publishing…';
  try { await (S.urlMode === 'gist' ? publishGist() : manualGist()); }
  catch (e) { msg('Could not publish: ' + (e && e.message || e) + '.', true); if (window.chipBanner) window.chipBanner('Could not publish: ' + (e && e.message || e)); }
  finally { btn.disabled = false; updateUrlUI(); }
}

/* ---------- save / load a setup (Task 516: the share-link option is gone — only Save
   setup + Load setup remain; the #setup= deep-link decoder below STAYS so links that are
   already out in the wild keep working) ---------- */
/* Only what differs from the built-in catalog is stored, so a save file stays small. */
function packSetup(st) {
  /* upstream chip: t/tv ride the catalog — canonicalise so untouched badges stay out of the save file */
  const canon = b => JSON.stringify(Object.keys(b).filter(k => k !== 't' && k !== 'tv').sort().map(k => [k, b[k]]));
  const def = new Map(C.badges.map(b => [b.id, canon({ ...b, base: true })]));
  const o = { ...st };
  o.badges = st.badges.filter(b => def.get(b.id) !== canon(b));
  const ids = st.badges.map(b => b.id), dids = C.badges.map(b => b.id);
  if (!(ids.length === dids.length && ids.every((x, i) => x === dids[i]))) o.order = ids;
  if (st.titles === C.samples.join('\n')) delete o.titles;
  delete o.sel; delete o.q; delete o.tab; // Task 514: shared setups and save files always land on the Start tab
  return o;
}
function unpackSetup(o) {
  if (!o || o.v !== 1 || !Array.isArray(o.groups)) throw new Error('that is not a Stream Badge setup');
  const base = C.badges.map(b => ({ ...b, base: true })), got = Array.isArray(o.badges) ? o.badges : [];
  const m = new Map(got.map(b => [b.id, b]));
  let list = base.map(b => m.get(b.id) || b);
  list = list.concat(got.filter(b => !base.some(x => x.id === b.id)));
  if (Array.isArray(o.order)) { const pos = new Map(o.order.map((x, i) => [x, i])); list.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9)); }
  const del = new Set(o.deletedIds || []); // Task 513: a saved/shared setup carries its deletions too
  list = list.filter(b => !del.has(b.id));
  return normalize({ ...fresh(), ...o, badges: list, titles: o.titles ?? C.samples.join('\n'), sel: null, q: '' });
}
const fromB64 = t => { const s = atob(t.replace(/-/g, '+').replace(/_/g, '/')), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
async function decodeSetup(t) {
  const [kind, data] = [t.slice(0, 2), t.slice(2)], bytes = fromB64(data);
  const u8 = kind === 's.' ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : bytes;
  return unpackSetup(JSON.parse(new TextDecoder().decode(u8)));
}
function useSetup(st) {
  S = st; artKey = JSON.stringify(S.design); artCache.clear(); dUriCache.clear();
  $('#titles').value = S.titles; $('#search').value = '';
  $('#nround').checked = !!S.nround; $('#cards').classList.toggle('nround', !!S.nround);
  updateUrlUI(); renderAll(); save();
}
function saveSetupFile() {
  const blob = new Blob([JSON.stringify({ chip: 'setup', ...packSetup(S) }, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), a = el('a', { href: url, download: 'stream-badge-setup.json' });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
  msg('Saved stream-badge-setup.json. Use Load setup to bring it back on any device.');
}
async function loadSetupFile(file) {
  try { const st = unpackSetup(JSON.parse(await file.text())); if (!confirm('Load this setup? It replaces what you have now.')) return; useSetup(st); msg('Setup loaded.'); }
  catch (e) { msg('Could not load that file: ' + e.message + '.', true); }
}
async function applyHash() {
  const m = location.hash.match(/^#setup=(.+)$/); if (!m) return;
  try {
    const st = await decodeSetup(m[1]);
    history.replaceState(null, '', location.href.split('#')[0]);
    if (lsGet(KEY) && !confirm('Open the shared setup? It replaces the setup saved in this browser.')) return;
    useSetup(st); msg('Shared setup loaded.');
  } catch (e) { msg('That share link could not be read. It may be cut off or damaged.', true); }
}

/* ---------- borrow images from another pack ---------- */
const normName = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function repoOf(u) { const m = String(u).match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\//i); return m ? { user: m[1], repo: m[2], url: `https://github.com/${m[1]}/${m[2]}` } : null; }
function undoBorrow(b) { delete b.img; delete b.fill; delete b.border; delete b.text; delete b.style; delete b.borrowed; delete b.imgOff; } // Task 536: the logo flag dies with the borrow
function borrowFromPack(data, source) {
  const filters = (Array.isArray(data) ? data : (data && data.filters) || []).filter(f => f && typeof f.imageURL === 'string' && /^https?:\/\//i.test(f.imageURL) && typeof f.name === 'string');
  if (!filters.length) throw new Error('that pack has no image badges');
  let n = 0; const used = new Set();
  for (const b of S.badges) {
    if (!b.base || b.img) continue;
    const hits = filters.filter(f => { const c = compile(f.pattern); return c.re && c.re.test(b.n); });
    if (!hits.length) continue;
    const key = normName(b.n);
    const pick = hits.find(f => normName(f.name) === key) || hits.find(f => normName(f.name).includes(key) || key.includes(normName(f.name))) || hits[0];
    b.img = pick.imageURL; b.fill = 'none'; b.border = 'none'; b.text = 'none'; b.style = 'filled and bordered'; b.borrowed = true; delete b.imgOff; // Task 536: a fresh borrow always starts with its logo shown
    used.add(pick.imageURL); n++;
  }
  if (!n) throw new Error('none of its images matched your badges');
  const repo = repoOf(source) || repoOf(filters[0].imageURL);
  S.borrow = { url: source || '', count: n, user: repo && repo.user, repo: repo && repo.repo, link: repo && repo.url };
  return n;
}
function renderBorrow() {
  // Task 538: the borrow credit line died with the credits footer (owner: remove every
  // credit note and credit section) — the status line keeps the source repo, nothing
  // promises a credit.
  const st = $('#borrow-status'), un = $('#btn-unborrow');
  const n = S.badges.filter(b => b.borrowed).length;
  un.hidden = !n;
  st.textContent = n ? `${n} badge${n === 1 ? '' : 's'} use${n === 1 ? 's' : ''} borrowed images.` + (S.borrow && S.borrow.user ? ` Source: ${S.borrow.user}/${S.borrow.repo}.` : '') : '';
}
async function doBorrow(text, source) {
  try { const n = borrowFromPack(JSON.parse(text), source); renderAll(); save(); msg(`Borrowed images for ${n} badges. Turn on the ones you want in Badges.`); }
  catch (e) { msg('Could not borrow: ' + (e instanceof SyntaxError ? 'that is not valid JSON' : e.message) + '.', true); }
}
async function borrowUrl() {
  const u = $('#borrow-url').value.trim(); if (!/^https?:\/\//i.test(u)) return msg('Paste the link to a pack first.', true);
  msg('Loading the pack…');
  try { const r = await tfetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); await doBorrow(await r.text(), u); }
  catch (e) { msg('Could not load that link (' + e.message + '). Some hosts block browser requests. Paste the JSON instead.', true); }
}

/* ---------- wiring ---------- */
function toRaw(u) {
  u = u.trim().split('#')[0].split('?')[0];
  let m = u.match(/^https?:\/\/pastebin\.com\/(?!raw\/)([A-Za-z0-9]+)\/?$/);
  if (m) return 'https://pastebin.com/raw/' + m[1];
  m = u.match(/^https?:\/\/gist\.github\.com\/([^/]+)\/([0-9a-f]+)(?:\/raw(?:\/[^/]+)?)?\/?$/i);
  if (m) return `https://gist.githubusercontent.com/${m[1]}/${m[2]}/raw`;
  return '';
}
async function copyText(t) {
  /* Task 559 (owner: "copy json is not working, its not copying all the json codes"): two
     measured failure classes — (a) iOS/Safari throws NotAllowedError on navigator.clipboard
     inside an embed when the frame does not hold focus, and (b) the old fallback copied from
     a display-hidden double, which iOS ignores (a hidden element cannot hold a selection),
     so on the owner's iPhone nothing (or a hand-selected bounded preview) landed. The ladder
     now ends on the REAL #out textarea: the FULL pack is parked in the visible box, selected
     and copied with the tap's own activation, then the bounded preview is restored — the
     same element the owner would select by hand, so the manual path stays one tap away. */
  try { if (document.hasFocus && !document.hasFocus()) window.focus(); } catch (e) { /* focus best-effort */ }
  try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* next rung */ }
  const out = $('#out');
  if (out) {
    try {
      const prev = out.value; out.value = t; out.focus(); out.select();
      const ok = document.execCommand('copy');
      out.value = prev;
      return ok;
    } catch (e2) { /* last rung below */ }
  }
  try {
    const o = el('textarea', { style: { position: 'fixed', top: '0', left: '0', opacity: '0', pointerEvents: 'none' } }); o.value = t; document.body.append(o); o.focus(); o.select();
    const ok = document.execCommand('copy'); o.remove(); return ok;
  } catch (e3) { return false; }
}

function wire() {
  $('#btn-import-toggle').addEventListener('click', e => {
    const box = $('#import-box'); box.hidden = !box.hidden; e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
  });
  $('#yours-color').addEventListener('input', e => {
    S.accent = e.target.value;
    for (const g of S.groups) Object.assign(g, presetFor(PRESETS.yours, g.id));
    for (const b of S.badges) if (!b.borrowed) { delete b.fill; delete b.border; delete b.text; delete b.style; }
    renderPresets(); liveUpdate(); save();
  });
  $('#mono-color').addEventListener('input', e => { S.mono = e.target.value; renderAll(); save(); }); // upstream chip: the Mono tone color
  $('#btn-borrow').addEventListener('click', borrowUrl);
  $('#btn-borrow-paste').addEventListener('click', () => doBorrow($('#borrow-text').value, ''));
  $('#btn-unborrow').addEventListener('click', () => { S.badges.forEach(b => { if (b.borrowed) undoBorrow(b); }); delete S.borrow; renderAll(); save(); msg('Removed the borrowed images.'); });
  $('#btn-save').addEventListener('click', saveSetupFile);
  $('#setup-file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadSetupFile(f); });
  /* Task 521 (owner: "fix for this reset conformation to show same like our account reset, in
     the middle not on the left top corner"): the Start tab's Reset everything used the BROWSER
     NATIVE confirm() — small system sheet pinned to the top corner on phone webviews, a
     completely different presentation from every other destructive action on this page. It
     uses the SAME centered formatter-style dialog the pack Reset uses — since Task 554 that
     centered band presentation is the placement law for EVERY confirm dialog here — with the
     honest full-scope copy. */
  $('#btn-reset').addEventListener('click', (ev) => {
    confirmDialog({
      title: 'Reset everything?',
      copy: 'Every badge, style, title and export setting returns to the default pack. This cannot be undone.',
      action: 'Reset',
      btn: ev.currentTarget,
      fn: () => {
        S = fresh(); artKey = JSON.stringify(S.design); artCache.clear(); dUriCache.clear(); reCache.clear(); renameId = null; $('#titles').value = S.titles; renderAll(); save(); msg('Everything reset to the default pack.');
      },
    });
  });
  /* Task 515 + Task 516 (owner: "for reset option in badges section is only to reset the
     badges sections options and settings only, not for other tabs, for other tab/everything
     reset (which also include the badge section) it has already in the start section which is
     working perfectly no need to do anything for that"): the TOP-ROW Reset is SCOPED to the
     badges section — the factory badges and catalogues come back (deleted badges/catalogues
     restored, added badges/custom catalogues/renames/category edits/per-category colors
     reverted) while the STYLE tab (palette, fill style, designs, badge type, artwork set),
     the START tab (titles) and the EXPORT tab keep every setting. Start's "Reset everything"
     stays the full reset (fresh()) — untouched. Same confirmation dialog law (Task 514),
     same staging law (Task 515): the reset is an UNSAVED change until the configuration
     UI's Save. */
  $('#btn-reset-pack').addEventListener('click', (ev) => {
    confirmDialog({
      title: 'Reset badges?',
      copy: 'The badges section returns to the default badges and categories. Your style, titles and export settings are not touched. This cannot be undone.',
      action: 'Reset',
      btn: ev.currentTarget,
      fn: () => {
        const p = PRESETS[S.preset] || PRESETS.ash;
        S.groups = C.groups.map((g, i) => ({ id: g.id, name: g.name, ...presetFor(p, g.id), open: i === 0 }));
        S.badges = C.badges.map(b => ({ ...b, base: true }));
        S.deletedIds = []; S.deletedGroups = []; delete S.borrow;
        S.pack = null; // Task 558: the reset restores the factory state — no starter pack is applied
        S.sel = null; S.q = ''; renameId = null; // Task 537: a rename in progress does not survive the reset
        $('#search').value = '';
        reCache.clear();
        renderAll(); save(); msg('Badges reset to defaults. Styles and other tabs kept.');
      },
    });
  });
  $('#btn-import-paste').addEventListener('click', () => tryImport($('#import-text').value));
  $('#import-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    tryImport(await f.text()); e.target.value = '';
  });
  $('#btn-import-url').addEventListener('click', async () => {
    const u = $('#import-url').value.trim(); if (!u) return msg('Enter a URL first.', true);
    /* Task 537: the borrow path's bounded lane (10s tfetch + a visible busy toast) — a slow
       or hanging host can no longer leave the press silently pending forever. */
    msg('Loading the pack…');
    try { const r = await tfetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); tryImport(await r.text()); }
    catch (e) { msg('Could not load that URL (' + (e && e.message ? e.message : 'timed out or blocked') + '). Some hosts block browser requests. Paste the JSON instead.', true); }
  });
  document.querySelectorAll('#mode button').forEach(b => b.addEventListener('click', () => { S.mode = b.dataset.mode; renderStyle(); renderCatalog(); renderPreview(); renderExport(); save(); }));
  const nr = () => { $('#nround').checked = !!S.nround; $('#cards').classList.toggle('nround', !!S.nround); };
  nr(); $('#nround').addEventListener('change', e => { S.nround = e.target.checked; nr(); save(); });
  document.querySelectorAll('#corners button').forEach(b => b.addEventListener('click', () => { S.corners = b.dataset.c; renderStyle(); renderPresets(); renderCatalog(); renderPreview(); renderExport(); save(); }));
  $('#theme').addEventListener('change', e => { S.theme = e.target.value; renderPreview(); renderCatalog(); renderExport(); save(); });
  $('#base').addEventListener('input', e => { S.base = e.target.value.trim(); renderExport(); save(); });
  $('#search').addEventListener('input', e => { S.q = e.target.value; scheduleCatalog(); }); // Task 519: keystroke-coalesced rebuild
  $('#btn-all').addEventListener('click', () => { S.badges.forEach(b => b.on = true); afterToggle(); });
  $('#btn-none').addEventListener('click', () => { S.badges.forEach(b => b.on = false); afterToggle(); });
  $('#btn-new').addEventListener('click', newCatalogue);
  $('#btn-paste-cat').addEventListener('click', pasteCategory); // Task 538: the Badger-law paste (below + New category)
  // Task 514: the section tabs (Start / Style / Badges / Export) — same pattern as the
  // formatter section's editor/saved/preview tabs.
  document.querySelectorAll('.sub.tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#titles').addEventListener('input', e => { S.titles = e.target.value; renderPreview(); renderExport(); xedRepaintStats(); save(); });
  $('#btn-copy').addEventListener('click', async () => { flushLive(); if (!(await ensurePngs())) return; const ok = await copyText(exportFull); msg(ok ? 'Copied the pack JSON.' : 'Copy failed. Select the text and copy it manually.', !ok); });
  $('#btn-download').addEventListener('click', async () => {
    flushLive(); // Task 519: same rendered-export law as Copy/publish
    if (!(await ensurePngs())) return;
    const a = el('a', { href: URL.createObjectURL(new Blob([exportFull], { type: 'application/json' })), download: 'stream-badge.json' });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#seed').addEventListener('change', e => { if (!e.target.value) return; S.design = seedDesign(e.target.value); e.target.value = ''; renderLab(); designChanged(); });
  $('#embed').addEventListener('change', e => { S.embed = e.target.checked; renderExport(); save(); });
  $('#btn-art').addEventListener('click', downloadArt);
  $('#btn-url').addEventListener('click', createUrl);
  document.querySelectorAll('#urlmode button').forEach(b => b.addEventListener('click', () => { S.urlMode = b.dataset.m; updateUrlUI(); save(); }));
  $('#btn-forget').addEventListener('click', async () => {
    // Task 516: forget clears the SERVER-side salted hash (via the parent) plus the
    // non-secret gist bookkeeping. The browser holds no token to clear — it never did
    // under the new law.
    const res = await tokenRpc({ action: 'forget' });
    verifySeq++; // Task 560: any in-flight verify is now stale — nothing may repopulate the chips
    gistSession = null; gistVerify = null; $('#gist-token').value = '';
    const tsEl = $('#gist-token-status'), gvEl = $('#gist-verify');
    if (tsEl) { tsEl.hidden = true; tsEl.textContent = ''; }
    if (gvEl) { gvEl.hidden = true; gvEl.textContent = ''; }
    renderRemembered(res && res.error ? res : { remembered: false });
    updateUrlUI(); msg('Token forgotten. The next publish creates a new Gist.');
  });
  /* Task 558 (owner: "show an option of eye logo same as in login password in GitHub token to
     check the token visibility, so user can check their token when the eye is taped"): the
     login-password eye, mirrored — tap reveals the token, tap again masks it. Type-only
     toggle: nothing is stored, nothing leaves the input, and the label/aria-pressed track
     the state for screen readers. */
  {
    const eye = $('#gist-eye'), tok = $('#gist-token');
    if (eye && tok) eye.addEventListener('click', () => {
      const show = tok.type === 'password';
      tok.type = show ? 'text' : 'password';
      eye.setAttribute('aria-pressed', String(show));
      eye.setAttribute('aria-label', show ? 'Hide token' : 'Show token');
      eye.innerHTML = show
        ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>'
        : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    });
  }
  /* Task 560 (owner: "show real time valid or invalid for GitHub token same like api key
     real time valid or invalid checking"): every paste/keystroke re-checks the token
     against GitHub (debounced 700ms — one call per pause, never per key) and, while a
     gist is remembered, re-verifies it too. No manual press anywhere. */
  {
    const tok = $('#gist-token');
    if (tok) tok.addEventListener('input', () => {
      clearTimeout(verifyTimer);
      verifyTimer = setTimeout(() => { verifyGistState().catch(() => {}); }, 700);
    });
  }
  $('#btn-url-copy').addEventListener('click', async () => { const i = $('#url-out'); i.select(); let ok = false; try { await navigator.clipboard.writeText(i.value); ok = true; } catch (e) { try { ok = document.execCommand('copy'); } catch (e2) { /* ignore */ } } msg(ok ? 'Copied the import URL.' : 'Copy failed. Select the link and copy it manually.', !ok); });
  $('#btn-raw-copy').addEventListener('click', async () => { const i = $('#raw-out'); if (!i.value) return msg('Get the link first.', true); i.select(); let ok = false; try { await navigator.clipboard.writeText(i.value); ok = true; } catch (e) { try { ok = document.execCommand('copy'); } catch (e2) { /* ignore */ } } msg(ok ? 'Copied the import link.' : 'Copy failed. Select the link and copy it manually.', !ok); });
  $('#btn-raw').addEventListener('click', () => {
    const r = toRaw($('#raw-in').value), o = $('#raw-out');
    /* Task 537: a bad paste used to CLEAR a good link that was already showing and
       permanently replace the field's placeholder — the good link now survives a bad
       paste, and the placeholder is restored on every success. */
    if (r) { o.value = r; o.placeholder = 'Your Nuvio import link appears here'; o.focus(); o.select(); }
    else msg('That does not look like a gist address (gist.github.com/you/…).', true);
  });
  /* Task 516: standalone /chip/ visits have no configuration account to bind a remembered
     token to — the server RPC answers {error:'standalone'} there and nothing persists (the
     Task-561 save-time commit handler no-ops the same way). The Themes hover-glow radial
     rides one passive pointermove delegation, gated by the look engine's data-look-glow
     attribute the parent writes. */
  document.addEventListener('pointermove', e => {
    if (document.documentElement.dataset.lookGlow !== 'on') return;
    const t = e.target && e.target.closest && e.target.closest('.grp,.card,.box,.dlg,.lab,.cov,.preset');
    if (!t) return;
    const r = t.getBoundingClientRect();
    if (!r.width || !r.height) return;
    t.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100).toFixed(2) + '%');
    t.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100).toFixed(2) + '%');
  }, { passive: true });
}

S = load();
artKey = JSON.stringify(S.design);
dUriCache.clear(); // Task 519: boot with empty URI cache (belt + suspenders; it starts empty)
$('#titles').value = S.titles;
$('#search').value = S.q = '';
wire();
applyTab(); // Task 514: honor the persisted tab before the first render
// Task 516: NO token is pre-filled from storage — there is no stored token anywhere in
// this browser under the new law. The embed asks the parent for the server-side
// remembered state (a hash fingerprint + gist bookkeeping, never the token itself).
if (EMBED) tokenStatus().then(renderRemembered).catch(() => {});
/* Task 558: the legacy 'chip:gist' localStorage key is dead — the gist bookkeeping lives
   on the server (credential-gated) and in this session's memory. One removal here retires
   the key from every browser that ever carried it (zero-local law). */
try { localStorage.removeItem('chip:gist'); } catch (e) { /* storage unavailable */ }
updateUrlUI();
renderAll();
applyHash();
})();
