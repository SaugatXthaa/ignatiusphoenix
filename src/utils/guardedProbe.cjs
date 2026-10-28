// src/utils/guardedProbe.cjs
// Task 337 (run-10, confirmed medium scraper-content-fetch-rungs-egress-policy-parity):
// ONE shared guarded-probe helper for the scraper-content fetch rungs — the
// rungs where UPSTREAM-RESOLVED content (not the client request) chooses the
// URL. Run-10's loopback fixture (T1-T8) showed these rungs fetching private
// targets while the relay rungs' Fetcher refused the identical URL
// (EGRESS_PRIVATE); the parity bar is playtimeResolve.resolvePixelChainLite
// (entry isPublicHttpUrl + assertPublicDns at every hop).
// Every consumer gets the identical four-step policy chain, without touching
// playback transports:
//   1. entry URL policy — http(s) + public hostname (isPublicHttpUrl)
//   2. entry DNS        — resolve-and-refuse (assertPublicDns; only a POSITIVE
//      private resolution throws, ENOTFOUND propagates as a normal probe error)
//   3. connect time     — guardedDispatcher() (Task 335): validates EVERY
//      resolution on EVERY hop; undici re-connects per followed redirect hop,
//      so redirect:'follow' rungs get per-hop connect-time validation for free
//   4. final hop        — assertPublicFinalHop (final URL name + DNS re-check;
//      a no-op on redirect:'manual' 3xx responses whose res.url is the already-
//      validated request URL)
// Kill-switch: EGRESS_CONNECT_GUARD=0 disables ONLY step 3 (same semantics as
// Task 335) — the name/DNS policy steps stay armed.
// Consumers (run-10 medium + hardening): HubCloud.probeSeekSupport /
// validateStreamUrl / resolvePixelChain, nuvioHelpers.filterDeadStreams /
// hlsProbePlaylist / ls-liveness segment rung, movieshunt_v2 fetchText
// fallback + resolvePixelChain, Aether.validateShegu (carries the febbox
// Cookie — refusal must not leak it anywhere), UnlimPlay._isHls (+ the
// uncapped res.text hardening note via boundedProbeText), streamGate.fetchWithTimeout,
// seekGate.probe.
// Task 338 (run-11 fix sweep) consumers: VidSrcMe fetchText/decryptStreamUrls
// transport + mint/ship-probe rungs, IMDBPlay gotGet manual redirect walk +
// fetchToken + ship-probe + wasm transport, cinecat engine probePlayable +
// the gated engine-fetcher boundary (both slots), EmbedResolver embed-page
// fetch (guardedProbeFetch + boundedProbeText FETCHER_BODY_CAP parity).
'use strict';

// Task 338: assertPublicDns re-exported for boundary consumers that gate
// EXTERNAL transports (cinecat engine fetcher gate) on the helper's policy.
const { isPublicHttpUrl, assertPublicDns, assertPublicFinalHop, assertPublicFinalHopUrl, guardedDispatcher } = require('./egress-guard.cjs');

let probeDispatcherPromise = null;
function probeDispatcher() {
  if (!probeDispatcherPromise) probeDispatcherPromise = guardedDispatcher();
  return probeDispatcherPromise;
}

// Name-policy entry check (SYNC): parse + http(s) + public hostname.
// Throws err.code = 'EGRESS_PRIVATE' — callers map refusals to their own
// fail-closed verdict (card dropped / probe dead), never to "keep".
function assertPublicProbeEntry(url) {
  let parsed;
  try { parsed = new URL(String(url)); } catch {
    const e = new Error('probe url unparseable');
    e.code = 'EGRESS_PRIVATE';
    throw e;
  }
  if (!isPublicHttpUrl(parsed)) {
    const e = new Error(`probe url refused: ${String(parsed.hostname).slice(0, 80)}`);
    e.code = 'EGRESS_PRIVATE';
    e.hostname = String(parsed.hostname).slice(0, 80);
    throw e;
  }
  return parsed;
}

// VALUE check for URLs ADOPTED FROM UPSTREAM BODIES (dl.php?link= returns,
// redirect Locations, playlist children) before they are returned to callers
// or fetched: a non-public http(s) URL throws EGRESS_PRIVATE.
function assertPublicProbeUrl(u) {
  const parsed = assertPublicProbeEntry(u);
  return parsed.href;
}

// Per-hop check for MANUAL redirect walks on transports that cannot take the
// undici dispatcher (got-scraping rungs — the Task-335 no-playback-transport
// doctrine): name policy + resolve-and-refuse DNS BEFORE each hop. This is
// the exact resolvePixelChainLite parity shape.
async function assertPublicProbeHop(url) {
  const parsed = assertPublicProbeEntry(url);
  await assertPublicDns(parsed.hostname);
  return parsed;
}

// The shared guarded probe fetch. Body is NOT read here — callers keep their
// own bounded readers / immediate cancels (Task 41 OOM doctrine) exactly as
// before. init passes through untouched (headers, method, signal, redirect…).
async function guardedProbeFetch(url, init = {}) {
  const parsed = assertPublicProbeEntry(url);
  await assertPublicDns(parsed.hostname); // may throw EGRESS_PRIVATE
  const dispatcher = await probeDispatcher();
  let res;
  if (dispatcher) {
    const { fetch: undiciFetch } = await import('undici');
    res = await undiciFetch(parsed.href, { ...init, dispatcher });
  } else {
    res = await fetch(parsed.href, init);
  }
  assertPublicFinalHop(res); // throws EGRESS_PRIVATE when the final URL is private
  return res;
}

// Bounded BYTES replacement for the uncapped `res.arrayBuffer()` class
// (run-11 finding ⑦ hardening: the vidsrc wasm transport read the ENTIRE body
// before its 5MB length check — a hostile wasm_url could stream gigabytes into
// memory inside the pre-cap window). Reads at most maxBytes; returns null when
// the body exceeds the cap (fail-closed — the caller refuses) or on any read
// error. The honest wasm module for this protocol is ~10¹-10² KB.
async function boundedProbeBytes(res, maxBytes = 5 * 1024 * 1024) {
  try {
    if (!res || !res.body) return null;
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      if (got > maxBytes) { try { await reader.cancel(); } catch { } return null; }
    }
    try { await reader.cancel(); } catch { }
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

// Bounded text replacement for the uncapped `res.text()` class (run-10
// hardening note: UnlimPlay._isHls). Reads at most maxBytes, cancels the
// body either way, returns ''. Never throws for body/encoding reasons —
// the caller's verdict logic treats '' as "no magic found" exactly like the
// old capped readers elsewhere in the codebase.
async function boundedProbeText(res, maxBytes = 1024 * 1024) {
  try {
    if (!res || !res.body) return '';
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    while (got < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      if (got >= maxBytes) break;
    }
    try { await reader.cancel(); } catch { }
    return Buffer.concat(chunks).subarray(0, maxBytes).toString('utf8');
  } catch {
    return '';
  }
}

// Task 390: re-export the string-form final-hop policy — the got-tier wave
// imports it from this module (the rung-facing helper surface); it lives in
// egress-guard.cjs (required above). One surface, no drift: both names
// resolve to the SAME function object.

module.exports = { assertPublicProbeEntry, assertPublicProbeUrl, assertPublicProbeHop, guardedProbeFetch, boundedProbeText, boundedProbeBytes, isPublicHttpUrl, assertPublicDns, assertPublicFinalHop, assertPublicFinalHopUrl, guardedDispatcher };
