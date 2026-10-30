// src/utils/monitorStore.cjs — r34: durable SourceMonitor snapshot store.
//
// WHY (user img_5214, "how many times do you need break again and again"):
// the source monitor's per-source state lives ONLY in memory. Render's free
// tier spins the instance down after inactivity, so every cold boot served
// the Status page as a wall of UNKNOWN / "Checking…" cards for the whole
// first sweep (~2 min for 75 sources) — the user hit that window on most
// visits and read it as the status section being broken again and again.
// The snapshot persists the last-known per-source truth to Turso so a fresh
// boot RESTORES it instantly (with honest lastCheck timestamps — the UI
// shows "3h ago", never a fake freshness), and the running sweep refreshes
// every source on top of it.
//
// SHAPE: one table, one row (k='sweep'), one compact JSON blob. The monitor
// is telemetry, not money — every path fails soft: a missing/unreachable
// database or a malformed snapshot degrades to exactly the pre-r34 boot
// (empty store → honest UNKNOWNs), never an error surface.
//
// POOL: own createStorePool({max:2}) — isolated from userStore's pool so
// neither module's pinned surface changes (the don't-touch-what-works rule).
// Two tiny libsql HTTP clients against the same database are harmless at
// this write cadence (≤1 write per sweep).

const DIALECT_OK = /^(libsql(\+ws)?|file):\/\//i;

const state = {
  pool: null,
  initPromise: null,
  enabled: false,
  lastError: null,
};

const SNAPSHOT_KEY = 'sweep';
const SNAPSHOT_MAX_BYTES = 512 * 1024; // defense cap — the real blob is ~30KB

async function initialize() {
  if (state.initPromise) return state.initPromise;
  state.initPromise = (async () => {
    const url = String(process.env.DATABASE_URL || '');
    if (!DIALECT_OK.test(url)) {
      state.lastError = 'no libsql/file DATABASE_URL — snapshot store disabled';
      return false;
    }
    try {
      const sqlPool = require('./sqlPool.cjs');
      const { pool } = await sqlPool.createStorePool({ max: 2, connectionTimeoutMs: 8000 });
      if (!pool) throw new Error('sql driver unavailable');
      state.pool = pool;
      await pool.query('SELECT 1');
      await pool.query(`CREATE TABLE IF NOT EXISTS monitor_state (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL,
        at INTEGER NOT NULL
      )`);
      state.enabled = true;
      state.lastError = null;
      return true;
    } catch (error) {
      state.pool = null;
      state.enabled = false;
      state.lastError = String(error?.message || error).slice(0, 200);
      return false;
    }
  })();
  return state.initPromise;
}

function enabled() {
  return state.enabled;
}

// Persist one snapshot blob. Fire-and-forget safe: resolves {ok:false} on any
// failure, never throws. A write larger than the cap is refused (a runaway
// snapshot must never become a storage event).
async function saveSnapshot(obj) {
  if (!state.enabled || !state.pool) return { ok: false, reason: 'disabled' };
  let v;
  try {
    v = typeof obj === 'string' ? obj : JSON.stringify(obj);
  } catch (error) {
    return { ok: false, reason: 'serialize' };
  }
  if (!v || v.length > SNAPSHOT_MAX_BYTES) return { ok: false, reason: 'size' };
  try {
    // sqlPool translates $n → ? and passes UTC strings through; INTEGER at.
    await state.pool.query(
      `INSERT INTO monitor_state (k, v, at) VALUES ($1, $2, $3)
       ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = excluded.at`,
      [SNAPSHOT_KEY, v, Date.now()],
    );
    return { ok: true };
  } catch (error) {
    state.lastError = String(error?.message || error).slice(0, 200);
    return { ok: false, reason: 'write' };
  }
}

// Load the last snapshot. Returns { ok, at, data } — data is the PARSED value
// (caller validates shape). Any failure → { ok:false }; never throws.
async function loadSnapshot() {
  if (!state.enabled || !state.pool) return { ok: false, reason: 'disabled' };
  try {
    const result = await state.pool.query(
      'SELECT v, at FROM monitor_state WHERE k = $1 LIMIT 1',
      [SNAPSHOT_KEY],
    );
    const row = result.rows && result.rows[0];
    if (!row || row.v == null) return { ok: false, reason: 'empty' };
    let data;
    try {
      data = JSON.parse(typeof row.v === 'string' ? row.v : String(row.v));
    } catch {
      return { ok: false, reason: 'parse' };
    }
    return { ok: true, at: Number(row.at) || 0, data };
  } catch (error) {
    state.lastError = String(error?.message || error).slice(0, 200);
    return { ok: false, reason: 'read' };
  }
}

function health() {
  return { enabled: state.enabled, lastError: state.lastError };
}

module.exports = { initialize, enabled, saveSnapshot, loadSnapshot, health };
