// Task 318 unit battery — febbox token plumbing + settings-sync primitives
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ROOT = '/home/z/my-project/phoenix-analysis';
let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name}\n    ${e.message}`); }
}

// ── 1. subtitleInherit: febbox token joins the account-global sync fields ──
await t('subtitleInherit: febbox_ui_token is a sync field', async () => {
  const { SUBTITLE_SYNC_FIELDS, withInheritedSubtitleSettings } = await import(`${ROOT}/src/utils/subtitleInherit.cjs`);
  assert.ok(SUBTITLE_SYNC_FIELDS.includes('febbox_ui_token'));
  const out = withInheritedSubtitleSettings({ source_moviebox: 'on' }, { febbox_ui_token: 'eyJ-tok', sub_langs_primary: 'en' });
  assert.equal(out.febbox_ui_token, 'eyJ-tok');
});
await t('subtitleInherit: sub_era guard still blocks re-inherit', async () => {
  const { withInheritedSubtitleSettings } = await import(`${ROOT}/src/utils/subtitleInherit.cjs`);
  const snap = { sub_era: 'account2' };
  assert.equal(withInheritedSubtitleSettings(snap, { febbox_ui_token: 'x' }), snap);
});
await t('subtitleInherit: snapshot with own token keeps its bytes', async () => {
  const { withInheritedSubtitleSettings } = await import(`${ROOT}/src/utils/subtitleInherit.cjs`);
  const snap = { febbox_ui_token: 'mine' };
  assert.equal(withInheritedSubtitleSettings(snap, { febbox_ui_token: 'owner' }).febbox_ui_token, 'mine');
});

// ── 2. addonConfig admission: raw.febbox_ui_token → cfg.febboxUiToken ──
await t('addonConfig: febbox_ui_token admitted into febboxUiToken', async () => {
  const { normalizeConfig } = await import(`${ROOT}/src/utils/addonConfig.cjs`);
  const cfg = normalizeConfig({ febbox_ui_token: 'eyJ-adm' }, { allSourceIds: new Set(['aether']) });
  assert.equal(cfg.febboxUiToken, 'eyJ-adm');
});
await t('addonConfig: empty febbox_ui_token stays unset', async () => {
  const { normalizeConfig } = await import(`${ROOT}/src/utils/addonConfig.cjs`);
  const cfg = normalizeConfig({ febbox_ui_token: '   ' }, { allSourceIds: new Set(['aether']) });
  assert.ok(!cfg.febboxUiToken);
});

// ── 3. env ladder mirror (fix1 lesson: the whole four-name ladder) ──
// Task 350 supersession: the four-name env ladder now lives ONCE — in the
// shared dual-rung resolver src/utils/febboxToken.cjs (febboxEnvToken) — and
// every consumer (Aether, Cinecat, Peckle, cinecat.cjs) rides it through
// febboxTokenCandidates(). The per-consumer copies the old pins asserted are
// GONE BY DESIGN; the pin moves to the helper + the consumers' imports.
await t('env ladder: Aether.js reads all four FEBBOX_* names (Task 350: via the shared resolver)', async () => {
  const s = readFileSync(`${ROOT}/src/source/Aether.js`, 'utf8');
  for (const n of ['FEBBOX_COOKIES', 'FEBBOX_COOKIE', 'FEBBOX_API_KEY', 'FEBBOX_JWT']) assert.ok(s.includes(n) || s.includes('febboxToken.cjs'), `missing ${n}`);
  assert.ok(s.includes("from '../utils/febboxToken.cjs'"), 'Aether must ride the shared resolver');
});
await t('env ladder: the shared resolver reads all four FEBBOX_* names (single source of truth)', async () => {
  const s = readFileSync(`${ROOT}/src/utils/febboxToken.cjs`, 'utf8');
  for (const n of ['FEBBOX_COOKIES', 'FEBBOX_COOKIE', 'FEBBOX_API_KEY', 'FEBBOX_JWT']) assert.ok(s.includes(n), `missing ${n}`);
});
await t('env ladder: Cinecat.js + Peckle.js ride the shared resolver (Task 350 supersession)', async () => {
  for (const f of ['src/source/Cinecat.js', 'src/source/Peckle.js']) {
    const s = readFileSync(`${ROOT}/${f}`, 'utf8');
    assert.ok(s.includes("from '../utils/febboxToken.cjs'"), `${f} must ride the shared resolver`);
  }
});
await t('manifest config array carries febbox_ui_token', async () => {
  const s = readFileSync(`${ROOT}/src/index.js`, 'utf8');
  assert.ok(s.includes("key: 'febbox_ui_token', type: 'text'"), 'manifest key missing');
});

// ── 4. Aether ssSend host fallback (showbox CF-403 → mbpapi JSON) ──
await t('ssSend host fallback: non-JSON host 0 falls through to host 1', async () => {
  const mod = await import(`${ROOT}/src/source/Aether.js`);
  const { Aether } = mod;
  const hostsHit = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    if (u.host === 'fembox.aether.cx' && u.pathname.startsWith('/info/')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ superstream: { id: 1, title: 'Dune' } }), json: async () => ({ superstream: { id: 1, title: 'Dune' } }) };
    }
    if (u.host.endsWith('shegu.net') && u.pathname.includes('api_client')) {
      hostsHit.push(u.host);
      if (u.host.startsWith('showbox')) return { ok: false, status: 403, text: async () => '<!DOCTYPE html>cf-challenge', json: async () => { throw new Error('html'); } };
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 1, data: { list: [{ path: 'https://usa7-as05.shegu.net/vip/x.mkv?KEY1=a', real_quality: '4k_hdr', size_str: '18GB', file_name: 'Dune.Part.Two.2024.2160p.mkv', lang: '' }] } }), json: async () => ({}) };
    }
    if (opts.headers && opts.headers.Range === 'bytes=0-64') return { ok: true, status: 206, headers: new Map() };
    return { ok: false, status: 404, text: async () => '{}', json: async () => ({}) };
  };
  try {
    const src = new Aether({
      // Task 319: the fem mapping-title guard resolves the requested title via
      // TMDB first (safeName) — this fetcher must answer the details call or
      // the never-empty fallback ('Aether') honest-skips the module leg.
      json: async (_ctx, url) => {
        const u = String(url);
        if (u.includes('/movie/693134')) return { title: 'Dune: Part Two', release_date: '2024-02-27' };
        return {};
      },
      text: async () => '',
    });
    const realLog = console.log; console.log = () => {};
    let cards = [];
    try {
      cards = await src.handleInternal(
        { hostUrl: 'http://localhost:1', addonConfig: { febboxUiToken: 'eyJ-tok' } },
        'movie',
        { id: '693134' },
      );
    } finally { console.log = realLog; }
    assert.ok(hostsHit.some(h => h.startsWith('showbox')), `should have tried host 0 (hit: ${hostsHit.join(',')})`);
    assert.ok(hostsHit.some(h => h.startsWith('mbpapi')), `should have fallen through to host 1 (hit: ${hostsHit.join(',')})`);
    assert.ok(cards.length >= 1, `expected cards from the mbpapi JSON, got ${cards.length}`);
  } finally { globalThis.fetch = realFetch; }
});

// ── 5. resolveSubtitleConfigFallback source pins (route-level e2e covers behavior) ──
await t('index.js: owner-wins sync marker + DEPLOY_CRED_KEYS present', async () => {
  const s = readFileSync(`${ROOT}/src/index.js`, 'utf8');
  assert.ok(s.includes("DEPLOY_CRED_KEYS = ['febbox_ui_token']"));
  assert.ok(s.includes('+owner-sync'), 'owner-sync marker missing');
  assert.ok(s.includes('!req.configSyncId\n    && typeof req.query.sync_id'), 'extended query-sync gate missing');
});
await t('index.js: /debug/source resolves addonConfig (rule 114d)', async () => {
  const s = readFileSync(`${ROOT}/src/index.js`, 'utf8');
  const dbg = s.slice(s.indexOf("app.get('/debug/source/:sourceId'"), s.indexOf("app.get('/debug/source/:sourceId'") + 4000);
  assert.ok(dbg.includes('resolveSubtitleConfigFallback'), 'debug/source lacks config resolution');
});

console.log(`\ntask318_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
