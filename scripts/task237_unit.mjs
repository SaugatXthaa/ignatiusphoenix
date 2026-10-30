// Task 237 unit — Import/Export Configuration + Danger Zone (aiometadata-parity).
// Structural contract: bundle markers, export shape machinery, API-key field
// classification, import guards, arm-gate interactions, server routes and
// store/configSync deletion plumbing.
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };

const js = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const srv = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const store = readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
const sync = readFileSync(new URL('../src/utils/configSync.cjs', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

// ── bundle plumbing ──
t(/configure\.js\?v=\d+/.test(html), 'html references a versioned bundle');

// ── client: export machinery ──
t(js.includes('function exportConfigurationFile'), 'exportConfigurationFile exists');
t(js.includes('version: addonVersion || "unknown"'), 'export stamps the addon version');
t(js.includes('exportedAt: new Date().toISOString()'), 'export stamps exportedAt');
t(js.includes('apiKeysExcluded: impexExcludeApiKeys'), 'export metadata carries apiKeysExcluded');
t(js.includes('`phoenix-config-${stamp}.json`'), 'export file name is phoenix-config-<date>.json');
t(js.includes('delete base.sync_id'), 'export strips sync_id (identity never rides the file)');
t(js.includes('impexExcludeApiKeys && isApiKeyField(k)'), 'export honors the exclude switch per field');

// ── client: API-key field classification ──
t(js.includes('"tmdb_api_key", "gemini_api_key", "tvdb_api_key"'), 'known API-key field names ship');
t(/\/_api_\?key\$\/\.test\(k\)/.test(js), 'generic *_api_key suffix classifies as API key');
t(/\/_token\(_id\)\?\$\/\.test\(k\)/.test(js), 'token/token-id suffixes classify as API keys');
t(js.includes('importedApiKeysRef'), 'imported API-key fields are stashed for round-trip exports');

// ── client: import machinery ──
t(js.includes('function importConfigurationData'), 'importConfigurationData core exists');
t(js.includes('function importConfigurationFile'), 'file import exists');
t(js.includes('function importConfigurationFromUrl'), 'URL import exists');
// r32 reshaped the URL-import flow (readJsonTarget ladder + stremio bridge);
// re-pinned version-agnostically (r21 housekeeping rule) to the CURRENT
// contract: both fallback faces ride readJsonTarget(`/api/proxy-config?url=…`)
// after the direct fetch dies with TypeError (CORS) — the SSRF-guarded
// server proxy stays the second rung on BOTH the stremio bridge and the
// generic path.
t((js.match(/readJsonTarget\(`\/api\/proxy-config\?url=\$\{encodeURIComponent\(/g) || []).length === 2,
  'URL import falls back to the SSRF-guarded server proxy on BOTH faces (stremio bridge + generic)');
t(/instanceof TypeError\)\) throw error;\s*\n\s*data = await readJsonTarget\(`\/api\/proxy-config/.test(js),
  'the proxy rung is the TypeError-ladder fallback of the direct fetch (CORS-refused → server proxy)');
t(js.includes('applyServerConfig(config, { libraries: true })'), 'import applies settings AND libraries');
t(js.includes('setSavedBaseline(null); // nothing was saved'), 'import leaves the Sync card honestly dirty (no fake baseline)');
t(js.includes('setVersionFollowArmed(false);'), 'import disarms the version-follow (Task 236 gate)');
t(js.includes('File was exported from v${fileVersion}'), 'version mismatch warns (non-blocking)');

// ── client: Danger Zone ──
t(js.includes('function requestResetConfiguration') && js.includes('function confirmResetConfiguration'), 'reset open/confirm pair exists');
t(js.includes('function requestDeleteAccount') && js.includes('function confirmDeleteAccountFinal'), 'delete open/confirm pair exists');
t(js.includes('accountRef.current?.uuid ? h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", padding: "10px 12px", borderRadius: "10px", border: "1px solid color-mix(in srgb, var(--danger) 45%, var(--line))"'), 'delete row renders ONLY for signed-in users');
t(js.includes('resetConfirmOpen ? h("div", { className: "install-modal-backdrop"'), 'reset confirm modal exists');
t(js.includes('deletePwOpen ? h("div", { className: "install-modal-backdrop"'), 'delete password modal exists');
t(js.includes('deleteFinalOpen ? h("div", { className: "install-modal-backdrop"'), 'delete final warning modal exists');
t(js.includes('"Delete all data"'), 'final warning carries the explicit delete-all-data action');
t(js.includes('CANNOT be undone'), 'final warning says cannot-be-undone');
t(js.includes('localStorage.removeItem(LS.savedAccounts)'), 'deleted uuid clears the browser saved-accounts registry (r18+ design: the registry has no reader — removal is whole-key, not a filter)');
t(js.includes('accountSignOut();'), 'delete signs the page out on success');
// Task 216: proceed FIRST, cancel LAST in all three modals
for (const [open, proceed] of [['resetConfirmOpen ? h("div"', '"Reset to defaults"'], ['deletePwOpen ? h("div"', '"Confirm password"'], ['deleteFinalOpen ? h("div"', '"Delete all data"']]) {
  const iOpen = js.indexOf(open);
  const iProceed = js.indexOf(proceed, iOpen);
  const iCancel = js.indexOf('"Cancel"', iProceed);
  t(iOpen >= 0 && iProceed > iOpen && iCancel > iProceed, `proceed-before-cancel order (${open.slice(0, 24)}…)`);
}
// Red warning styling on the Danger Zone
t(js.includes('"Danger Zone"'), 'Danger Zone section exists');
t(/section-title", style: \{ color: "var\(--danger\)" \} \}, h\(AlertTriangleIcon/.test(js), 'Danger Zone title is red');
t(js.includes('Permanently delete account'), 'permanently-delete row exists');
t(js.includes('Reset to defaults'), 'reset row exists');

// ── client: section placement — Import & Export ABOVE Session in the Account tab ──
const accountIdx = js.indexOf('activeTab === "account" ? h("div", null,');
const impexIdx = js.indexOf('"Import & Export"', accountIdx);
const dangerIdx = js.indexOf('"Danger Zone"', accountIdx);
const sessionIdx = js.indexOf('"Session"', accountIdx);
t(accountIdx >= 0 && impexIdx > accountIdx && dangerIdx > impexIdx && sessionIdx > dangerIdx,
  'Account tab order: Import & Export → Danger Zone → Session (Import & Export above Session)');

// ── server: delete-user route ──
t(srv.includes("app.delete('/api/config/delete-user/:userUUID'"), 'DELETE /api/config/delete-user route exists');
t(srv.includes('if (!verified) return res.status(404).json({ error: \'User not found\' });'), 'wrong/unknown uuid → 404 (never deletes)');
t(srv.includes("userStore.deleteUserByUuid(userUUID);"), 'route calls the store deletion');
t(srv.includes('sidsToPurge'), 'route purges the account sid AND every version sid');
t(srv.includes('if (!isTrusted && ACCOUNT_ADDON_PASSWORD_SET)'), 'addon-password gate follows the untrusted rule');

// ── server: proxy fallback ──
t(srv.includes("app.get('/api/proxy-config'"), 'GET /api/proxy-config exists');
t(srv.includes("isPrivateHost(target.hostname)"), 'proxy blocks private hosts');
t(srv.includes("new AbortController()"), 'proxy times out (AbortController)');
t(srv.includes('2 * 1024 * 1024'), 'proxy caps the body at 2MB');
t(srv.includes("redirect: 'manual'"), 'proxy follows redirects manually (re-guarded)');

// ── store + configSync plumbing ──
t(store.includes('async function deleteUserByUuid'), 'userStore.deleteUserByUuid exists');
t(store.includes('DELETE FROM user_configs WHERE user_uuid = $1'), 'deletes the account row');
t(store.includes('DELETE FROM trusted_uuids WHERE user_uuid = $1'), 'deletes the trust grant');
t(store.includes('DELETE FROM install_hints WHERE user_uuid = $1'), 'deletes the install hints');
t(store.includes('DELETE FROM users WHERE uuid = $1'), 'belt+braces users-table delete');
t(store.includes('deleteUserByUuid,'), 'deleteUserByUuid is exported');
t(sync.includes('function deleteConfig'), 'configSync.deleteConfig exists');
t(sync.includes('deleteConfig,'), 'deleteConfig is exported');
t(sync.includes('lastWriteAt.delete(id);'), 'deleteConfig drops the write-age stamp');

console.log(`task237_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
