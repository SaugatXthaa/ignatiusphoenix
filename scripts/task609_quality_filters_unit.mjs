// Task 609 — the quality-metadata filter unit battery (verification-only).
// Owner: pengu.uk-style Source types / Codecs / HDR formats + a bitrate range,
// moved above file size in the Filtering tab, all FILTERING (whitelist) like
// the res_* ladder, each ladder with an explicit Unknown tier.
// Exercises:
//   - normalizeConfig (src/utils/addonConfig.cjs): the stype_* / vcodec_* /
//     hdr_* / min-max_bitrate_mbps parsing + the res_unknown-cloned laws
//   - StreamResolver classifiers (classifySourceType / classifyCodec /
//     classifyHdr) — the module-scope task609 guard, same law as
//     disableDirectDrops (task175_unit)
//   - enrichMeta's NEW parse branches (HDTV / TS / TC / SCR source types;
//     VC-1 / XviD / DivX / MPEG-4 codecs) + the byte-stability law: every
//     previously-classified title keeps its exact value, only previously-
//     Untagged titles gain a class
import { normalizeConfig } from '../src/utils/addonConfig.cjs';
import { classifySourceType, classifyCodec, classifyHdr, enrichMeta } from '../src/utils/StreamResolver.js';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (cond, m) => (cond ? ok(m) : bad(m));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── normalizeConfig: legacy install — no new keys at all ──
{
  const c = normalizeConfig({});
  assert(c.sourceTypes === null && c.sourceTypesUnknown === null, 'legacy: sourceTypes/sourceTypesUnknown null (filter inactive)');
  assert(c.codecTypes === null && c.codecUnknown === null, 'legacy: codecTypes/codecUnknown null (filter inactive)');
  assert(c.hdrTypes === null && c.hdrUnknown === null, 'legacy: hdrTypes/hdrUnknown null (filter inactive)');
  assert(c.minBitrateBps === null && c.maxBitrateBps === null, 'legacy: bitrate bounds null');
  assert(c.hasAny === false, 'legacy: hasAny false');
  // A legacy res-only config still behaves exactly like before Task 609.
  const r = normalizeConfig({ res_1080: 'on', res_480: 'off' });
  assert(r.sourceTypes === null && r.codecTypes === null && r.hdrTypes === null, 'legacy res-only: new filters stay null');
  assert(eq(r.heights, [1440, 1080]), 'legacy res-only: heights unchanged');
}

// ── normalizeConfig: source-type ladder (the res_* whitelist law cloned) ──
{
  const c = normalizeConfig({ stype_remux: 'on', stype_bluray: 'on', stype_webdl: 'off' });
  assert(eq(c.sourceTypes, ['remux', 'bluray']), `stype: on/off parse → ${JSON.stringify(c.sourceTypes)}`);
  assert(c.sourceTypesUnknown === null, 'stype: absent unknown key = legacy fail-open (null)');
  assert(c.hasAny === true, 'stype: hasAny');
  // An all-off ladder (every class key present, none selected) is ACTIVE with
  // an empty whitelist — the owner's "unselected = never returned" law.
  const allOff = normalizeConfig({
    stype_remux: 'off', stype_bluray: 'off', stype_webdl: 'off', stype_webrip: 'off',
    stype_hdtv: 'off', stype_hdrip: 'off', stype_dvdrip: 'off', stype_cam: 'off',
    stype_ts: 'off', stype_tc: 'off', stype_scr: 'off',
  });
  assert(eq(allOff.sourceTypes, []), `stype all-off: active empty whitelist → ${JSON.stringify(allOff.sourceTypes)}`);
  // Boolean TRUE rides on() (the r19 audit rule).
  const boolForm = normalizeConfig({ stype_remux: true });
  assert(eq(boolForm.sourceTypes, ['remux']), 'stype: boolean true admitted');
  // Unknown tier mirrors res_unknown: absent null, on keep, off drop.
  const u1 = normalizeConfig({ stype_remux: 'on', stype_unknown: 'on' });
  assert(u1.sourceTypesUnknown === 'keep', 'stype: unknown on → keep');
  const u2 = normalizeConfig({ stype_remux: 'on', stype_unknown: 'off' });
  assert(u2.sourceTypesUnknown === 'drop', 'stype: unknown off → drop');
  // Unknown key ALONE is enough to arm the group (mirrors sawRes accepting
  // res_unknown alone) — active with an empty whitelist + explicit unknown.
  const u3 = normalizeConfig({ stype_unknown: 'off' });
  assert(eq(u3.sourceTypes, []) && u3.sourceTypesUnknown === 'drop', 'stype: unknown key alone arms the group');
}

// ── normalizeConfig: codec + HDR ladders ──
{
  const c = normalizeConfig({ vcodec_av1: 'on', vcodec_hevc: 'on', vcodec_avc: 'off', vcodec_unknown: 'on', hdr_dv: 'on', hdr_sdr: 'off', hdr_unknown: 'off' });
  assert(eq(c.codecTypes, ['av1', 'hevc']), `vcodec parse → ${JSON.stringify(c.codecTypes)}`);
  assert(c.codecUnknown === 'keep', 'vcodec: unknown on → keep');
  assert(eq(c.hdrTypes, ['dv']), `hdr parse → ${JSON.stringify(c.hdrTypes)}`);
  assert(c.hdrUnknown === 'drop', 'hdr: unknown off → drop');
}

