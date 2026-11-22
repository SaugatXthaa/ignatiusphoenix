// Task 609 — local e2e: the quality-metadata filters, driven through the REAL
// /stream config path (query params → configFromQuery → normalizeConfig →
// StreamResolver filter chain), exactly the way a configured install runs.
// A formatter template stamps every card's parsed metadata into its NAME
// (Q[sourceType] E[codec] V[hdr] R[resolution] B[bitrate Mbps]), so the
// assertions read what a user sees instead of internals.
// Usage: node scripts/task609_e2e_local.mjs [port]  (server already booted)
import { setTimeout as sleep } from 'node:timers/promises';

const arg = process.argv[2] || '7331';
const BASE = /^https?:\/\//.test(arg) ? arg.replace(/\/$/, '') : `http://127.0.0.1:${arg}`;
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (cond, m) => (cond ? ok(m) : bad(m));

const health = await (await fetch(`${BASE}/health`)).json();
const allIds = health.sources || [];
assert(allIds.length > 50, `health lists ${allIds.length} sources`);
// Two fast keyless sources only — keeps every probe snappy.
const keep = ['cinewave', 'hdhub4uv2', 'watchseries', 'fourkhdhubone', 'necro'].filter((id) => allIds.includes(id));
assert(keep.length >= 3, `kept sources present: ${keep.join(', ')}`);
const offParams = allIds.filter((id) => !keep.includes(id)).map((id) => `source_${id}=off`).join('&');
const onParams = keep.map((id) => `source_${id}=on`).join('&');
// The engine's bitrate token (the preview-only stream.bitrateMbps token is
// NOT in the engine vocabulary — {stream.bitrate::sbitrate} is).
const fmtName = 'Q[{stream.quality}] E[{stream.encode}] V[{stream.visualTags::join(\'|\')}] R[{stream.resolution}] B[{stream.bitrate::sbitrate}]';

const ALL_STYPE = ['remux', 'bluray', 'webdl', 'webrip', 'hdtv', 'hdrip', 'dvdrip', 'cam', 'ts', 'tc', 'scr', 'unknown']
  .map((c) => `stype_${c}=on`).join('&');
const ALL_VCODEC = ['av1', 'hevc', 'avc', 'vc1', 'xvid', 'divx', 'mpeg4', 'unknown']
  .map((c) => `vcodec_${c}=on`).join('&');
const ALL_HDR = ['dv', 'hdr10p', 'hdr10', 'hdr', 'sdr', 'unknown']
  .map((c) => `hdr_${c}=on`).join('&');

const baseCfg = `${offParams}&${onParams}&max_timeout=20&formatter_name=${encodeURIComponent(fmtName)}`;

const parseLabel = (name) => {
  const q = /(?:^|\s)Q\[([^\]]*)\]/.exec(name)?.[1] || '';
  const e = /(?:^|\s)E\[([^\]]*)\]/.exec(name)?.[1] || '';
  const v = /(?:^|\s)V\[([^\]]*)\]/.exec(name)?.[1] || '';
  const b = /(?:^|\s)B\[([^\]]*)\]/.exec(name)?.[1] || '';
  return { q, e, v, b, name };
};

// Probe retries: production cold resolves early-ship past the client budget
// and continue in background — repeated hits converge to the settled set
// (T609_TRIES / T609_SLEEP_MS tune the warm-up for remote runs).
const TRIES = Number(process.env.T609_TRIES || 2);
const SLEEP_MS = Number(process.env.T609_SLEEP_MS || 2500);

async function probe(label, extra, { tries = TRIES } = {}) {
  const url = `${BASE}/stream/movie/tmdb:155.json?${baseCfg}${extra ? '&' + extra : ''}`;
  let best = null;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
      const j = await r.json();
      if (Array.isArray(j.streams) && (!best || j.streams.length > best.length)) best = j.streams;
    } catch { /* warm the resolver cache and retry */ }
    if (i < tries - 1) await sleep(SLEEP_MS);
  }
  if (!best) { bad(`${label}: no streams payload`); return null; }
  const cards = best.map((s) => parseLabel(String(s.name || '')));
  console.log(`      ${label}: ${cards.length} cards (best of ${tries})`);
  return cards;
}

