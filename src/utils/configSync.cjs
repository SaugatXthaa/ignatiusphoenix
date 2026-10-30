// src/utils/configSync.cjs — Task 124: AUTO-SYNC CONFIG STORE
//
// The user's contract: an addon ALREADY installed in the player must pick up
// every re-configuration made on the configure page WITHOUT being re-added.
// The install URL embeds the config at install time (segment h<hex> / z<b64>
// / plain JSON), so a changed config used to mean a changed URL = reinstall.
//
// Now the configure page stamps every generated URL with a stable SYNC ID
// (sync_id inside the embedded config JSON) and POSTs the current config to
// the store under that id on every change. The addon resolves the effective
// config as   STORE[sync_id] REPLACES everything   — on a store hit the
// snapshot IS the whole config (Task 133: version switches legitimately
// DROP keys, so merging with the embedded segment or the player's echoed
// query params would resurrect exactly the keys the switch removed).
// On a store miss the embedded bootstrap applies over the query params —
// the installed URL never changes, the behaviour does. If the store misses
// (fresh boot, multi-instance re-route) the embedded bootstrap keeps the
// install fully functional — sync degrades to the install-time snapshot
// until the page saves again. Pure "s<id>" segments are also accepted
// (store-only installs with the shortest possible URLs).
//
// Storage: in-memory Map + best-effort /tmp persistence (write-behind,
// debounced). Render free tier has an ephemeral disk, so persistence is a
// convenience (survives the same instance, not a redeploy) — correctness
// never depends on it because of the embedded-bootstrap fallback.

const fs = require('fs');
const path = require('path');

const MAX_ENTRIES = 1000;             // LRU cap (each install URL = 1 entry)
// Task 383 (user law: UNLIMITED name/description templates): the per-entry
// cap rises to match the body parser's 4mb — a dense multi-MB template pair
// must sync store-win (the account sid entry IS the store-win config). The
// RAM/persistence guard is now the AGGREGATE byte budget below: after every
// write the store evicts oldest-first until back under budget, so thousands
// of maxed entries cannot grow the heap (the old implicit ceiling was
// 64KB × 1000 = 64MB; the explicit budget keeps exactly that order).
const MAX_CONFIG_BYTES = 32 * 1024 * 1024;  // per-entry (Task 384: matches express.json 32mb — the RAM twin must stay in step with what the parser admits, or a legal huge config lands durable but its store twin silently desyncs; the 64MB aggregate budget below still bounds total RAM)
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;   // aggregate store budget (RAM + /tmp guard)
const PERSIST_PATH = process.env.CONFIG_SYNC_FILE || path.join(require('os').tmpdir(), 'phoenix-config-sync.json');
const PERSIST_DEBOUNCE_MS = 2000;

const entries = new Map(); // sid -> { config, updatedAt, verified }
const entryBytes = new Map(); // sid -> JSON byte length (Task 383 aggregate budget)
let persistTimer = null;
let loaded = false;

// Task 383: recompute the aggregate and evict oldest-first until under
// budget. O(n) over ≤1000 entries per WRITE (reads never pay it); the
// just-written entry is never evicted (a single entry is ≤ per-entry cap,
// far under the aggregate).
function enforceTotalBudget() {
  let total = 0;
  for (const v of entryBytes.values()) total += v;
  while (total > MAX_TOTAL_BYTES && entries.size > 1) {
    const oldest = entries.keys().next().value;
    total -= entryBytes.get(oldest) || 0;
    entries.delete(oldest);
    lastWriteAt.delete(oldest);
    entryBytes.delete(oldest);
  }
}

// Task 242: entries carry a VERIFIED flag — set only by writes that proved the
// account password server-side (the dashboard's armed saves / durable library
// bridges). Everything else (old-client copy gestures, stale-tab publishes,
// anonymous seeding) lands UNVERIFIED, and the version-install path re-aligns
// unverified version entries to the account's durable library embed on every
// hit (the "sticky poison" class: an all-on POST on a 7-source version kept
// serving all sources because its fresh updatedAt beat the stale-heal).

function normaliseSid(sid) {
  const s = String(sid || '').trim();
  return /^[a-zA-Z0-9_-]{4,48}$/.test(s) ? s : null;
}

