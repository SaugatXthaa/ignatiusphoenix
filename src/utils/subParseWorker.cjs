// src/utils/subParseWorker.cjs — Task 632: the subtitle PARSE pipeline runs
// here, OFF the addon's event loop.
//
// Production-measured class (2026-11-26, the "no any single subtitles"
// report): the materialize path (verify warm + route warming + the player's
// actual track fetch) decompressed gzipped downloads with gunzipSync (≤8MB),
// inflated ZIP packs with fflate unzipSync (≤16MB aggregate) and ran the
// full-text regex parse (normalizeToVtt, ≤8MB text) — ALL synchronously ON
// the event loop. On the 0.1-CPU Render tier each leg costs 0.5-6s and the
// route warming queues several back-to-back; the loop stalled up to 20.8s
// (measured: loopLag max10min 20801ms ×15 spikes during four sequential
// /subtitles rounds), which stretches EVERY timer in the process — the
// engine's own wave deadlines, the route race, keepalive pings — so subtitle
// answers expired their player windows and the picker shipped zero rows.
//
// The worker receives the RAW downloaded bytes and returns the sanitized VTT
// (or null = honest miss). Every bound is preserved byte-for-byte:
//   - gzip: maxOutputLength 8MB (the Task-201 gzip-bomb class)
//   - ZIP: the SAME fflate filter law — per-entry 8MB, aggregate 16MB
//   - HTML 404/502-page sniff (Task 317) before parse
//   - normalizeToVtt = the exact production converter
// Fail-open: any error → { vtt: null }; the parent falls back to the
// in-process sync path if this worker cannot run at all (worker_threads
// unavailable, spawn failure), and recycles a wedged worker on timeout.
//
// Task 644 — the VERIFY protocol (the same off-loop doctrine one layer up):
// the Task-643 CPU profile named the subtitle-candidate VERDICT GATE
// (contentFingerprint + detectLatinLanguage + detectSubLanguage) the post-642
// storm blocker — it ran ON the addon's main loop inside runOne's microtask
// chains during the sweep window. The probe path now sends its raw bytes
// here: { id, buf, verify: { langCode, langSet, stocked } } →
// { id, vtt: null, verdict, fingerprint, err }. The worker decodes the
// sample through subVerdict's ONE shared probeSampleOf() law (head 16KB +
// mid 16KB @30%, decodeSubtitleText-aware — byte-identical to the slicing
// runOne executed in-process through 1.9.463) and runs subVerdict's
// verdictForCandidate (with the stocked-language catalog enforced over the
// wire, the same law the parent's SUB_LANG_BY_CODE binding applied) +
// contentFingerprint. The response shape carries verdict+fingerprint with
// the VTT field (vtt is null on verify messages — a 64KB range probe ships
// no track; parse messages leave verdict/fingerprint null). A worker-layer
// error → { err }, which the parent turns into an HONEST INCONCLUSIVE
// verdict (never an in-process re-run of the math — the Task-632 doctrine).
// Task 647 — SLICE-BEFORE-POST: the Task-645 profile named the parent's
// marshal the residual storm owner (the FULL probe body crossed postMessage
// per candidate — multi-hundred-KB structured clones at storm concurrency).
// The parent now ships { id, head, mid, totalLen, verify } — the EXACT two
// ≤16KB slices the sample law reads, as copies. The sample is reconstructed
// through subVerdict's ONE shared probeSampleFromSlices() law (byte-identical
// to probeSampleOf over the full body — pinned); totalLen feeds only the
// fingerprint. The legacy { id, buf, verify } shape stays accepted (compat +
// the direct-worker test lanes).
const { parentPort } = require('worker_threads');
const { promisify } = require('util');
const zlib = require('zlib');
const gunzipP = promisify(zlib.gunzip);

let mod = null;        // the ESM subtitleText helpers, imported once at boot
let verdictMod = null; // Task 644: the subVerdict gate (census + fingerprint), same lazy import

async function ensureMods() {
  if (!mod) {
    mod = await import('./subtitleText.js');
  }
  if (!verdictMod) {
    verdictMod = await import('./subVerdict.js');
  }
}

