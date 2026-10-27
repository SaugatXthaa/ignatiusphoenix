// src/utils/formatterBundleEntry.js — Task 374: the browser entry for
// public/formatter-engine.js (built by scripts/build_formatter_bundle.sh).
// It ships the SAME engine the resolver runs (utils/formatter.cjs) plus the
// extracted native card builders and the editor sample set, so the Formatter
// Editor/Preview render INSTANTLY client-side instead of waiting on a
// /api/formatter-preview round-trip (the "Rendering preview..." lag +
// stale scenario card on mobile). renderSample/renderNativeSamples are a
// byte-mirror of the endpoint's two paths — task374 fixtures prove
// bundle === server byte-for-byte so a wrong format is impossible.
import { formatStream, cleanReleaseTitle, formatSmartBitrate, FIELDS } from './formatter.cjs';
import { buildNativeName, buildNativeTitle } from './nativeCardBuilders.js';
import { FORMATTER_DEFAULTS, FORMATTER_SAMPLES, tidyPreviewText, normalisePreviewSample } from './formatterPreviewShared.cjs';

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

// byte-mirror of the endpoint's template path (inlineErrors:true included —
// engine error markers render INLINE so a broken token is visible, the same
// docs behaviour the server preview shows).
const renderSample = (sample, nameTemplate, descriptionTemplate) => {
  let streamText = sample.stream || { name: '', title: '' };
  try {
    const native = nativeText(sample);
    if (native.name) streamText = { ...streamText, name: native.name };
    if (native.title) streamText = { ...streamText, title: native.title };
  } catch { /* keep sample strings */ }
  try {
    const formatted = formatStream({
      nameTemplate,
      descriptionTemplate,
      meta: sample.meta,
      stream: streamText,
      addonName: sample.addonName || 'PhoeniX',
      url: sample.url,
      requestType: sample.requestType,
      requestId: sample.requestId,
      service: sample.service,
      addon: sample.addon,
      metadata: sample.metadata,
      user: sample.user,
      inlineErrors: true,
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
  if (!String(nameTemplate || '').trim() && !String(descriptionTemplate || '').trim()) {
    return renderNativeSamples(source);
  }
  return { ok: true, samples: source.map((s) => renderSample(s, nameTemplate, descriptionTemplate)), defaults: FORMATTER_DEFAULTS };
};

export { normalisePreviewSample, formatStream, cleanReleaseTitle, formatSmartBitrate, FIELDS, buildNativeName, buildNativeTitle, nativeText, renderSample, renderNativeSamples, renderTemplates, FORMATTER_DEFAULTS, FORMATTER_SAMPLES, tidyPreviewText };
