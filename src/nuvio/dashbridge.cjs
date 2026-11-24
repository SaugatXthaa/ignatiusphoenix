// src/nuvio/dashbridge.cjs
// Task 495 (owner: "do attempt a DASH→HLS bridge for Chione/Lyra's dub tracks
// as a separate task") — the bz bundle's Chione + Lyra lanes serve per-language
// DASH manifests (kind:"dash" .mpd). Task 494 measured them "unplayable
// through the addon's HLS player pipeline" — TRUE for raw DASH, and this
// module is the bridge: it PARSES the (measured easy-case) MPD and SERVES an
// HLS tree built from it through signed /dashbridge/* routes in index.js:
//   /dashbridge/master/<tok>  HLS master built from the MPD ladder + audio group
//   /dashbridge/media/<tok>?k=<repId>   media playlist (EXT-X-MAP + N segments)
//   /dashbridge/seg/<tok>?k=<repId>&n=<num>  upstream fMP4 byte relay
//
// MEASURED FIRST (scripts/task495_*.py, 2026-11-08) — the manifests are the
// bridgable subset by construction:
//   - NO DRM (zero <ContentProtection> on every probed title)
//   - type="static" (VOD), ONE Period, per-language MPDs
//     (original / French dub / Hindi dub / Russian dub / English dub / …)
//   - SegmentTemplate FIXED duration (timescale 1e6, duration 5e6 = 5.0s),
//     $Number%05d$ addressing, startNumber=1 → segment count is
//     ceil(mediaPresentationDuration / 5s), fully deterministic
//   - segments are CMAF fMP4 (init "ftyp isom", fragments "styp msdh"),
//     answer 206 with Range + 200 full, HEADERLESS (no Referer law)
//   - audio = one AAC LC 128k representation per MPD (lang attr jpn/hin/…,
//     "und" for originals); video = HEVC ladder (2592x1080 L150 / 720 / 480)
//   - Chione resolve: GET dash.hls.lol/resolve?type&tmdbId&title&year[&season
//     &episode] → {tracks:[{url <id>/index.mpd, kind:"dash", quality, lang,
//     mode original|dub|sub}]}
//   - Lyra resolve: GET stream.hls.lol/mbox?tmdbId&type[&seasonId&episodeId]
//     → {server, expiresAt, subtitles[{url srt,lang,label}], tracks:[…same
//     shape, url = stream.hls.lol/mbox/mpd?q=<b64url>&s=<hex> which ANSWERS
//     the MPD itself (application/dash+xml measured)]}
//
// DECOY LAW (measured live, this task): the Lyra mbox resolve ALTERNATES
// real and DECOY answers per request — the decoy MPD's BaseURL rides
// schooling.cfd/edge-<hex>/hm-decoy/dash/<hex>-t/ (H.264 reps at absurd
// bandwidths — the same hm-decoy infrastructure Task 493/494 measured on the
// Tik lane). Guard: the parsed MPD's BaseURL host MUST sit inside the
// measured real family — (^|\.)hakunaymatata\.com$ (sacdn.) or (^|\.)hls\.lol$
// (the gateway itself) — anything else is a decoy and the track is dropped.
// If every track of a resolve is decoy-dropped the caller may re-resolve once
// (the alternation is per-request, one bounded retry surfaces the real face).
//
// Signed payloads follow the gotaku law (Task 448): b64url(JSON).sig with a
// deterministic deployment-scoped HMAC key — a third party can never mint the
// routes into an open relay, and every upstream fetch re-validates the host
// allowlist (defense in depth) + the shared egress policy chain
// (assertPublicProbeEntry/Hop). Plans are cached server-side (45min TTL,
// FIFO 64) — the token carries only the plan ref; a restart invalidates
// outstanding cards, which regenerate on the next /stream resolve (the same
// deployment-scoped law the gotaku routes document).
'use strict';

