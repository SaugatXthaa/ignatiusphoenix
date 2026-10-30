// src/utils/aioformatter/object-filter.js
// VERBATIM port of AIOStreams packages/core/src/utils/object-filter.ts
// (Task 382 formatter engine replacement — same-to-same with the reference).

/**
 * All must hold: `key` (truthy), `key=a|b` (equals one), `key~a|b` (contains
 * one). Case-insensitive; a leading `!` negates. A list matches when any of
 * its entries does.
 *
 * A value may be `{section.property}`, which reads a list from the caller's
 * `resolve`. Without one, a reference contributes no values.
 */

const CONDITION = /^(!?)\s*([A-Za-z]+)\s*(?:([=~])(.*))?$/;
const REFERENCE =
  /^\{\s*([A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*)\s*\}$/;

export function compileObjectFilter(conditions) {
  const tests = conditions.map(compileCondition);
  return (object, resolve) => tests.every((test) => test(object, resolve));
}

/** Every `{section.property}` the conditions read, for validation. */
export function objectFilterReferences(conditions) {
  const found = new Set();
  for (const condition of conditions) {
    const match = CONDITION.exec(condition.trim());
    if (!match?.[4]) continue;
    for (const part of match[4].split('|')) {
      const reference = REFERENCE.exec(part.trim());
      if (reference) found.add(reference[1]);
    }
  }
  return [...found];
}

function compileCondition(condition) {
  const match = CONDITION.exec(condition.trim());
  if (!match) throw new Error(`invalid condition '${condition}'`);
  const [, bang, key, operator, rawValue] = match;
  const negate = bang === '!';

  if (!operator) {
    return (object) => !!(object ?? {})[key] !== negate;
  }

  const parts = rawValue.split('|').map((value) => value.trim());
  const references = parts
    .map((part) => REFERENCE.exec(part)?.[1])
    .filter((path) => path !== undefined);
  const literals = parts
    .filter((part) => !REFERENCE.test(part))
    .map((value) => value.toLowerCase())
    .filter(Boolean);

  const test =
    operator === '='
      ? (values, actual) => values.includes(actual)
      : (values, actual) =>
          values.some((value) => actual.includes(value));

  return (object, resolve) => {
    const values = references.length
      ? [
          ...literals,
          ...references.flatMap((path) =>
            (resolve?.(path) ?? []).map((value) => value.toLowerCase())
          ),
        ]
      : literals;
    const actual = (object ?? {})[key];
    const entries = Array.isArray(actual) ? actual : [actual];
    return (
      entries.some(
        (entry) => entry != null && test(values, String(entry).toLowerCase())
      ) !== negate
    );
  };
}
