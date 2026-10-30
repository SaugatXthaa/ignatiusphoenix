// src/utils/formatterBundleEntry.js — Task 374/382: the browser entry for
// public/formatter-engine.js (built by scripts/build_formatter_bundle.sh).
// Task 382: it ships the REAL AIOStreams engine (src/utils/aioformatter —
// ported byte-identically from Viren070/AIOStreams, differential-proven by
// scripts/task382_differential.mjs) plus the shared adapter the server runs,
// so the Formatter Editor/Preview render LOCALLY in ~1ms and show EXACTLY
// what real cards render — one engine, one adapter, no drift.
import { formatCard, validateTemplate, FIELD_REGISTRY, BUILTIN_FORMATTER_DEFINITIONS, allModifierNames, prefixOperators, comparatorNames } from './aioformatter/index.js';
import { buildNativeName, buildNativeTitle } from './nativeCardBuilders.js';
import { FORMATTER_DEFAULTS, FORMATTER_SAMPLES, tidyPreviewText, normalisePreviewSample } from './formatterPreviewShared.cjs';
import { isLegacyDefaultFormatterPair } from './cardFormatHelpers.cjs';

// byte-mirror of the endpoint's nativeText() (src/index.js formatter-preview)
const nativeText = (sample) => {
  const urlResult = {
    url: new URL(sample.url || 'https://card.example/stream'),
    format: sample.meta?.format === 'hls' ? 'hls' : sample.meta?.format === 'mp4' ? 'mp4' : 'unknown',
    isExternal: false,
    label: sample.label,
    meta: sample.meta,
  };
  return { name: buildNativeName(urlResult), title: buildNativeTitle(urlResult) };
};

// byte-mirror of the endpoint's template path — the REAL engine through the
// SAME adapter the resolver runs.
const renderSample = (sample, nameTemplate, descriptionTemplate) => {
  let streamText = sample.stream || { name: '', title: '' };
  try {
    const formatted = formatCard({
      nameTemplate,
      descriptionTemplate,
      meta: sample.meta,
      addonName: sample.addonName || 'PhoeniX',
      url: sample.url,
      requestType: sample.requestType,
      requestId: sample.requestId,
      service: sample.service,
      addon: sample.addon,
      metadata: sample.metadata,
      user: sample.user,
    });
    return { label: sample.label, name: tidyPreviewText(formatted.name), description: tidyPreviewText(formatted.description), error: null };
  } catch (e) {
    return { label: sample.label, name: streamText.name, description: streamText.title, error: String(e?.message || e) };
  }
};

// byte-mirror of the endpoint's empty-template path (the Default preset =
// the native pre-UI look rendered through the REAL builders).
const renderNativeSamples = (samples) => ({
  ok: true,
  samples: samples.map((sample) => {
    try {
      const native = nativeText(sample);
      return { label: sample.label, name: native.name, description: native.title, error: null };
    } catch {
      return { label: sample.label, name: sample.stream?.name || '', description: sample.stream?.title || '', error: null };
    }
  }),
  defaults: FORMATTER_DEFAULTS,
});

// byte-mirror of the endpoint's full flow: normalise the posted samples with
// the SAME shared normaliser (string caps, type coercion, the bitrate
// fallback derived from size+duration), fall back to the editor set when the
// caller posts nothing usable, then render — native path for empty templates.
const renderTemplates = (nameTemplate, descriptionTemplate, samples) => {
  // Task 375 (hunt P3): mirror the endpoint's typeof gate — non-string
  // templates render the native card there; the entry used to String() them.
  nameTemplate = typeof nameTemplate === 'string' ? nameTemplate : '';
  descriptionTemplate = typeof descriptionTemplate === 'string' ? descriptionTemplate : '';
  let source = FORMATTER_SAMPLES;
  if (Array.isArray(samples)) {
    const cleaned = samples.slice(0, 8).map(normalisePreviewSample).filter(Boolean);
    if (cleaned.length) source = cleaned;
  }
  if ((!String(nameTemplate || '').trim() && !String(descriptionTemplate || '').trim())
    || isLegacyDefaultFormatterPair(nameTemplate, descriptionTemplate)) {
    // Task 382: empty = the Default state (native cards); the old engine's
    // pass-through pair migrates to the same native path — the REAL engine
    // would render its PhoeniX-only tokens as {invalid_expression(...)}
    // markers, and Default must never look broken.
    return renderNativeSamples(source);
  }
  return { ok: true, samples: source.map((s) => renderSample(s, nameTemplate, descriptionTemplate)), defaults: FORMATTER_DEFAULTS };
};

export { normalisePreviewSample, formatCard, renderSample, renderNativeSamples, renderTemplates, FORMATTER_DEFAULTS, FORMATTER_SAMPLES, tidyPreviewText, buildNativeName, buildNativeTitle, nativeText, validateTemplate, FIELD_REGISTRY, BUILTIN_FORMATTER_DEFINITIONS, allModifierNames, prefixOperators, comparatorNames };
