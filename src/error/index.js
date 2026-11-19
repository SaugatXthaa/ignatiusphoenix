// src/error/index.js

export class BlockedError extends Error {
  constructor(url, reason, headers = {}) { super(); this.url = url; this.reason = reason; this.headers = headers; }
}
export class HttpError extends Error {
  constructor(url, status, statusText, headers = {}) { super(); this.url = url; this.status = status; this.statusText = statusText; this.headers = headers; }
}
export class NotFoundError extends Error {}
export class TimeoutError extends Error {
  // Task 599: the empty super() logged bare "Error" everywhere (measured:
  // the subtitle engine's "natsuki fail: Error" line carried zero signal —
  // the request had TIMED OUT). A message with the host makes every existing
  // catch-log diagnosable; .name semantics are untouched (callers match on
  // e.name === 'TimeoutError' — unchanged, still the subclass identity).
  constructor(url) {
    const host = (() => { try { return typeof url === 'string' ? url : (url?.hostname || String(url || '')); } catch { return ''; } })();
    super(`request timed out: ${host}`);
    this.url = url;
  }
}
export class TooManyRequestsError extends Error {
  constructor(url, retryAfter) { super(); this.url = url; this.retryAfter = retryAfter; }
}
export class TooManyTimeoutsError extends Error {
  constructor(url) { super(); this.url = url; }
}