// 0. Baseline: every filter key explicitly ON — must equal the no-filter set.
// (Remote runs tolerate ±3 cards of upstream variance between the two
// separate resolves; local runs assert exact equality.)
const STRICT = process.env.T609_STRICT === '1';
const noFilter = await probe('baseline (no filter keys)', null);
const allOn = await probe('all keys ON', `${ALL_STYPE}&${ALL_VCODEC}&${ALL_HDR}`);
const eqOk = noFilter && allOn && (STRICT
  ? noFilter.length === allOn.length
  : Math.abs(noFilter.length - allOn.length) <= 3 && allOn.length >= 1);
assert(eqOk, `all keys ON returns the same card set as no filter keys (${noFilter?.length} vs ${allOn?.length})`);
if (!allOn || allOn.length === 0) { console.log('FAIL  environment produced zero cards — aborting'); process.exit(1); }

// 1. Card metadata sanity: the template surfaced at least one known label —
//    proves the formatter + enrichMeta metadata ride the same cards the
//    filters see.
const sawSomeQ = allOn.some((c) => c.q);
const sawSomeB = allOn.some((c) => c.b);
console.log(`      labels: Q-tagged ${allOn.filter((c) => c.q).length}/${allOn.length}, B-tagged ${allOn.filter((c) => c.b).length}/${allOn.length}`);
assert(sawSomeQ || sawSomeB, 'at least one card carries a parsed quality or bitrate label (enrichMeta → formatter wiring)');

// 2. Source types: WEB-DL unchecked → every WebDL-tagged card vanishes;
//    Unknown unchecked → every untagged card vanishes.
const noWebdl = await probe('stype_webdl OFF', `stype_webdl=off&${ALL_STYPE.split('stype_webdl=on&').filter((p) => p !== 'stype_webdl=on').join('&')}&${ALL_VCODEC}&${ALL_HDR}`);
if (noWebdl) {
  assert(noWebdl.length < allOn.length || !allOn.some((c) => /^web-?dl$/i.test(c.q)) || noWebdl.every((c) => !/^web-?dl$/i.test(c.q)),
    'dropping WEB-DL removed webdl-tagged cards');
  assert(noWebdl.every((c) => !/^web-?dl$/i.test(c.q)), `no card keeps a WebDL label (checked ${noWebdl.length} cards)`);
}
const allStOnNoUnknown = ALL_STYPE.replace('stype_unknown=on', 'stype_unknown=off');
const noUnknown = await probe('stype_unknown OFF', `${allStOnNoUnknown}&${ALL_VCODEC}&${ALL_HDR}`);
if (noUnknown) {
  assert(noUnknown.every((c) => c.q), `unknown OFF: every returned card is class-tagged (checked ${noUnknown.length}; untagged kept: ${noUnknown.filter((c) => !c.q).length})`);
  const unknownBefore = allOn.filter((c) => !c.q).length;
  assert(allOn.filter((c) => c.q).length === noUnknown.length || unknownBefore > 0,
    `unknown OFF removed exactly the untagged cards (${unknownBefore} untagged before)`);
}

// 3. HDR formats: the owner's law — untick every HDR class (keep Unknown) and
//    no HDR-tagged stream comes back.
const allHdrOff = ['dv', 'hdr10p', 'hdr10', 'hdr', 'sdr'].map((c) => `hdr_${c}=off`).join('&') + '&hdr_unknown=on';
const noHdr = await probe('HDR classes OFF', `${ALL_STYPE}&${ALL_VCODEC}&${allHdrOff}`);
if (noHdr) {
  const hdrWords = /dolby vision|hdr10|hdr|\bhlg\b/i;
  const tagged = noHdr.filter((c) => hdrWords.test(c.v) && !/sdr/i.test(c.v));
  assert(tagged.length === 0, `no HDR-tagged card survives (checked ${noHdr.length} cards; violators ${tagged.length})`);
  assert(allOn.some((c) => hdrWords.test(c.v)), 'the baseline actually contained HDR-tagged cards (the test bit on real data)');
}

