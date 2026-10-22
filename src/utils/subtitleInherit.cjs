// src/utils/subtitleInherit.cjs — Task 285 r5: ACCOUNT-LEVEL SUBTITLE
// SETTINGS INHERIT FOR VERSION SNAPSHOTS.
//
// The user's contract: "make sure all api added, changed, subtitles and other
// every settings and options and saved are perfectly sync to uuid to our
// database server … works for all users main uuid account AND their all
// config versions."
//
// Version snapshots created BEFORE the subtitle-settings era (pre-Task-266)
// carry NONE of the sub_* fields. A version addon resolving such a snapshot
// served a subtitle-less config even though the ACCOUNT row held the API
// keys / languages / dual toggle (the exact "main account works, version
// addon shows no dual subs" class). The Subtitles tab is ACCOUNT-global (one
// tab, never per-version), so a snapshot that PREDATES the feature has no
// deliberate subtitle choice to protect: it inherits the account row's
// subtitle fields at every store-write path.
//
// Two-eras marker: buildConfig() stamps sub_era='account2' from r5 onward.
//   • snapshot WITHOUT sub_era AND without ANY sub_* field → pre-feature
//     snapshot → inherit the account's subtitle fields.
//   • snapshot WITH sub_era (new save) → absent sub_* fields are the user's
//     deliberate cleared state — never inherited.
//   • snapshot carrying sub_* fields already → its own bytes win (an old
//     snapshot the user saved subtitles INTO is respected verbatim).

const SUBTITLE_SYNC_FIELDS = [
  'subsource_api_key', 'subdl_api_key', 'wyzie_api_key', 'jimaku_api_key',
  'sub_langs_primary', 'sub_langs_secondary', 'sub_dual',
  'sub_types', 'sub_hi', 'sub_platform', 'subtitles_disabled',
  // Task 318: the febbox ui token is deployment-level (same class as the
  // subtitle API keys — the account row owns it, version snapshots inherit).
  'febbox_ui_token',
];

function subtitleFieldsPresent(cfg) {
  return !!cfg && typeof cfg === 'object' && SUBTITLE_SYNC_FIELDS.some((k) => cfg[k] !== undefined);
}

function withInheritedSubtitleSettings(versionCfg, accountCfg) {
  if (!versionCfg || typeof versionCfg !== 'object') return versionCfg;
  if (versionCfg.sub_era === 'account2') return versionCfg;            // new-era snapshot: absent = deliberate
  if (subtitleFieldsPresent(versionCfg)) return versionCfg;            // user saved subtitles into THIS snapshot
  if (!accountCfg || typeof accountCfg !== 'object' || !subtitleFieldsPresent(accountCfg)) return versionCfg;
  const merged = { ...versionCfg };
  for (const k of SUBTITLE_SYNC_FIELDS) {
    if (accountCfg[k] !== undefined) merged[k] = accountCfg[k];
  }
  return merged;
}

module.exports = { SUBTITLE_SYNC_FIELDS, subtitleFieldsPresent, withInheritedSubtitleSettings };