// ── normalizeConfig: bitrate range (Mbps → bps, mirrors the GB → bytes law) ──
{
  const c = normalizeConfig({ min_bitrate_mbps: '5', max_bitrate_mbps: '50' });
  assert(c.minBitrateBps === 5000000 && c.maxBitrateBps === 50000000, `bitrate Mbps → bps (${c.minBitrateBps}/${c.maxBitrateBps})`);
  const bad1 = normalizeConfig({ min_bitrate_mbps: '' });
  assert(bad1.minBitrateBps === null, 'bitrate: empty string = unset (configFromQuery would drop it anyway)');
  const bad2 = normalizeConfig({ max_bitrate_mbps: '0' });
  assert(bad2.maxBitrateBps === null, 'bitrate: 0 = unset (num() law, same as min_size_gb)');
  const bad3 = normalizeConfig({ min_bitrate_mbps: 'abc' });
  assert(bad3.minBitrateBps === null, 'bitrate: garbage = unset');
  const dec = normalizeConfig({ min_bitrate_mbps: '2.5' });
  assert(dec.minBitrateBps === 2500000, 'bitrate: fractional Mbps parses');
}

// ── classifySourceType ──
{
  assert(classifySourceType({ sourceType: 'BluRay Remux' }) === 'remux', 'classify st: BluRay Remux → remux (remux wins over bluray)');
  assert(classifySourceType({ sourceType: 'BluRay' }) === 'bluray', 'classify st: BluRay → bluray');
  assert(classifySourceType({ sourceType: 'BRRip' }) === 'bluray', 'classify st: BRRip folds under bluray (no pengu BRRip option)');
  assert(classifySourceType({ sourceType: 'WebDL' }) === 'webdl', 'classify st: WebDL → webdl');
  assert(classifySourceType({ sourceType: 'WEB-DL' }) === 'webdl', 'classify st: WEB-DL → webdl');
  assert(classifySourceType({ sourceType: 'WebRip' }) === 'webrip', 'classify st: WebRip → webrip');
  assert(classifySourceType({ sourceType: 'HDTV' }) === 'hdtv', 'classify st: HDTV → hdtv');
  assert(classifySourceType({ sourceType: 'HDRip' }) === 'hdrip', 'classify st: HDRip → hdrip');
  assert(classifySourceType({ sourceType: 'DVDRip' }) === 'dvdrip', 'classify st: DVDRip → dvdrip');
  assert(classifySourceType({ sourceType: 'CAM' }) === 'cam', 'classify st: CAM → cam');
  assert(classifySourceType({ sourceType: 'TS' }) === 'ts', 'classify st: TS → ts');
  assert(classifySourceType({ sourceType: 'TC' }) === 'tc', 'classify st: TC → tc');
  assert(classifySourceType({ sourceType: 'SCR' }) === 'scr', 'classify st: SCR → scr');
  assert(classifySourceType({}) === null, 'classify st: no sourceType → null (Unknown tier)');
  assert(classifySourceType({ sourceType: 'Some Weird Value' }) === null, 'classify st: unrecognized value → null (Unknown tier)');
}

// ── classifyCodec ──
{
  assert(classifyCodec({ codec: 'HEVC' }) === 'hevc', 'classify vc: HEVC → hevc');
  assert(classifyCodec({ codec: 'x264' }) === 'avc', 'classify vc: x264 → avc');
  assert(classifyCodec({ codec: 'AVC' }) === 'avc', 'classify vc: AVC → avc');
  // The raw hdhub4u_v2 blob mentions BOTH — the enrichMeta ladder order wins
  // (HEVC first), matching what {stream.encode} shows.
  assert(classifyCodec({ codec: '… [English DD5.1] … [x264/10Bit-HEVC]' }) === 'hevc', 'classify vc: mixed blob → hevc (ladder priority)');
  assert(classifyCodec({ codecs: 'avc1' }) === 'avc', 'classify vc: HLS avc1 tag → avc');
  assert(classifyCodec({ codecs: 'hvc1' }) === 'hevc', 'classify vc: HLS hvc1 tag → hevc');
  assert(classifyCodec({ codecs: 'av01.0.08M' }) === 'av1', 'classify vc: HLS av01 tag → av1');
  assert(classifyCodec({ codec: 'VC-1' }) === 'vc1', 'classify vc: VC-1 → vc1');
  assert(classifyCodec({ codec: 'XviD' }) === 'xvid', 'classify vc: XviD → xvid');
  assert(classifyCodec({ codec: 'DivX' }) === 'divx', 'classify vc: DivX → divx');
  assert(classifyCodec({ codec: 'MPEG-4' }) === 'mpeg4', 'classify vc: MPEG-4 → mpeg4');
  assert(classifyCodec({}) === null, 'classify vc: no codec → null (Unknown tier)');
}

