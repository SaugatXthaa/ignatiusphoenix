// src/utils/bounded-read.cjs
// Task 253 security-audit run-2 (confirmed medium: proxy-hls-buffering-OOM /
// subfix-gzip-bomb-unbounded-cache): got's responseType:'buffer' accumulates
// the whole (auto-decompressed) body INSIDE the library before any route-level
// cap can run — measured 65KB gzip → 67MB in-memory. Stream through a counting
// destroyer instead: bytes are counted in decompressed form (got streams
// inflate too) and the transfer is destroyed past `cap`, so memory is bounded
// by the cap, not by upstream goodwill. A wall-clock ceiling preserves the old
// request-timeout semantics of the buffered calls this replaces. Resolves
// got-response-shaped { statusCode, headers, body, url(final abs) } so call
// sites keep their existing body/headers handling and gain the final URL for
// the post-redirect egress check.
'use strict';

const PROXY_BUFFER_CAP = 12 * 1024 * 1024;

async function boundedGotBuffer(href, opts = {}, cap = PROXY_BUFFER_CAP) {
  const { gotScraping } = await import('got-scraping');
  const s = gotScraping.stream(href, { ...opts, isStream: true });
  const chunks = [];
  let total = 0;
  const wallMs = (opts.timeout?.request || 30000) + 5000;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { s.destroy(); } catch {}
      reject(Object.assign(new Error('EGRESS_PAYLOAD_TIMEOUT'), { code: 'EGRESS_PAYLOAD_TIMEOUT' }));
    }, wallMs);
    const finish = (fn, v) => { clearTimeout(timer); fn(v); };
    s.on('data', (c) => {
      total += c.length;
      if (total > cap) {
        try { s.destroy(); } catch {}
        finish(reject, Object.assign(new Error('EGRESS_PAYLOAD_TOO_LARGE'), { code: 'EGRESS_PAYLOAD_TOO_LARGE' }));
        return;
      }
      chunks.push(c);
    });
    s.on('error', (e) => finish(reject, e));
    s.on('end', () => finish(resolve, null));
  });
  const resp = s.response || {};
  return { statusCode: resp.statusCode, headers: resp.headers || {}, body: Buffer.concat(chunks), url: resp.url };
}

// r14 wave-2 (R14-11, run-10 leftover class): got TEXT-mode shape for the
// buffered gotScraping.get() call sites — identical counting-destroyer, body
// materialized as a utf8 string so {statusCode, headers, body, url} consumers
// swap 1:1 with zero body-use changes. Over-cap bodies are destroyed
// in-flight and reject with EGRESS_PAYLOAD_TOO_LARGE (boundedGotBuffer).
async function boundedGotText(href, opts = {}, cap = PROXY_BUFFER_CAP) {
  const r = await boundedGotBuffer(href, opts, cap);
  return { ...r, body: Buffer.isBuffer(r.body) ? r.body.toString('utf8') : String(r.body ?? '') };
}

// ──────────── Task 355 (run-14 wave 3, R14-13/14/15): fetch-Response readers ────────────
// The long-tail sweep found 74 fetch-Response call sites (.text()/.json()/
// .arrayBuffer()) reading WHOLE upstream bodies with no byte cap — the same
// library-buffers-everything-first class boundedGotBuffer documents (65KB
// gzip → 67MB in-memory, measured). These three mirror the got-side family
// for the plain-fetch side with THROW semantics: over-cap bodies are
// destroyed in-flight and reject with terminal EGRESS_PAYLOAD_TOO_LARGE, so
// every caller's existing catch treats the refusal exactly like any other
// fetch failure (the R14-11 doctrine). Under-cap reads are byte-identical to
// the methods they replace. A missing/null body resolves empty (a 204/HEAD
// has no body — that is success, not failure).
async function boundedReadResponse(res, cap) {
  if (!res || !res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > cap) {
        try { await reader.cancel(); } catch { }
        throw Object.assign(new Error('EGRESS_PAYLOAD_TOO_LARGE'), { code: 'EGRESS_PAYLOAD_TOO_LARGE' });
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e && e.code === 'EGRESS_PAYLOAD_TOO_LARGE') throw e;
    // Body-level failures (premature close, decode) propagate — the caller's
    // catch is the honest failure path, same as the unbounded methods threw.
    try { await reader.cancel(); } catch { }
    throw e;
  }
  return Buffer.concat(chunks);
}

async function boundedFetchBytes(res, cap = PROXY_BUFFER_CAP) {
  return boundedReadResponse(res, cap);
}

async function boundedFetchText(res, cap = PROXY_BUFFER_CAP) {
  const buf = await boundedReadResponse(res, cap);
  return buf.toString('utf8');
}

async function boundedFetchJson(res, cap = PROXY_BUFFER_CAP) {
  const buf = await boundedReadResponse(res, cap);
  return JSON.parse(buf.toString('utf8'));
}

module.exports = { boundedGotBuffer, boundedGotText, boundedFetchBytes, boundedFetchText, boundedFetchJson, PROXY_BUFFER_CAP };
