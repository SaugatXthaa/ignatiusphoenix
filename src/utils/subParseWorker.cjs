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
const { parentPort } = require('worker_threads');
const { promisify } = require('util');
const zlib = require('zlib');
const gunzipP = promisify(zlib.gunzip);

let mod = null; // the ESM subtitleText helpers, imported once at boot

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
  if (msg.buf == null) {
    parentPort.postMessage({ id: msg.id, vtt: null, err: 'no bytes' });
    return;
  }
  if (!mod) {
    try {
      mod = await import('./subtitleText.js');
    } catch (e) {
      parentPort.postMessage({ id: msg.id, vtt: null, err: `import failed: ${String(e?.message || e).slice(0, 120)}` });
      return;
    }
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
