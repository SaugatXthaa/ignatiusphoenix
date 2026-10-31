// public/subWipeGuard.js — Task 423: the subtitle wipe-guard predicate.
//
// WHY THIS EXISTS: a dashboard save is a FULL-CONFIG overwrite. A fresh-booted
// editor (r30 — the browser keeps no configuration, the Subtitles tab boots
// to factory defaults) that saves an unrelated change (a source toggle, a
// theme) used to silently erase the account's saved subtitle settings. After
// the wipe the unsaved-changes banner correctly stays hidden (screen
// defaults == wiped row), so the loss was INVISIBLE — the user's
// 2026-11-01 report ("i have got both english and Korean … still dual
// subtitles is not working and showing for any primary or secondary
// languages") measured exactly that on prod: the account row carried ZERO
// sub_* keys while the operator believed en+ko+dual were configured.
//
// The predicate is LOSS-DIRECTION-ONLY: a deliberate language edit
// (ko → ar), a gain (adding a secondary language), or a fresh account with
// no saved copy never fire. Kept as a dependency-free pure module so the
// battery can exercise the exact shipped logic (task266_unit_subtitles).

export function subWipeKind(saved, screen) {
  if (!saved || !screen) return null;
  const savedKeys = (saved.keys || 0) > 0;
  const savedSecondary = Array.isArray(saved.secondary) && saved.secondary.length > 0;
  const savedDual = !!saved.dual;
  const savedPrimary = Array.isArray(saved.primary) ? saved.primary : [];
  const savedPrimaryNonDefault = savedPrimary.length > 0
    && !(savedPrimary.length === 1 && savedPrimary[0] === "en");
  if (savedKeys && (screen.keys || 0) === 0) return "keys";
  if (savedSecondary && (!Array.isArray(screen.secondary) || screen.secondary.length === 0)) return "secondary";
  if (savedDual && !screen.dual) return "dual";
  if (savedPrimaryNonDefault && !(screen.primary || []).some((c) => c !== "en")) return "primary";
  return null;
}