// Task 644: verify one probe payload — decode the sample through the shared
// law, compose the verdict (stocked catalog enforced) and hash the
// fingerprint. Pure text/bytes work; any throw → honest err to the parent.
function verifyProbe(rawBuf, v) {
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
  const sample = verdictMod.probeSampleOf(buf);
  const verdict = verdictMod.verdictForCandidate(
    v.langCode,
    sample,
    Array.isArray(v.langSet) && v.langSet.length ? new Set(v.langSet) : null,
    Array.isArray(v.stocked) && v.stocked.length ? new Set(v.stocked) : null,
  );
  const fingerprint = verdictMod.contentFingerprint(sample, buf.length);
  return { verdict, fingerprint };
}

async function parsePayload(rawBuf) {
  let payload = rawBuf;
  // gzip payload (the measured Task-201 class — some provider downloads are
  // gzipped). Same maxOutputLength bound; a bomb throws → honest null.
  if (payload.length > 2 && payload[0] === 0x1f && payload[1] === 0x8b) {
    try {
      payload = await gunzipP(payload, { maxOutputLength: 8 * 1024 * 1024 });
    } catch {
      return null;
    }
  }
  // ZIP payloads (SubSource/SubDL downloads, Jimaku packs) — the SAME
  // extractSubtitleFromZip law (per-entry 8MB + aggregate 16MB filter),
  // fflate unzipSync INSIDE the worker = off the addon's event loop.
  if (payload.length > 4 && payload[0] === 0x50 && payload[1] === 0x4b) {
    const inner = await mod.extractSubtitleFromZip(Buffer.from(payload));
    if (!inner) return null;
    payload = Buffer.from(inner);
  }
  // Task 317: materialization-side HTML guard — a 200-wrapped error page
  // must never become a live track. Same regex, same 1024 sniff window.
  // Task 636: SAMI exemption (a SAMI file's own <HEAD>/<BODY> markup must
  // never read as an HTML error page — natsuki serves SAMI on .srt URLs).
  if (payload.length >= 64) {
    const sniff = payload.slice(0, 1024).toString('utf8').replace(/^\uFEFF/, '');
    if (!mod.looksLikeSami(sniff) && /(<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|@font-face|window\.location\s*=)/i.test(sniff)) return null;
  }
  const norm = mod.normalizeToVtt(payload);
  return norm ? norm.vtt : null;
}

parentPort.on('message', async (msg) => {
  if (!msg || typeof msg.id !== 'number') return;
  // Task 647: verify messages may carry the slice shape (head/mid/totalLen)
  // instead of a full buf — both shapes pass this guard.
  if (msg.buf == null && msg.head == null) {
    if (msg.verify) parentPort.postMessage({ id: msg.id, vtt: null, verdict: null, fingerprint: null, err: 'no bytes' });
    else parentPort.postMessage({ id: msg.id, vtt: null, err: 'no bytes' });
    return;
  }
  try {
    await ensureMods();
  } catch (e) {
    parentPort.postMessage({ id: msg.id, vtt: null, verdict: null, fingerprint: null, err: `import failed: ${String(e?.message || e).slice(0, 120)}` });
    return;
  }
  // Task 644: the verify protocol — verdict + fingerprint off the loop.
  if (msg.verify) {
    let verdict = null;
    let fingerprint = null;
    let err = null;
    try {
      if (msg.head != null) {
        // Task 647: slice-before-post shape — reconstruct the byte-identical
        // sample through the ONE shared law (no full-body clone ever crosses
        // the wire); totalLen feeds only the fingerprint's byte-length.
        const v = msg.verify;
        const sample = verdictMod.probeSampleFromSlices(msg.head, msg.mid);
        verdict = verdictMod.verdictForCandidate(
          v.langCode,
          sample,
          Array.isArray(v.langSet) && v.langSet.length ? new Set(v.langSet) : null,
          Array.isArray(v.stocked) && v.stocked.length ? new Set(v.stocked) : null,
        );
        fingerprint = verdictMod.contentFingerprint(sample, msg.totalLen);
      } else {
        ({ verdict, fingerprint } = verifyProbe(Buffer.from(msg.buf), msg.verify));
      }
    } catch (e) {
      err = String(e?.message || e).slice(0, 160);
    }
    parentPort.postMessage({ id: msg.id, vtt: null, verdict, fingerprint, err });
    return;
  }
  let vtt = null;
  let err = null;
  try {
    vtt = await parsePayload(Buffer.from(msg.buf));
  } catch (e) {
    err = String(e?.message || e).slice(0, 160);
  }
  parentPort.postMessage({ id: msg.id, vtt, err });
});
