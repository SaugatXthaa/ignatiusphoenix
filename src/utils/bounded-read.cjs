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

module.exports = { boundedGotBuffer, boundedGotText, PROXY_BUFFER_CAP };
