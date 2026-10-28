// src/utils/aioformatter/index.js
// Task 382: public surface of the REAL AIOStreams formatter engine (ported
// same-to-same) + the PhoeniX data adapter. This module is the ONLY formatter
// the addon ships — server routes, the resolver and the browser bundle all
// import from here.

export { BaseFormatter } from './base.js';
export { CustomFormatter } from './custom.js';
export {
  BUILTIN_FORMATTER_DEFINITIONS,
} from './definitions.js';
export {
  formatBytes,
  formatSmartBytes,
  formatBitrate,
  formatSmartBitrate,
  formatDuration,
  formatDurationPattern,
  formatDatePattern,
  formatHours,
  makeSmall,
  normaliseDuration,
} from './format-utils.js';
export { FIELD_REGISTRY, canonicaliseField, suggestField, nearestName } from './engine/fields.js';
export {
  allModifierNames,
  stringModifierNames,
  numberModifierNames,
  arrayModifierNames,
  booleanModifierNames,
  conditionalModifierNames,
  prefixOperators,
} from './engine/modifiers.js';
export { comparatorNames } from './engine/comparators.js';
export { parseTemplate, validateTemplate, tokenize } from './engine/parser.js';
export { collectFieldReferences } from './engine/references.js';
export { SERVICE_DETAILS } from './base.js';
export {
  toParsedStream,
  toFormatterContext,
  toUserData,
  createCustomFormatter,
} from './adapter.js';
export { LANGUAGES as LANGUAGE_LIST, FULL_LANGUAGE_MAPPING } from './language-list.js';

import { CustomFormatter } from './custom.js';
import { toParsedStream, toFormatterContext, toUserData } from './adapter.js';

/**
 * Convenience wrapper used by the preview endpoint and the resolver:
 * format one card with a template pair. Errors propagate (the reference
 * renders error markers inline via the engine; a thrown format means the
 * caller's own fallback applies — the same contract as the reference's
 * stream pipeline).
 */
export function formatCard({
  nameTemplate,
  descriptionTemplate,
  meta,
  addonName,
  addon,
  service,
  config,
  user,
  metadata,
  requestType,
  requestId,
  requestSeason,
  requestEpisode,
  url,
  serverIdentity,
}) {
  const userData = toUserData({ user, config, addonName });
  const ctx = toFormatterContext(metadata, {
    userData,
    addonName,
    requestType,
    requestId,
    requestSeason,
    requestEpisode,
    user,
    maxRegexScore: meta?.maxRegexScore,
    maxSeScore: meta?.maxSeScore,
  });
  const formatter = new CustomFormatter(nameTemplate ?? '', descriptionTemplate ?? '', ctx);
  const parsedStream = toParsedStream(meta, {
    url,
    addonName,
    addon,
    service,
    config,
    user,
    serverIdentity,
  });
  return formatter.format(parsedStream);
}
