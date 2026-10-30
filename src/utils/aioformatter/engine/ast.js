// src/utils/aioformatter/engine/ast.js
// VERBATIM port of AIOStreams packages/core/src/formatters/engine/ast.ts
// (Task 382 formatter engine replacement — same-to-same with the reference).

/**
 * Template AST.
 *
 * `RawText` is a node rather than an error path because unparseable spans are
 * still rendered, verbatim, into output the user sees.
 */

/**
 * Document offsets set by `parseTemplate`, always in document coordinates
 * (group children are re-based, see `offsetNodes`). Optional so the render path,
 * which never reads them, is unaffected.
 */

/**
 * `{? ... ?}` renders only when every field inside it is present, so a prefix
 * and its value disappear together.
 */

/** `{tools.newLine}` / `{tools.removeLine}`: layout directives, not values. */

/** `{ operand (::comparator:: operand)* (["true"||"false"])? }` */

export function rawText(text) {
  return { kind: 'raw', text };
}