const crypto = require('crypto');
const { assertPublicProbeEntry, assertPublicProbeHop, boundedProbeBytes } = require('../utils/guardedProbe.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MPD_TIMEOUT_MS = 8000;
const SEG_TIMEOUT_MS = 20000;
const SEG_CAP_BYTES = 12 * 1024 * 1024;   // bounded-read parity (gotaku law)
const MAX_SEGMENTS = 4000;                // guard: 5s segs → 5.5h ceiling

// ── host allowlist — THE DECOY KILL LAW (measured) ──────────────────────────
function dashHostAllowed(hostname) {
  const h = String(hostname || '').toLowerCase();
  return /(^|\.)hakunaymatata\.com$/.test(h) || /(^|\.)hls\.lol$/.test(h);
}

// ── XML helpers (the MPDs are small, machine-generated, one-Period) ─────────
function xmlAttr(s, name) {
  // \b guard: 'width' must never substring-match inside 'bandwidth=' (caught
  // by the unit battery: the naive regex read BANDWIDTH's value as WIDTH).
  const m = new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(s || '');
  return m ? m[1] : '';
}
function xmlUnescape(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}
function iso8601Seconds(s) {
  const m = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(String(s || '').trim());
  if (!m) return NaN;
  const [h, mi, se] = m.slice(1).map(x => (x ? parseFloat(x) : 0));
  return h * 3600 + mi * 60 + se;
}
// DASH lang attr → BCP-47-ish for HLS LANGUAGE (measured set + passthrough).
const LANG_MAP = { jpn: 'ja', eng: 'en', fra: 'fr', fre: 'fr', hin: 'hi', rus: 'ru', ind: 'id', tgl: 'tl', ara: 'ar', kor: 'ko', por: 'pt', spa: 'es', deu: 'de', ger: 'de', tam: 'ta', tel: 'te', tha: 'th', vie: 'vi', tur: 'tr', und: '' };
function langCode(dashLang) {
  const l = String(dashLang || '').toLowerCase();
  if (LANG_MAP[l] !== undefined) return LANG_MAP[l];
  if (/^[a-z]{2}(-[a-z0-9-]+)?$/i.test(l)) return l.split('-')[0];
  return '';
}

// ── MPD parser — ONLY the measured bridgable subset; everything else rejects
// honestly (fail-closed: a manifest this module cannot represent 100% honestly
// must never produce a card) ─────────────────────────────────────────────────
function parseDASH(text, mpdUrl) {
  try {
    if (!text || text[0] !== '<' || !/<MPD[\s>]/i.test(text)) return { error: 'not-mpd' };
    if (/<ContentProtection/i.test(text)) return { error: 'drm' };
    const mpdHead = /<MPD\b[^>]*>/i.exec(text)?.[0] || '';
    const type = xmlAttr(mpdHead, 'type') || 'static';
    if (type !== 'static') return { error: 'dynamic' };
    // Task 592: SegmentTimeline is now a SUPPORTED shape (the real
    // hakunaymatata MPDs use per-segment <S t/d/r> entries — parseSegmentTemplate
    // expands them; unrepresentable timelines still fail closed there). The
    // old blanket reject would have refused every real payload.
    const periods = text.match(/<Period\b[\s\S]*?<\/Period>/gi) || [];
    if (periods.length !== 1) return { error: 'multi-period' };
    const period = periods[0];
    const durationS = iso8601Seconds(xmlAttr(mpdHead, 'mediaPresentationDuration'));
    if (!Number.isFinite(durationS) || durationS <= 0) return { error: 'duration' };

    let base = xmlUnescape((/<BaseURL>([^<]*)<\/BaseURL>/i.exec(period) || /<BaseURL>([^<]*)<\/BaseURL>/i.exec(text) || [])[1] || '');
    if (base && !/^https?:\/\//i.test(base)) {
      try { base = new URL(base, mpdUrl).href; } catch { return { error: 'baseurl' }; }
    }
    if (!base) { try { base = new URL('.', mpdUrl).href; } catch { return { error: 'baseurl' }; } }
    let baseHost = '';
    try { baseHost = new URL(base).hostname; } catch { return { error: 'baseurl' }; }
    if (!dashHostAllowed(baseHost)) return { error: 'decoy-host', host: baseHost };

    const sets = [];
    for (const asetM of period.matchAll(/<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi)) {
      const head = asetM[1];
      const body = asetM[2];
      const ct = (xmlAttr(head, 'contentType') || xmlAttr(head, 'mimeType') || '').toLowerCase();
      const kind = /video/.test(ct) ? 'video' : (/audio/.test(ct) ? 'audio' : '');
      if (!kind) continue;
      const lang = xmlAttr(head, 'lang');
      // Effective template: innermost wins (per-Representation overrides the
      // set-level one — only the set-level shape is measured; both supported).
      const tmpl = parseSegmentTemplate(body);
      if (!tmpl) return { error: 'segment-template' };
      const reps = [];
      for (const repM of body.matchAll(/<Representation\b([^>]*?)(?:\/>|>[\s\S]*?<\/Representation>)/gi)) {
        const rh = repM[1];
        const id = xmlAttr(rh, 'id');
        if (!id) continue;
        const rTmpl = parseSegmentTemplate(repM[0]) || tmpl;
        reps.push({
          id: String(id),
          codecs: xmlAttr(rh, 'codecs'),
          bandwidth: parseInt(xmlAttr(rh, 'bandwidth'), 10) || 0,
          width: parseInt(xmlAttr(rh, 'width'), 10) || 0,
          height: parseInt(xmlAttr(rh, 'height'), 10) || 0,
          samplingRate: parseInt(xmlAttr(rh, 'audioSamplingRate'), 10) || 0,
          tmpl: rTmpl,
        });
      }
      if (!reps.length) return { error: 'no-representations' };
      sets.push({ kind, lang, reps });
    }
    const videoReps = sets.filter(s => s.kind === 'video').flatMap(s => s.reps);
    const audioSet = sets.find(s => s.kind === 'audio');
    if (!videoReps.length || !audioSet) return { error: 'missing-tracks' };
    // Task 592: timeline vs fixed shapes must agree across ALL sets (a mixed
    // manifest cannot be represented honestly — one rep's playlist would lie
    // about segment boundaries). All sets share the shape in BOTH measured
    // families (hakunaymatata = all-timeline, chione = all-fixed).
    const hasTimeline = !!videoReps[0].tmpl.timeline;
    const allReps = [...videoReps, ...audioSet.reps];
    if (allReps.some(r => !!r.tmpl.timeline !== hasTimeline)) return { error: 'mixed-template' };
    let segDurS;
    let total;
    if (hasTimeline) {
      segDurS = videoReps[0].tmpl.durationS; // max segment duration (TARGETDURATION)
      total = videoReps[0].tmpl.timeline.length;
      // honest duration check: EVERY timeline (video + audio) must add up to
      // the declared mediaPresentationDuration (± max(2s, 2%) tolerance) — a
      // mismatch means the template is not the manifest's real full timeline.
      // (audio tracks may drift slightly shorter than video — the tolerance
      // absorbs it; a half-length audio timeline is a broken manifest.)
      const check = (tl) => {
        const sumS = tl.reduce((a, b) => a + b, 0);
        return Math.abs(sumS - durationS) <= Math.max(2, durationS * 0.02);
      };
      if (!check(videoReps[0].tmpl.timeline)) return { error: 'duration' };
      for (const a of audioSet.reps) {
        if (a.tmpl.timeline && !check(a.tmpl.timeline)) return { error: 'duration' };
      }
    } else {
      segDurS = videoReps[0].tmpl.durationS;
      total = Math.min(MAX_SEGMENTS, Math.ceil(durationS / segDurS - 1e-6));
    }
    if (!(segDurS > 0)) return { error: 'seg-duration' };
    if (total < 1) return { error: 'seg-count' };

    videoReps.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    const audioReps = audioSet.reps;

    return {
      plan: {
        base,
        durationS,
        segDurS,
        total,
        timeline: hasTimeline,
        videoReps,
        audioReps,
        audioLangDash: audioSet.lang || 'und',
        audioLang: langCode(audioSet.lang),
        mpdUrl: String(mpdUrl || ''),
      },
    };
  } catch (e) {
    return { error: `parse:${String(e?.message || e).slice(0, 60)}` };
  }
}

function parseSegmentTemplate(scope) {
  // LAST <SegmentTemplate> in the scope wins (innermost). XML-unescape the
  // URL attributes — the CloudFront query rides &amp; entities in the XML
  // (measured: requesting the un-unescaped URL 403s).
  // Task 592: the element may carry a BODY with <SegmentTimeline> (the REAL
  // hakunaymatata MPD shape — per-segment <S t/d/r> entries) instead of a
  // fixed duration attr; both shapes supported, body element matched by the
  // same LAST-wins rule.
  const s = String(scope || '');
  const all = [...s.matchAll(/<SegmentTemplate\b([^>]*?)(?:\/>|>([\s\S]*?)<\/SegmentTemplate>)/gi)];
  if (!all.length) return null;
  const m = all[all.length - 1];
  const a = m[1];
  const body = m[2] || '';
  const timescale = parseInt(xmlAttr(a, 'timescale'), 10) || 1;
  const duration = parseInt(xmlAttr(a, 'duration'), 10) || 0;
  const startNumber = parseInt(xmlAttr(a, 'startNumber'), 10) || 1;
  const init = xmlUnescape(xmlAttr(a, 'initialization'));
  const media = xmlUnescape(xmlAttr(a, 'media'));
  if (!init || !media) return null;
  if (!init.includes('$RepresentationID$') || !media.includes('$RepresentationID$')) return null;
  const numM = /\$Number(?:%0(\d+)d)?\$/.exec(media);
  if (!numM) return null; // $Time$ addressing → not the measured shape
  const out = {
    timescale,
    durationS: duration / timescale,
    startNumber,
    pad: numM[1] ? parseInt(numM[1], 10) : 0,
    init,
    media,
  };
  // Task 592 — SegmentTimeline expansion: <S t=".." d=".." r=".."/> entries,
  // each contributing (r||0)+1 consecutive segments of d/timescale seconds
  // ($Number$ addresses them sequentially — measured real MPD). Capped at
  // MAX_SEGMENTS; a timeline exceeding the cap fails closed upstream (the
  // caller rejects rather than silently truncating a real tree).
  const tl = /<SegmentTimeline([\s\S]*?)<\/SegmentTimeline>/i.exec(body);
  if (tl) {
    const segs = [];
    for (const sm of tl[1].matchAll(/<S\b([^>]*?)\/>/gi)) {
      const d = parseInt(xmlAttr(sm[1], 'd'), 10) || 0;
      if (d <= 0) return null; // a timeline without durations is unrepresentable
      const r = parseInt(xmlAttr(sm[1], 'r'), 10) || 0;
      if (r < 0 || r > 100000) return null;
      const cnt = r + 1;
      if (segs.length + cnt > MAX_SEGMENTS) return null; // fail closed, never truncate
      const ds = d / timescale;
      for (let i = 0; i < cnt; i++) segs.push(ds);
    }
    if (!segs.length) return null;
    out.timeline = segs;
    out.durationS = Math.max(...segs);
  }
  return out;
}

// Upstream URL for one segment (num=0 → initialization segment).
// Task 592: when the plan carries cfAuth (the CloudFront Policy/Signature/
// Key-Pair-Id query unwrapped from an mbox/mpd payload), EVERY upstream URL
// — init, chunks, audio — must carry it (the policy Resource is the whole
// <d>/* prefix, one signature authorizes the full tree; measured live).
function dashUpstreamUrl(plan, repId, num) {
  const rep = [...plan.videoReps, ...plan.audioReps].find(r => r.id === String(repId));
  if (!rep) return null;
  const t = rep.tmpl;
  let u;
  if (!num) {
    u = t.init.replace('$RepresentationID$', encodeURIComponent(String(repId)));
  } else {
    const n = t.startNumber + (parseInt(num, 10) - 1);
    const numStr = t.pad ? String(n).padStart(t.pad, '0') : String(n);
    u = t.media.replace('$RepresentationID$', encodeURIComponent(String(repId))).replace(/\$Number(?:%0\d+d)?\$/, numStr);
  }
  if (!u) return null;
  let out = /^https?:\/\//i.test(u) ? u : new URL(u, plan.base).href;
  if (plan.cfAuth) out += (out.includes('?') ? '&' : '?') + plan.cfAuth;
  return out;
}

// ── plan cache (token → parsed plan) ────────────────────────────────────────
const PLAN_TTL_MS = 45 * 60 * 1000;
const PLAN_CAP = 64;
const plans = new Map(); // ref -> { plan, at }
let planSeq = 0;
function stashDashPlan(plan) {
  if (plans.size >= PLAN_CAP) {
    const oldest = plans.keys().next().value;
    plans.delete(oldest);
  }
  const ref = `d${Date.now().toString(36)}${(planSeq++).toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  plans.set(ref, { plan, at: Date.now() });
  return ref;
}
function takeDashPlan(ref) {
  const hit = plans.get(String(ref || ''));
  if (!hit) return null;
  if (Date.now() - hit.at > PLAN_TTL_MS) { plans.delete(String(ref)); return null; }
  return hit.plan;
}
function dashPlanCount() { return plans.size; }

// ── signed payload codec — gotaku law, dashbridge-scoped secret ─────────────
let _secret = null;
function proxySecret() {
  if (_secret) return _secret;
  const scope = process.env.DASHBRIDGE_PROXY_SECRET
    || `dashbridge-proxy-v1|${process.env.RENDER_EXTERNAL_URL || 'local'}`;
  _secret = crypto.createHash('sha256').update(scope, 'utf8').digest('hex');
  return _secret;
}
function encodePayload(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', proxySecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function decodePayload(str) {
  const dot = String(str || '').lastIndexOf('.');
  if (dot <= 0) throw new Error('bad dashbridge payload');
  const body = String(str).slice(0, dot);
  const sig = String(str).slice(dot + 1);
  const expect = crypto.createHmac('sha256', proxySecret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('dashbridge payload signature mismatch');
  const obj = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!obj || typeof obj !== 'object') throw new Error('bad dashbridge payload shape');
  return obj;
}

// ── playlist builders (pure; mk(kind, repId, num) yields absolute URLs) ─────
// hev1 → hvc1: the MPD's HEVC signaling vs the HLS/mp4 sample-entry name —
// same bitstream, Apple's HLS spec expects hvc1 in CODECS (players parse the
// real entry from the EXT-X-MAP init segment anyway).
function hlsCodec(c) {
  return /^hev1/i.test(String(c || '')) ? `hvc1${String(c).slice(4)}` : String(c || '');
}
function buildDashMaster(plan, mk) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
  const vcodec = hlsCodec(plan.videoReps[0].codecs);
  for (const a of plan.audioReps) {
    const acodec = hlsCodec(a.codecs);
    const name = plan.audioLangDash && plan.audioLangDash !== 'und' ? plan.audioLangDash : 'Audio';
    const langAttr = plan.audioLang ? `,LANGUAGE="${plan.audioLang}"` : '';
    lines.push(`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="${name}"${langAttr},DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="${mk('media', a.id, 0)}"`);
    plan.audioCodec = acodec;
  }
  for (const v of plan.videoReps) {
    const bw = v.bandwidth + (plan.audioReps[0]?.bandwidth || 0);
    const codecs = plan.audioCodec ? `"${hlsCodec(v.codecs)},${plan.audioCodec}"` : `"${hlsCodec(v.codecs)}"`;
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${bw},CODECS=${codecs},RESOLUTION=${v.width}x${v.height},AUDIO="aud"`);
    lines.push(mk('media', v.id, 0));
  }
  return lines.join('\n') + '\n';
}
function buildDashMedia(plan, repId, mk) {
  const rep = [...plan.videoReps, ...plan.audioReps].find(r => r.id === String(repId));
  if (!rep) return null;
  // Task 592: timeline plans carry the REAL per-segment durations (each rep
  // its own — the audio timeline may differ from the video's); fixed plans
  // keep the constant duration + the last-segment remainder rule.
  const tl = rep.tmpl && Array.isArray(rep.tmpl.timeline) ? rep.tmpl.timeline : null;
  const total = tl ? tl.length : plan.total;
  const target = tl ? Math.max(...tl) : plan.segDurS;
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${Math.ceil(target)}`, '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MEDIA-SEQUENCE:1', `#EXT-X-MAP:URI="${mk('seg', repId, 0)}"`];
  for (let n = 1; n <= total; n++) {
    const d = tl ? tl[n - 1]
      : (n === plan.total ? Math.max(0.5, plan.durationS - (plan.total - 1) * plan.segDurS) : plan.segDurS);
    lines.push(`#EXTINF:${d.toFixed(4)},`);
    lines.push(mk('seg', repId, n));
  }
  lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

// ── guarded byte transport (egress law: entry+hop policy, bounded body) ─────
async function dashFetchBuffer(url, { range = '', timeout = SEG_TIMEOUT_MS, headers = {}, hops = 0 } = {}) {
  // Task 621 audit (run-16, M3): the redirect follow recursed with NO hop cap —
  // a redirect LOOP between two allowlisted hosts wedged the /dashbridge request
  // forever (each hop ≤20s, the recursion never resolves). Cap at 5 hops (the
  // Fetcher 10-hop law halved — DASH CDNs never legitimately chain deeper).
  if (hops > 5) return { status: 0, buf: Buffer.alloc(0), error: 'too many redirects' };
  assertPublicProbeEntry(url);
  const parsed = await assertPublicProbeHop(url);
  if (!dashHostAllowed(parsed.hostname)) return { status: 0, buf: Buffer.alloc(0), blocked: 'decoy-host' };
  const init = {
    headers: { 'User-Agent': UA, Accept: '*/*', ...headers, ...(range ? { Range: range } : {}) },
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
  };
  let res;
  try {
    let dispatcher = null;
    try {
      const { guardedDispatcher } = require('../utils/egress-guard.cjs');
      dispatcher = await guardedDispatcher();
    } catch { dispatcher = null; }
    if (dispatcher) {
      const { fetch: undiciFetch } = await import('undici');
      res = await undiciFetch(parsed.href, { ...init, dispatcher });
    } else {
      res = await fetch(parsed.href, init);
    }
  } catch (e) {
    return { status: 0, buf: Buffer.alloc(0), error: String(e?.message || e).slice(0, 80) };
  }
  const status = res.status;
  const crange = res.headers.get('content-range') || '';
  if (status >= 300 && status < 400) {
    const loc = res.headers.get('location');
    try { await res.body?.cancel(); } catch { }
    if (!loc) return { status, buf: Buffer.alloc(0) };
    return dashFetchBuffer(new URL(loc, parsed.href).href, { range, timeout, headers, hops: hops + 1 });
  }
  const body = await boundedProbeBytes(res, SEG_CAP_BYTES);
  return { status, buf: body || Buffer.alloc(0), contentRange: crange, ct: res.headers.get('content-type') || '' };
}

// Ship-time validation: init + first media chunk must answer with the measured
// fMP4 magic ("ftyp" at offset 4 on the init, "styp" on the fragment).
async function probeDashStart(plan, repId) {
  const initUrl = dashUpstreamUrl(plan, repId, 0);
  const segUrl = dashUpstreamUrl(plan, repId, 1);
  if (!initUrl || !segUrl) return false;
  const [a, b] = await Promise.all([
    dashFetchBuffer(initUrl, { range: 'bytes=0-63', timeout: 6000 }),
    dashFetchBuffer(segUrl, { range: 'bytes=0-63', timeout: 6000 }),
  ]);
  const magic = (r, box) => r.status >= 200 && r.status < 300 && r.buf.length >= 8 && r.buf.subarray(4, 8).toString('latin1') === box;
  return magic(a, 'ftyp') && magic(b, 'styp');
}

module.exports = {
  dashHostAllowed,
  parseDASH,
  dashUpstreamUrl,
  stashDashPlan,
  takeDashPlan,
  dashPlanCount,
  encodePayload,
  decodePayload,
  buildDashMaster,
  buildDashMedia,
  dashFetchBuffer,
  probeDashStart,
  langCode,
  hlsCodec,
};