function loadFromDisk() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(fs.readFileSync(PERSIST_PATH, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    let count = 0;
    const rows = Array.isArray(raw.entries) ? raw.entries : [];
    // oldest-first so newest win when trimming to MAX_ENTRIES
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const sid = normaliseSid(row.sid);
      if (!sid || !row.config || typeof row.config !== 'object' || Array.isArray(row.config)) continue;
      if (count >= MAX_ENTRIES) break;
      // Task 383: track loaded sizes so the aggregate budget holds across reboots
      let bytes = 0;
      try { bytes = Buffer.byteLength(JSON.stringify(row.config)); } catch { continue; }
      entries.set(sid, { config: row.config, updatedAt: Number(row.updatedAt) || Date.now(), verified: row.verified === true });
      entryBytes.set(sid, bytes);
      count += 1;
    }
  } catch { /* first boot or unreadable file — empty store */ }
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const payload = {
        savedAt: new Date().toISOString(),
        entries: [...entries.entries()].map(([sid, e]) => ({ sid, config: e.config, updatedAt: e.updatedAt, verified: e.verified === true })),
      };
      const tmp = `${PERSIST_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload));
      fs.renameSync(tmp, PERSIST_PATH);
    } catch { /* ephemeral FS may refuse — memory store still works */ }
  }, PERSIST_DEBOUNCE_MS);
  if (persistTimer.unref) persistTimer.unref();
}

// Task 386 — REVERSED. The Task-225 migration above INJECTED the
// {stream.server} token into every stored name template matching the user's
// legacy signature (has {addon.name} + {service.cached, lacks {stream.server)
// — correct under the OLD PhoeniX engine, but the formatter is now the REAL
// AIOStreams engine (Task 382, byte-identical to Viren070/AIOStreams) and its
// FIELD_REGISTRY has NO stream.server field (verified same-to-same:
// packages/core/src/formatters/engine/fields.ts — sections config/stream/
// metadata/user/track/service/addon/debug). The injected token therefore
// renders the engine's inline unknown-field error marker
// ({invalid_expression(stream.server)}) on every restored card, which made
// every login look broken AND broke the saved-format exact-match restore
// (corrupted active pair vs pristine library entry → unselected) — the
// reported import→save→refresh→login invalid/unselected infinite loop. The
// injector is DEAD; in its place a narrow READ/WRITE-path HEAL strips the
// EXACT two fragments the injector wrote (byte-identical, so templates that
// never received the injection are untouched) from the active pair, every
// saved-format library entry and every version snapshot. Stored user bytes
// are never truncated — this removes only bytes Task 225 itself added.
const HEAL_NAME_FRAGMENT = '{stream.server::exists["🛰️ {stream.server} • "||""]}';
const HEAL_DESC_FRAGMENT = '{stream.server::exists["· {stream.server}"||""]}';
function healFormatterServerTagInjection(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return false;
  let changed = false;
  const healField = (obj, key) => {
    const v = obj[key];
    if (typeof v !== 'string' || !v.includes('{stream.server')) return;
    const healed = v.split(HEAL_NAME_FRAGMENT).join('').split(HEAL_DESC_FRAGMENT).join('');
    if (healed !== v) { obj[key] = healed; changed = true; }
  };
  healField(config, 'formatter_name');
  healField(config, 'formatter_description');
  if (Array.isArray(config.formatter_templates)) {
    for (const t of config.formatter_templates) {
      if (t && typeof t === 'object' && !Array.isArray(t)) { healField(t, 'name'); healField(t, 'description'); }
    }
  }
  if (Array.isArray(config.local_versions)) {
    for (const v of config.local_versions) {
      if (v && typeof v === 'object' && v.config && typeof v.config === 'object' && !Array.isArray(v.config)) {
        if (healFormatterServerTagInjection(v.config)) changed = true;
      }
    }
  }
  return changed;
}

function setConfig(sid, config, { verified = false, updatedAt = null, owner = null } = {}) {
  loadFromDisk();
  const id = normaliseSid(sid);
  if (!id) return { ok: false, error: 'invalid sync id (4-48 chars, letters/digits/-/_)' };
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return { ok: false, error: 'config must be a JSON object' };
  }
  // Task 387 (P3 hunt): `let` — the byte count is RE-measured after the
  // write-path heal below (the heal strips bytes; storing the pre-heal count
  // would over-estimate the entry in the aggregate-budget regime).
  let bytes = Buffer.byteLength(JSON.stringify(config));
  if (bytes > MAX_CONFIG_BYTES) {
    return { ok: false, error: 'config too large' };
  }
  if (!entries.has(id) && entries.size >= MAX_ENTRIES) {
    // Map iterates insertion-order → oldest entry evicted
    // r22 security-audit run-1: the eviction must also clear lastWriteAt —
    // that map was never evicted and grew unboundedly under sid churn
    // (second unbounded map, findings: configsync-bootstrap-seed-unbounded-store).
    const oldest = entries.keys().next().value;
    entries.delete(oldest);
    lastWriteAt.delete(oldest);
    entryBytes.delete(oldest);
  }
  entries.delete(id); // re-insert so this sid becomes the newest
  // Task 242: callers may pin the entry's store timestamp (the account
  // rehydration pins the row's durable configVersion so a login never looks
  // fresher than the user's own verified writes). lastWriteAt stays "now" —
  // it drives the stream route's no-store freshness, not the heal.
  const writeAt = Number.isFinite(Number(updatedAt)) && Number(updatedAt) > 0 ? Number(updatedAt) : Date.now();
  // r22 security-audit run-1 (cross-account-verified-store-write): verified
  // entries carry the verifying account uuid — the version-install heal only
  // trusts owner-matching verified writes (absent owner = legacy entry).
  // Task 386: heal-on-arrival — a stale client (or a durable row written
  // while the Task-225 injector lived) may still push a pair carrying the
  // dead {stream.server} fragments; they are stripped here so the store can
  // never (re-)persist them. Exact-fragment only — real user bytes untouched.
  if (healFormatterServerTagInjection(config)) {
    console.log('[configSync] Task 386: legacy {stream.server} injection healed on write');
    bytes = Buffer.byteLength(JSON.stringify(config));
  }
  entries.set(id, { config, updatedAt: writeAt, verified: verified === true, ...(owner ? { owner: String(owner) } : {}) });
  entryBytes.set(id, bytes);
  lastWriteAt.set(id, Date.now());
  enforceTotalBudget();
  schedulePersist();
  return { ok: true, sid: id };
}

// Task 386: reads LAZILY heal entries persisted (or written) before the
// Task-225 injector was removed — one in-place pass per entry (idempotent,
// exact-fragment only), re-persisted so the heal survives restarts. Hot path:
// after the first read the flag short-circuits to a boolean check.
function healEntryInPlace(e) {
  if (!e || e.task386Healed) return e;
  e.task386Healed = true;
  if (healFormatterServerTagInjection(e.config)) {
    console.log('[configSync] Task 386: legacy {stream.server} injection healed on read');
    schedulePersist();
  }
  return e;
}

function getConfig(sid) {
  loadFromDisk();
  const id = normaliseSid(sid);
  if (!id) return null;
  const e = entries.get(id);
  return e ? healEntryInPlace(e).config : null;
}

// Task 168: config + write timestamp together. The stream route's new-source
// fail-open needs the snapshot's updatedAt — a snapshot last written BEFORE a
// source's ADDED_AT cannot have made a deliberate choice about that source,
// so absent source keys for it get injected as 'on' (sourceRegistry.cjs).
function getEntry(sid) {
  loadFromDisk();
  const id = normaliseSid(sid);
  if (!id) return null;
  const e = entries.get(id);
  if (!e) return null;
  // r22: owner rides the projection — the version-install heal reads it.
  return { config: healEntryInPlace(e).config, updatedAt: e.updatedAt, verified: e.verified === true, ...(e.owner ? { owner: e.owner } : {}) };
}

// Task 166: how long ago the config for this sid was last WRITTEN (ms), or
// Infinity when never written this process. The stream route uses this to
// answer no-store right after a settings change — otherwise the player
// serves its cached pre-change response (the install URL never changes, so
// the URL-keyed client cache cannot know the config behind it moved).
const lastWriteAt = new Map(); // sid → epoch ms
function lastWriteAgeMs(sid) {
  loadFromDisk();
  const id = normaliseSid(sid);
  if (!id) return Infinity;
  const ts = lastWriteAt.get(id);
  return typeof ts === 'number' ? Date.now() - ts : Infinity;
}

// ── Task 237: PERMANENT deletion of one sync-store entry ──────────────────
// The Danger Zone's "Permanently delete account" route removes the account's
// own sid AND every config-version sid (the Task 234 bridge writes each
// version snapshot under its own id — a deletion that left them behind would
// keep serving the deleted account's version configs to any install still
// holding their URLs). Also drops the write-age stamp and persists so a
// restart cannot revive the entry from the disk file.
function deleteConfig(sid) {
  loadFromDisk();
  const id = normaliseSid(sid);
  if (!id) return { ok: false, error: 'invalid sync id (4-48 chars, letters/digits/-/_)' };
  entries.delete(id);
  lastWriteAt.delete(id);
  entryBytes.delete(id);
  schedulePersist();
  return { ok: true, sid: id };
}

function stats() {
  loadFromDisk();
  return { entries: entries.size }; // Task 321: persistedTo (local tmp path) no longer ships to anonymous /debug callers
}

// Task 168: introspection for /debug/configsync — snapshots with their sids
// and write times so the effective per-install config can be audited from prod.
function listEntries() {
  loadFromDisk();
  // Task 387 (P3 hunt): the debug/owner projections heal like every other
  // read — /debug/configsync?full=1 replays formatter templates verbatim, so
  // an unhealed entry here kept showing the dead {stream.server} fragments
  // as if the store were still broken.
  return [...entries.entries()].map(([sid, e]) => ({ sid, config: healEntryInPlace(e).config, updatedAt: e.updatedAt }));
}

// Task 168: BOOTSTRAP SELF-HEAL. The store lives in memory + /tmp; every
// Render redeploy wipes it, and between the wipe and the user's next visit to
// the configure page every sync install degrades to its embedded bootstrap
// (store miss) — which is frozen at install time and silently EXCLUDES every
// source integrated after the install was created (the dexter complaint).
// Fix: on a store miss, seed the store FROM the embedded bootstrap the
// install's own URL carries, with the new-source fail-open already applied
// (bootstrap age is unknown — treat as ancient; explicit off keys, which the
// configure page now emits (Task 168), are always respected). The install
// then heals itself from its own traffic: first request seeds, every later
// request is a store hit, and the next page save overwrites with the real
// live config as before. Never overwrites an existing entry.
function seedFromBootstrap(sid, rawConfig) {
  loadFromDisk();
  const id = normaliseSid(sid);
  if (!id || !rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return null;
  // Task 253 security-audit run-2 (confirmed medium: account-sid-bootstrap-seed-store-poison):
  // the account sid ('u' + 32-hex uuid, the deterministic sidForUuid form) is
  // password-protected doctrine (index.js isAccountSegmentSid / Task 239) — it
  // must NEVER be writable through this unauthenticated seed path. Without this
  // guard an embedded segment carrying sync_id=u<victim-uuid-no-dashes> seeded
  // attacker-chosen config under the victim's account sid, and the account read
  // path trusted the store hit. Device/version sids (s/h/v-forms) still seed
  // exactly as before — the Task 168 self-heal is untouched for them.
  if (/^u[0-9a-f]{32}$/i.test(id)) return null;
  if (!Object.keys(rawConfig).length) return null; // unconfigured install — nothing to seed
  if (entries.has(id)) return null; // a real snapshot exists — never clobber
  // r22 security-audit run-1 (confirmed high: configsync-bootstrap-seed-unbounded-store):
  // the seed path bypassed BOTH bounds setConfig enforces — an anonymous
  // /<segment>/manifest.json with a z-segment (inflateRawSync yields MBs from
  // an ~11KB URL, measured) grew the heap without limit and kept every seed
  // forever (LRU bypass measured at 1101 entries). Enforce the exact same
  // per-entry size cap + oldest-entry eviction here. A too-large bootstrap is
  // REJECTED (null) — the install still works via its embedded passthrough,
  // only the store shortcut is skipped.
  if (Buffer.byteLength(JSON.stringify(rawConfig)) > MAX_CONFIG_BYTES) return null;
  if (entries.size >= MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    entries.delete(oldest);
    lastWriteAt.delete(oldest);
    entryBytes.delete(oldest);
  }
  const { newSourcesForSnapshot } = require('./sourceRegistry.cjs');
  const cfg = { ...rawConfig };
  // Task 386: the bootstrap seed is a STORE WRITE too — the Task-386 heal
  // applies here (the old Task-225 injector that ran in this spot is what
  // PUT the dead {stream.server} fragments into stored pairs in the first
  // place; an embedded bootstrap carrying them is healed on arrival).
  healFormatterServerTagInjection(cfg);
  // savedAtMs=0 → every ADDED_AT source absent from the bootstrap counts as
  // "new since the config was built" and gets injected as 'on'.
  const injected = newSourcesForSnapshot(cfg, 0);
  for (const fid of injected) cfg[`source_${fid}`] = 'on';
  entries.set(id, { config: cfg, updatedAt: Date.now(), verified: false });
  let seedBytes = 0;
  try { seedBytes = Buffer.byteLength(JSON.stringify(cfg)); } catch { seedBytes = 0; }
  entryBytes.set(id, seedBytes);
  lastWriteAt.set(id, Date.now());
  enforceTotalBudget();
  schedulePersist();
  return { config: cfg, injected };
}

module.exports = { setConfig, getConfig, getEntry, deleteConfig, listEntries, seedFromBootstrap, stats, normaliseSid, lastWriteAgeMs, healFormatterServerTagInjection };