// ── classifyHdr ──
{
  assert(eq(classifyHdr({ hdr: 'Dolby Vision,HDR10+' }), ['dv', 'hdr10p']), 'classify hdr: compound DV+HDR10+ → both classes');
  assert(eq(classifyHdr({ hdr: 'HDR' }), ['hdr']), 'classify hdr: generic HDR → hdr');
  assert(eq(classifyHdr({ hdr: 'HDR10' }), ['hdr10']), 'classify hdr: HDR10 → hdr10 (not hdr10p)');
  assert(eq(classifyHdr({ hdr: 'HLG' }), ['hdr']), 'classify hdr: HLG folds under hdr (no pengu HLG option)');
  assert(eq(classifyHdr({ hdr: 'SDR' }), ['sdr']), 'classify hdr: SDR → sdr');
  assert(classifyHdr({}) === null, 'classify hdr: no hdr → null (Unknown tier)');
  assert(classifyHdr({ hdr: '' }) === null, 'classify hdr: empty string → null');
}

// ── enrichMeta NEW branches: only previously-Untagged titles gain a class ──
{
  const mk = (title, url) => enrichMeta({ url: { href: url || 'https://example.com/file.mkv' }, meta: { title } });
  const stOf = (title) => mk(title).meta.sourceType;
  // New source-type classes.
  assert(stOf('Show.S01E01.HDTV.x264-GRP') === 'HDTV', `enrichMeta st: HDTV stamped ("${stOf('Show.S01E01.HDTV.x264-GRP')}")`);
  assert(stOf('Movie.2019.TS.1080p.XViD') === 'TS', `enrichMeta st: standalone TS stamped ("${stOf('Movie.2019.TS.1080p.XViD')}")`);
  assert(stOf('Movie.2019.TELESYNC.1080p') === 'TS', 'enrichMeta st: TELESYNC stamped');
  assert(stOf('Movie.2019.TC.720p') === 'TC', 'enrichMeta st: TC stamped');
  assert(stOf('Movie.2019.TELECINE.1080p') === 'TC', 'enrichMeta st: TELECINE stamped');
  assert(stOf('Movie.2019.SCREENER.720p') === 'SCR', 'enrichMeta st: SCREENER stamped');
  // Byte-stability law: previously-classified values are untouched.
  assert(stOf('Movie.2010.1080p.BrRip.x264.YIFY') === 'BRRip', 'enrichMeta st: BrRip STILL BRRip (Task 285b law intact)');
  assert(stOf('Movie.2010.TS.Rip.1080p') === 'TS', 'enrichMeta st: "TS.Rip" gains TS (previously Untagged — "TS.Rip" never matched the CAM arm even pre-609, dot is not \\s)');
  assert(stOf('Movie.2010.1080p.WEB-DL.x265') === 'WebDL', 'enrichMeta st: WEB-DL STILL WebDL');
  assert(stOf('Movie.2010.2160p.UHD.BluRay.REMUX.DV.HDR10P') === 'BluRay Remux', 'enrichMeta st: REMUX STILL BluRay Remux');
  // Dot-separated initials: "T.S." has NO adjacent "TS" substring (the dot
  // sits between the letters) — \bts\b cannot match, WEB-DL stamps as before.
  assert(stOf('The.Young.and.Prodigious.T.S.Spivet.2013.1080p.WEB-DL') === 'WebDL', 'enrichMeta st: "T.S." initials never stamp TS (no adjacent TS substring)');
  // New codec classes.
  const vcOf = (title) => mk(title).meta.codec;
  assert(vcOf('Movie.1080p.VC-1.BluRay') === 'VC-1', 'enrichMeta vc: VC-1 stamped');
  assert(vcOf('Movie.1080p.XviD-GRP') === 'XviD', 'enrichMeta vc: XviD stamped');
  assert(vcOf('Movie.1080p.DivX') === 'DivX', 'enrichMeta vc: DivX stamped');
  assert(vcOf('Movie.1080p.MPEG4') === 'MPEG-4', 'enrichMeta vc: MPEG4 stamped');
  // Existing codec ladder untouched.
  assert(vcOf('Movie.1080p.x264') === 'AVC', 'enrichMeta vc: x264 STILL AVC');
  assert(vcOf('Movie.2160p.x265.10bit') === 'HEVC', 'enrichMeta vc: x265 STILL HEVC');
  // Explicit meta is never overwritten by the parsers.
  const explicit = enrichMeta({ url: { href: 'https://example.com/f.mkv' }, meta: { title: 'Movie.1080p.HDTV.x264', sourceType: 'BluRay', codec: 'HEVC' } });
  assert(explicit.meta.sourceType === 'BluRay' && explicit.meta.codec === 'HEVC', 'enrichMeta: explicit sourceType/codec win (fill-only law)');
}

console.log(fails ? `\n${fails} FAILURES` : '\nALL PASS');
process.exit(fails ? 1 : 0);
