// src/error/index.js

export class BlockedError extends Error {
  // Task 620: the empty super() family (Task 599 doctrine extended) — bare
  // `new Error()` messages logged `""` / bare "Error" in every catch-log,
  // measured on prod 1.9.422: the osub XML-RPC lane logged "osub LogIn fail: "
  // (empty) + "osub search fail: Error" while the fetcher had actually gotten
  // an HTTP status from api.opensubtitles.org on the Render egress — the
  // status lived ONLY in the HttpError instance fields, invisible to every
  // String(e.message) log. Real messages (host + status class) make every
  // existing catch-log diagnosable; .name semantics and the instance fields
  // are untouched (callers discriminate on e.status / e.reason / e.name —
  // grep-verified no message-shape matching on these classes).
  constructor(url, reason, headers = {}) {
    const host = safeHost(url);
    super(`blocked by upstream guard${host ? `: ${host}` : ''}${reason ? ` (${reason})` : ''}`);
    this.url = url; this.reason = reason; this.headers = headers;
    // Task 626 (additive): HTTP-status class so ftext-style final-answer laws
    // see a real answer (a guard verdict is final — never retried).
    this.status = 403;
  }
}
export class HttpError extends Error {
  constructor(url, status, statusText, headers = {}) {
    const host = safeHost(url);
    super(`HTTP ${status ?? '?'}${statusText ? ` ${statusText}` : ''}${host ? ` from ${host}` : ''}`);
    this.url = url; this.status = status; this.statusText = statusText; this.headers = headers;
  }
}
export class NotFoundError extends Error {
  // Task 620: callers pass real messages (tmdb.js 'TMDB API key not configured',
  // 'Could not get TMDB ID of …') — the caller's message WINS; the host-derived
  // one only fills the bare `new NotFoundError()` extractor runs.
  constructor(urlOrMessage) {
    const msg = typeof urlOrMessage === 'string' && urlOrMessage ? urlOrMessage : null;
    const host = msg ? '' : safeHost(urlOrMessage);
    super(msg || `not found (404 class)${host ? `: ${host}` : ''}`);
    if (urlOrMessage && typeof urlOrMessage !== 'string') this.url = urlOrMessage;
    // Task 626 (additive): real-HTTP-answer class — 404 is final in retry
    // ladders (the answer exists; a retry cannot change it).
    this.status = 404;
  }
}
export class TimeoutError extends Error {
  // Task 599: the empty super() logged bare "Error" everywhere (measured:
  // the subtitle engine's "natsuki fail: Error" line carried zero signal —
  // the request had TIMED OUT). A message with the host makes every existing
  // catch-log diagnosable; .name semantics are untouched (callers match on
  // e.name === 'TimeoutError' — unchanged, still the subclass identity).
  constructor(url) {
    const host = safeHost(url);
    super(`request timed out: ${host}`);
    this.url = url;
  }
}
export class TooManyRequestsError extends Error {
  constructor(url, retryAfter) {
    const host = safeHost(url);
    super(`HTTP 429 (too many requests)${host ? ` from ${host}` : ''}${retryAfter ? ` — retry after ${retryAfter}` : ''}`);
    this.url = url; this.retryAfter = retryAfter;
    // Task 626 (additive): real-HTTP-answer class — 429 is final in retry
    // ladders (an immediate retry is what caused the 429).
    this.status = 429;
  }
}
export class TooManyTimeoutsError extends Error {
  constructor(url) {
    const host = safeHost(url);
    super(`too many timeouts in window${host ? `: ${host}` : ''}`);
    this.url = url;
  }
}
function safeHost(url) {
  try { return typeof url === 'string' ? url : (url?.hostname || String(url || '')); } catch { return ''; }
}
