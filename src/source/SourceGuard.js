// src/source/SourceGuard.js
// Task 637 (user: "fix all the sources and configured addon to respect
// configured timeouts ... all of our sources and future adding sources to
// follow and respect the configured timeout in configuration ui").
//
// EVERY adapter wraps its own scrape chain in a small internal race
// (Promise.race([work, timer(null)])) as a wedged-chain backstop. Those
// timers were FIXED numbers from the pre-Task-299 era, when the per-source
// race was the flat 35s original cap — but the resolver's authoritative
// per-source cap has been the CONFIGURED ceiling since Task 299/616
// (max(35s, maxTimeoutSec × 1000)). A fixed inner timer BELOW that ceiling
// destroys a slow-but-successful chain the user explicitly paid for:
// measured on prod 1.9.453 (STEPS tt14413964), vidlink2's API answered in
// ~25.3s and the adapter's fixed 25s race fired null 0.3s BEFORE completion —
// the 3 direct streams were discarded (count 0); the warm re-probe returned
// the same 3 cards in 1.2s. Same shape possible fleet-wide.
//
// THE LAW: an adapter's inner guard may never be TIGHTER than the resolver's
// configured per-source ceiling. With no configured install (legacy / no
// max_timeout key) the fixed number stands — zero behavior change. With a
// configured install the guard widens to at least the resolver's own
// per-source cap, so the inner race becomes a pure backstop and the user's
// configured Load timeout is the only real cutoff.
//
// Future sources: import this helper for ANY internal race guard — never a
// bare fixed timer (the configured timeout is the contract).
export function adapterGuardMs(ctx, fixedMs) {
  const t = ctx?.addonConfig?.maxTimeoutSec;
  if (t == null) return fixedMs;
  return Math.max(fixedMs, Math.max(35_000, Math.round(t) * 1000));
}