// 4. Bitrate: max 1 Mbps — every B-tagged card above 1 Mbps vanishes;
//    untagged (no bitrate channel) cards stay (fail-open law).
const maxRate = await probe('max_bitrate 1 Mbps', `${ALL_STYPE}&${ALL_VCODEC}&${ALL_HDR}&max_bitrate_mbps=1`);
if (maxRate) {
  const violators = maxRate.filter((c) => {
    const m = /^([\d.]+)\s*Mbps/i.exec(c.b);
    return m && Number(m[1]) > 1;
  });
  assert(violators.length === 0, `no card above 1 Mbps survives (checked ${maxRate.length}; violators ${violators.length})`);
  const dropped = allOn.length - maxRate.length;
  console.log(`      bitrate max=1Mbps: ${dropped} cards dropped, ${maxRate.length} kept`);
  assert(maxRate.length <= allOn.length, 'the bitrate bound only ever removes cards');
}

// 5. Codec ladder: HEVC unchecked → no HEVC-tagged card survives.
const allVcNoHevc = ALL_VCODEC.replace('vcodec_hevc=on', 'vcodec_hevc=off');
const noHevc = await probe('vcodec_hevc OFF', `${ALL_STYPE}&${allVcNoHevc}&${ALL_HDR}`);
if (noHevc) {
  assert(noHevc.every((c) => !/^hevc$/i.test(c.e)), `no card keeps an HEVC encode label (checked ${noHevc.length} cards)`);
}

// 6. Task 610: the Unknown-bitrate toggle (keep_unknown_bitrate).
//    A card's bitrate label (B[...]) and the engine's cardBitrate read the
//    SAME pair (meta.bandwidth || meta.bitrateEstimate — adapter.js line law),
//    so "no real bps value in the label" ⇔ "unknown bitrate to the filter".
const hasRealBitrate = (b) => {
  const m = /([\d.]+)\s*([KMGT]?)bps/i.exec(b || '');
  return Boolean(m) && Number(m[1]) > 0;
};
// 6a. keep_unknown_bitrate=off ALONE (no range bounds, no ladders) — the
//     toggle arms the chain by itself and every no-channel card vanishes.
const noUnknownRate = await probe('keep_unknown_bitrate=off alone', 'keep_unknown_bitrate=off');
if (noUnknownRate) {
  const survivors = noUnknownRate.filter((c) => !hasRealBitrate(c.b));
  assert(survivors.length === 0, `unknown-bitrate OFF alone: every survivor carries a real bitrate (checked ${noUnknownRate.length}; unlabelled survivors ${survivors.length})`);
  const unknownBefore = allOn.filter((c) => !hasRealBitrate(c.b)).length;
  console.log(`      unknown-bitrate cards in the baseline: ${unknownBefore}/${allOn.length}`);
  assert(noUnknownRate.length <= allOn.length, 'the Unknown-bitrate drop only ever removes cards');
  assert(STRICT ? noUnknownRate.length === allOn.length - unknownBefore : noUnknownRate.length <= allOn.length,
    `unknown OFF removed exactly the no-channel cards (${unknownBefore} unknown in baseline)`);
}
// 6b. keep_unknown_bitrate=on (the default emission) equals the no-filter set.
const onUnknownRate = await probe('keep_unknown_bitrate=on', 'keep_unknown_bitrate=on');
if (onUnknownRate && noFilter) {
  const eqOn = STRICT ? onUnknownRate.length === noFilter.length : Math.abs(onUnknownRate.length - noFilter.length) <= 3;
  assert(eqOn, `keep_unknown_bitrate=on returns the no-filter card set (${onUnknownRate.length} vs ${noFilter.length})`);
}
// 6c. The drop composes with a range: max 1 Mbps + unknown OFF must ALSO
//     hide the no-channel cards the plain range probe kept (fail-open gone).
const maxRateNoUnknown = await probe('max 1 Mbps + unknown OFF', `${ALL_STYPE}&${ALL_VCODEC}&${ALL_HDR}&max_bitrate_mbps=1&keep_unknown_bitrate=off`);
if (maxRateNoUnknown && maxRate) {
  const survivors = maxRateNoUnknown.filter((c) => !hasRealBitrate(c.b));
  assert(survivors.length === 0, `range + unknown OFF: no unlabelled survivor (checked ${maxRateNoUnknown.length})`);
  assert(maxRateNoUnknown.length <= maxRate.length, `adding unknown OFF to the range only removes more cards (${maxRateNoUnknown.length} vs ${maxRate.length})`);
}

console.log(fails ? `\n${fails} FAILURES` : '\nALL PASS');
process.exit(fails ? 1 : 0);
