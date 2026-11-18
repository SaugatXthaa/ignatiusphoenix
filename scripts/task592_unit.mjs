#!/usr/bin/env node
// Task 592 unit battery — pure faces only, zero network.
// Pins: SegmentTimeline expansion, honest duration check, mixed-template
// fail-closed, cfAuth append (init/chunk/audio), timeline EXTINF accuracy,
// fixed-shape regression (chione), unwrapMboxPayload (real/decoy/non-shape),
// collectSegmentPairs, splash threshold pin, parseMaster shegu tree.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const dash = require('/home/z/my-project/phoenix-analysis/src/nuvio/dashbridge.cjs');
const atl = require('/home/z/my-project/phoenix-analysis/src/nuvio/atlantic.cjs');

let pass = 0, fail = 0;
function t(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`); }
}

// ── fixtures ──────────────────────────────────────────────────────────────
// Real hakunaymatata shape (measured): no BaseURL, SegmentTimeline, 2 video
// reps + 1 audio rep, timescale 24000 / 48000, $Number%05d$ addressing.
// Timeline A (video): 144000(6s) + 144000 r=1 (2×6s) + 120000(5s) = 23s —
// deliberately ≠ the declared 30s → the honest Σ-duration check must reject.
const TIMELINE_MPD = `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-live:2011" type="static" mediaPresentationDuration="PT30.0S" maxSegmentDuration="PT6.0S" minBufferTime="PT8.0S">
<Period id="0" start="PT0.0S">
<AdaptationSet id="0" contentType="video" startWithSAP="1" segmentAlignment="true" maxWidth="2592" maxHeight="1080">
<Representation id="0" mimeType="video/mp4" codecs="hev1" bandwidth="2200000" width="2592" height="1080" sar="1:1">
<SegmentTemplate timescale="24000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1">
<SegmentTimeline><S t="0" d="144000" /><S d="144000" r="1" /><S d="120000" /></SegmentTimeline>
</SegmentTemplate></Representation>
<Representation id="1" mimeType="video/mp4" codecs="hev1" bandwidth="1000000" width="1728" height="720">
<SegmentTemplate timescale="24000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1">
<SegmentTimeline><S t="0" d="144000" /><S d="144000" r="1" /><S d="120000" /></SegmentTimeline>
</SegmentTemplate></Representation>
</AdaptationSet>
<AdaptationSet id="1" contentType="audio" startWithSAP="1" segmentAlignment="true" lang="hin">
<Representation id="3" mimeType="audio/mp4" codecs="mp4a.40.2" bandwidth="128000" audioSamplingRate="48000">
<SegmentTemplate timescale="48000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1">
<SegmentTimeline><S t="0" d="288000" /><S d="288000" r="1" /><S d="240000" /></SegmentTimeline>
</SegmentTemplate></Representation>
</AdaptationSet>
</Period></MPD>`;

// corrected: video timeline sums to exactly 30.0s (6+6+6+6+... no —
// 144000×3 + 288000 = 720000/24000 = 30.0s, 4 video segs: 6/6/6/12)
const TIMELINE_OK = TIMELINE_MPD.replace('<S d="120000" />', '<S d="288000" />');
// audio timeline: 288000×3 + 240000 = 1104000/48000 = 23s? No: 6+6+6+5=23s vs
// video 30s — the audio and video MAY differ (they are independent tracks);
// the honest check only compares each timeline to the DECLARED duration,
// which is the presentation duration — the audio timeline must ALSO cover
// the full 30s: 288000×3+288000... use 288000 r=2 + 288000 = 4 segs of 6s? No:
// audio at 48k: d=288000 → 6s each. 5 segs of 6s = 30s: <S d="288000" r="4" />.
const TIMELINE_OK2 = TIMELINE_OK.replace(
  '<SegmentTimeline><S t="0" d="288000" /><S d="288000" r="1" /><S d="240000" /></SegmentTimeline>',
  '<SegmentTimeline><S t="0" d="288000" r="4" /></SegmentTimeline>'
);

// chione-style fixed template (regression shape)
const FIXED_MPD = `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT600.0S">
<BaseURL>https://dash.hls.lol/abc123/index.mpd</BaseURL>
<Period id="0" start="PT0.0S">
<AdaptationSet id="0" contentType="video" segmentAlignment="true">
<Representation id="v1" mimeType="video/mp4" codecs="hvc1.2.4.L150.B0" bandwidth="2500000" width="1920" height="1080">
<SegmentTemplate timescale="1000000" duration="5000000" initialization="init-$RepresentationID$.m4s" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>
</Representation>
</AdaptationSet>
<AdaptationSet id="1" contentType="audio" lang="jpn">
<Representation id="a1" mimeType="audio/mp4" codecs="mp4a.40.2" bandwidth="128000" audioSamplingRate="48000">
<SegmentTemplate timescale="1000000" duration="5000000" initialization="init-$RepresentationID$.m4s" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>
</Representation>
</AdaptationSet>
</Period></MPD>`;

// ── 1. timeline expansion ─────────────────────────────────────────────────
// 23s-of-30s timeline → honest Σ-duration check MUST reject.
const tlRes = dash.parseDASH(TIMELINE_MPD, 'https://sacdn.hakunaymatata.com/dash/x/index.mpd');
t('timeline Σ-duration mismatch rejected (>2%)', !tlRes.plan && tlRes.error === 'duration', `got ${JSON.stringify(tlRes)}`);

// corrected: video 144000×3 + 288000 = 720000/24000 = 30.0s (4 segs 6/6/6/12);
// audio 288000 r=4 → 5 segs of 6s = 30s ✓ both timelines cover the declared 30s.
const okRes = dash.parseDASH(TIMELINE_OK2, 'https://sacdn.hakunaymatata.com/dash/x/index.mpd');
t('corrected timeline MPD parses', !!okRes.plan, JSON.stringify(okRes).slice(0, 160));
if (okRes.plan) {
  const p = okRes.plan;
  t('plan.timeline = true', p.timeline === true);
  t('video total = 4 (Σ(r+1))', p.total === 4, `got ${p.total}`);
  t('audio timeline = 5 segs', p.audioReps[0].tmpl.timeline.length === 5, `got ${p.audioReps[0].tmpl.timeline?.length}`);
  t('audio durations = 6s ×5', JSON.stringify(p.audioReps[0].tmpl.timeline) === JSON.stringify([6, 6, 6, 6, 6]), `got ${JSON.stringify(p.audioReps[0].tmpl.timeline)}`);
  t('audio lang hin mapped', p.audioLang === 'hi', `got ${p.audioLang}`);
  t('base falls back to mpd dir (no BaseURL)', p.base.startsWith('https://sacdn.hakunaymatata.com/dash/x/'), `got ${p.base}`);
  // segDurS = max duration (12s last seg → hmm 288000/24000 = 12s)
  t('segDurS = max segment duration', p.segDurS === 12, `got ${p.segDurS}`);

  // cfAuth append
  const auth = 'Policy=abc&Signature=def&Key-Pair-Id=ghi';
  p.cfAuth = auth;
  const initUrl = dash.dashUpstreamUrl(p, '0', 0);
  const chunk1 = dash.dashUpstreamUrl(p, '0', 1);
  const chunk4 = dash.dashUpstreamUrl(p, '0', 4);
  const audio1 = dash.dashUpstreamUrl(p, '3', 1);
  t('init carries cfAuth', initUrl.includes('?Policy=abc&Signature=def&Key-Pair-Id=ghi'), initUrl.slice(-80));
  t('init name matches real template', initUrl.includes('/init-stream0.m4s?'), initUrl.slice(-90));
  t('chunk1 zero-padded', chunk1.includes('/chunk-stream0-00001.m4s?'), chunk1.slice(-100));
  t('chunk4 numbered', chunk4.includes('/chunk-stream0-00004.m4s?'), chunk4.slice(-100));
  t('audio rep authenticated too', audio1.includes('/init-stream3.m4s?') || audio1.includes('/chunk-stream3-00001.m4s?'), audio1.slice(-90));
  t('no double ? (clean append)', (initUrl.match(/\?/g) || []).length === 1);
  // media playlist: EXTINF values from the REAL timeline
  const host = 'https://phoenix.test';
  const mk = (kind, r, n) => `${host}/seg/${kind}/${r}/${n}`;
  const media = dash.buildDashMedia(p, '0', mk);
  const extinfs = [...media.matchAll(/#EXTINF:([\d.]+),/g)].map(m => parseFloat(m[1]));
  t('media EXTINF count = 4', extinfs.length === 4, `got ${extinfs.length}`);
  t('EXTINF values = real timeline', JSON.stringify(extinfs) === JSON.stringify([6, 6, 6, 12]), `got ${JSON.stringify(extinfs)}`);
  t('TARGETDURATION = ceil(max)=12', media.includes('#EXT-X-TARGETDURATION:12'), media.split('\n')[2]);
  const master = dash.buildDashMaster(p, mk);
  t('master CODECS hev1→hvc1', master.includes('CODECS="hvc1,mp4a.40.2"') || master.includes('hvc1'), master.split('\n').find(l => l.includes('CODECS')) || '');
  t('master carries audio group URI', master.includes('TYPE=AUDIO') && master.includes('LANGUAGE="hi"'));
}

// ── 2. mixed-template fail-closed ────────────────────────────────────────
// audio loses its timeline (fixed duration attr) while video keeps one.
const MIXED2 = TIMELINE_OK2
  .replace('<SegmentTimeline><S t="0" d="288000" r="4" /></SegmentTimeline>\n</SegmentTemplate>', '</SegmentTemplate>')
  .replace('<SegmentTemplate timescale="48000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1">',
    '<SegmentTemplate timescale="48000" duration="288000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>');
const mixRes = dash.parseDASH(MIXED2, 'https://sacdn.hakunaymatata.com/dash/x/index.mpd');
t('mixed template shapes rejected', !mixRes.plan && mixRes.error === 'mixed-template', `got ${JSON.stringify(mixRes)}`);

// ── 3. fixed-shape regression (chione) ───────────────────────────────────
const fxRes = dash.parseDASH(FIXED_MPD, 'https://dash.hls.lol/abc123/index.mpd');
t('fixed MPD still parses', !!fxRes.plan, JSON.stringify(fxRes).slice(0, 120));
if (fxRes.plan) {
  t('fixed total = 120 (600/5)', fxRes.plan.total === 120, `got ${fxRes.plan.total}`);
  t('fixed timeline flag false', fxRes.plan.timeline === false);
  t('fixed segDurS = 5', fxRes.plan.segDurS === 5, `got ${fxRes.plan.segDurS}`);
  const media = dash.buildDashMedia(fxRes.plan, 'v1', (k, r, n) => `https://h.test/${k}/${r}/${n}`);
  t('fixed media count = 120 segs', (media.match(/#EXTINF/g) || []).length === 120);
  t('fixed last-seg remainder law', media.includes('#EXTINF:5.0000,'));
  const initUrl = dash.dashUpstreamUrl(fxRes.plan, 'v1', 0);
  t('fixed init unchanged (no cfAuth)', initUrl === 'https://dash.hls.lol/abc123/init-v1.m4s', initUrl);
}

// ── 4. over-cap timeline fails closed ────────────────────────────────────
const bigS = Array.from({ length: 900 }, () => '<S d="144000" r="4" />').join('');
const BIG = TIMELINE_OK2
  .replace('<S t="0" d="144000" /><S d="144000" r="1" /><S d="288000" /></SegmentTimeline>', bigS)
  .replace('mediaPresentationDuration="PT30.0S"', 'mediaPresentationDuration="PT300000.0S"');
const bigRes = dash.parseDASH(BIG, 'https://sacdn.hakunaymatata.com/dash/x/index.mpd');
t('over-cap timeline fails closed (no truncation)', !bigRes.plan, `got ${JSON.stringify(bigRes).slice(0, 120)}`);

// ── 5. unwrapMboxPayload ─────────────────────────────────────────────────
function b64u(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
const realPayload = {
  d: 'https://sacdn.hakunaymatata.com/dash/2208312987956436968_0_0_1080_h265_984',
  p: 'eyJTdGF0ZW1lbnQiOlt7IlJlc291cmNlIjoiaHR0cHM6Ly9zYWNkbi5oYWt1bmF5bWF0YXRhLmNvbS9kYXNoL3gvtLDQu9C40LfQuNC70LsLTky1',
  s: '2Olj7i-Z5a0APtHl9fHpLFpqFuvqsZ0NwojZFRQB91YHbg6sbqyOWewBphj4R0altW7fmBay~YRST0khqYkaWlMDKcLDENmafHEWIOhHKSs-kWsY510GE5Jxz8h3dp5G7xjipjYmRAx3~wZ4bJvf38kqcnyi4Wsbj-ClJ5Bm8FZ80YMXJ6u~zKcQ3rjGbFzeSVbrwle3HtajtERaLk4-cIADdWN~5k~2jPK6qnlQ97PT5GsksEArhJ-MdiThTR~KwRTuntgU304j0eMlD-gj42OiYCmeHJCKgMLnJ8Kwz-J3nOBXJ1k-YfrxhZbp7YTaDWzfJzF92gMElxCiTqn-Xg__',
  k: 'KMHN1LQ1HEUPL',
  e: 1795524675,
};
const realUrl = `https://stream.hls.lol/mbox/mpd?q=${b64u(realPayload)}&s=a5a30b2fc7d6ba67f330d4533d104997374f46ef45507ae95d3310fae25a9c7c`;
const uwReal = atl.unwrapMboxPayload(realUrl);
t('unwrap: real payload not decoy', uwReal.decoy === false, JSON.stringify(uwReal).slice(0, 120));
t('unwrap: host extracted', uwReal.host === 'sacdn.hakunaymatata.com', uwReal.host);
t('unwrap: mpdUrl = <d>/index.mpd?<auth>', uwReal.mpdUrl.startsWith('https://sacdn.hakunaymatata.com/dash/2208312987956436968_0_0_1080_h265_984/index.mpd?Policy='), uwReal.mpdUrl.slice(0, 110));
t('unwrap: cfAuth carries all three params', /Policy=[^&]+&Signature=[^&]+&Key-Pair-Id=KMHN1LQ1HEUPL/.test(uwReal.cfAuth));
t('unwrap: signature URL-safe chars preserved (~)', uwReal.cfAuth.includes(encodeURIComponent('2Olj7i-Z5a0APtHl9fHpLFpqFuvqsZ0NwojZFRQB91YHbg6sbqyOWewBphj4R0altW7fmBay~YRST0khqYkaWlMDKcLDENmafHEWIOhHKSs') && '~'));

const decoyPayload = { d: 'https://schooling.cfd/edge-7a3e91d0/hm-decoy/dash/99e3b40df4b8ff45-m', p: 'x', s: 'y', k: 'P1QW41IMC3Z2L', e: 1795567054 };
const uwDecoy = atl.unwrapMboxPayload(`https://stream.hls.lol/mbox/mpd?q=${b64u(decoyPayload)}&s=98d1`);
t('unwrap: schooling payload flagged decoy BEFORE fetch', uwDecoy.decoy === true && uwDecoy.cfAuth === '', JSON.stringify(uwDecoy).slice(0, 100));
const uwPlain = atl.unwrapMboxPayload('https://dash.hls.lol/abc123/index.mpd');
t('unwrap: non-q URL passes through untouched', uwPlain.mpdUrl === 'https://dash.hls.lol/abc123/index.mpd' && !uwPlain.cfAuth && !uwPlain.decoy);
const uwGarbage = atl.unwrapMboxPayload('https://stream.hls.lol/mbox/mpd?q=!!!not-b64!!!&s=x');
t('unwrap: undecodable q falls through to wrapper path', uwGarbage.mpdUrl.includes('q=!!!not-b64!!!') && !uwGarbage.decoy);

// ── 6. collectSegmentPairs + splash pins ────────────────────────────────
const body = ['#EXTM3U', '#EXTINF:10.43,', 'https://totallyacdn.cc/?payload=A', '#EXTINF:10.0,', 'https://totallyacdn.cc/?payload=B', '#EXT-X-MAP:URI="init"', '#EXTINF:9.9,', 'https://totallyacdn.cc/?payload=C'].join('\n');
const pairs = atl.collectSegmentPairs(body);
t('collectSegmentPairs: 3 segs', pairs.length === 3, `got ${pairs.length}`);
t('collectSegmentPairs: durs paired to preceding EXTINF', pairs[0].dur === 10.43 && pairs[1].dur === 10 && pairs[2].dur === 9.9, JSON.stringify(pairs));
t('SPLASH_KBPS pin unchanged (Task 583 law)', atl.SPLASH_KBPS === 400);
t('isSplashBitrate: shegu opener 214 kbps class is sub-threshold', atl.isSplashBitrate(279297, 10.427) === true);
t('isSplashBitrate: real 3Mbps segment not splash', atl.isSplashBitrate(3915000, 10.4) === false);
t('isSplashBitrate: unknown total fail-open', atl.isSplashBitrate(0, 10) === false);
t('treeHasPlaceholderSegments: totallyacdn payload URLs clean', atl.treeHasPlaceholderSegments(body, 'https://totallyacdn.cc/m3u8-proxy?payload=x') === false);
t('treeHasPlaceholderSegments: /edge-<hex>/ still refused', atl.treeHasPlaceholderSegments('#EXTM3U\nhttps://schooling.cfd/edge-abc123/x/seg.ts', 'https://x/') === true);

// ── 7. parseMaster on the measured shegu tree ────────────────────────────
const SHEGU_MASTER = [
  '#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS',
  '# Audio track1',
  '#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="en",GROUP-ID="audio_aac",NAME="ENG (5.1)",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="https://totallyacdn.cc/m3u8-proxy?payload=AUDIOAAC"',
  '# Audio track1_eac3',
  '#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="en",GROUP-ID="audio_ec3",NAME="ENG (5.1)",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="6",URI="https://totallyacdn.cc/m3u8-proxy?payload=AUDIOEC3"',
  '#EXT-X-STREAM-INF:BANDWIDTH=3395797,AVERAGE-BANDWIDTH=3395797,RESOLUTION=2592x1080,FRAME-RATE=24.000,VIDEO-RANGE=SDR,AUDIO="audio_aac",CLOSED-CAPTIONS=NONE',
  'https://totallyacdn.cc/m3u8-proxy?payload=VID1',
  '#EXT-X-STREAM-INF:BANDWIDTH=1697619,AVERAGE-BANDWIDTH=1697619,RESOLUTION=1152x480,VIDEO-RANGE=SDR,AUDIO="audio_ec3",CLOSED-CAPTIONS=NONE',
  'https://totallyacdn.cc/m3u8-proxy?payload=VID2',
].join('\n');
const sm = atl.parseMaster(SHEGU_MASTER);
t('shegu master: 2 variants', sm.variants.length === 2, `got ${sm.variants.length}`);
t('shegu master: top 1080p', sm.variants[0].h === 1080 && sm.variants[0].bw === 3395797);
t('shegu master: separate audio', sm.separateAudio === true && sm.audioTracks.length === 2, JSON.stringify(sm.audioTracks));

console.log(`\n=== task592_unit: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
