// src/utils/aioformatter/engine/sentinels.js
// VERBATIM port of AIOStreams packages/core/src/formatters/engine/sentinels.ts
// (Task 382 formatter engine replacement — same-to-same with the reference).

/**
 * Layout directives travel through a render as control characters so that only
 * the template can emit them. Rendered values are stripped of them on the way
 * in, which stops a filename from deleting a line of output.
 */

export const NEW_LINE_SENTINEL = '\u0011';
export const REMOVE_LINE_SENTINEL = '\u0012';

const SENTINEL_PATTERN = /[\u0011\u0012]/g;

export function hasSentinel(text) {
  return (
    text.includes(NEW_LINE_SENTINEL) || text.includes(REMOVE_LINE_SENTINEL)
  );
}

/** Applied where data enters a render, never to finished output. */
export function sanitise(text) {
  return hasSentinel(text) ? text.replace(SENTINEL_PATTERN, '') : text;
}

/** Directives written inside a modifier argument, e.g. `join('{tools.newLine}- ')`. */
export function substituteTools(text) {
  return text
    .replaceAll('{tools.newLine}', NEW_LINE_SENTINEL)
    .replaceAll('{tools.removeLine}', REMOVE_LINE_SENTINEL);
}
