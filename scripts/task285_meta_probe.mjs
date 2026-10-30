// Task 285 — unit probe of the enriched-metadata additions:
//   enrichMeta: new tags / audio codecs / GiB sizes / dot-channels / new
//   languages / duration / bitrate estimate
//   metaProbe: parseHlsAudioGroups + audioCodecFromCodecsAttr + hlsAudioMeta
//   buildTitle: bitrate-estimate render + Subs line
// Run: node scripts/task285_meta_probe.mjs
import { enrichMeta, StreamResolver } from '../src/utils/StreamResolver.js';

let pass = 0, fail = 0;
const ok = (c, n, d = '') => { if (c) { pass++; console.log(`PASS ${n}${d ? ' :: ' + d : ''}`); } else { fail++; console.log(`FAIL ${n}${d ? ' :: ' + d : ''}`); } };

const enrich = (title, releaseName, base = {}) => {
  const r = { meta: { title, ...(releaseName ? { releaseName } : {}), ...base }, url: new URL('https://example.com/file.mkv') };
  enrichMeta(r);
  return r.meta;
};

// ── enrichMeta additions ──
{
  const m = enrich('Movie.2024.2160p.HEVC ~FraMeSToR', null, { height: 2160 });
  ok(m.releaseGroup === 'FraMeSToR', 'release group: tilde contract (unchanged)', m.releaseGroup);
}
{
  const m = enrich('Movie.2024.2160p.BluRay.REMUX.HEVC.DTS-HD.MA.5.1.HDR10.GER-ENG', null, { height: 2160 });
  ok(m.audioCodec === 'DTS-HD MA', 'audioCodec: DTS-HD MA parsed', m.audioCodec);
  ok(m.audioChannels === '5.1', 'channels: dot-form 5.1 parsed', m.audioChannels);
  ok(m.countryCodes?.includes('de') && m.countryCodes?.includes('en'), 'languages: GER-ENG parsed', JSON.stringify(m.countryCodes));
  ok(m.hdr === 'HDR10', 'hdr: plain HDR10 parsed (was missed before)', m.hdr);
}
{
  const m = enrich('Movie.1960.1080p.BW.CRITERION.DV.x264', null);
  ok(m.specialTags?.includes('B&W'), 'tag: B&W (BW token)', m.specialTags);
  ok(m.hdr === 'Dolby Vision', 'hdr: DV still parsed', m.hdr);
}
{
  const m = enrich('Movie.2024.1080p.Black.and.White.EXTENDED.UNCENSORED.REMASTERED.PROPER', null);
  ok(m.specialTags?.includes('B&W') && m.specialTags?.includes('EXTENDED') && m.specialTags?.includes('UNCENSORED') && m.specialTags?.includes('REMASTERED') && m.specialTags?.includes('PROPER'), 'tags: black-and-white (dot form) + edition set', m.specialTags);
}
{
  const m = enrich('Movie.2024.2160p.Censored.REMIXED.UPSCALED.Open.Matte.60FPS.DUBBED', null);
  ok(m.specialTags?.includes('CENSORED') && m.specialTags?.includes('REMIXED') && m.specialTags?.includes('UPSCALED') && m.specialTags?.includes('Open Matte') && m.specialTags?.includes('60FPS') && m.specialTags?.includes('DUBBED'), 'tags: censored/remixed/upscaled/open-matte/60fps/dubbed', m.specialTags);
}
{
  const m = enrich('Movie.2024.1080p.Opus.2.0.FLAC', null);
  ok(m.audioCodec === 'Opus' || m.audioCodec === 'FLAC', 'audioCodec: opus/flac ladder', m.audioCodec);
}
{
  const m = enrich('Movie.2024.720p.DTS-X.7.1', null);
  ok(m.audioCodec === 'DTS-X', 'audioCodec: DTS-X distinct', m.audioCodec);
  ok(m.audioChannels === '7.1', 'channels: 7.1 dot-form', m.audioChannels);
}
{
  const m = enrich('Movie.2024.1080p.WEB-DL', 'Movie.2024.1080p.WEB-DL.DDP5.1.H.264[16.62 GiB]-GROUP');
  ok(m.bytes != null && Math.abs(m.bytes - 16.62 * 1024 ** 3) < 1024, 'size: GiB parsed from releaseName', `${(m.bytes / 1024 ** 3).toFixed(2)} GiB`);
  ok(m.audioCodec === 'DD+', 'audioCodec: DDP5.1 from releaseName', m.audioCodec);
  ok(m.audioChannels === '5.1', 'channels: DDP5.1 dot-form', m.audioChannels);
}
{
  // bitrate estimate: real bytes + parsed runtime
  const m = enrich('Movie.2024.1080p.WEB-DL.96min', null, { bytes: 6.7 * 1024 ** 3 });
  ok(m.durationMinutes === 96, 'duration: 96 min parsed', String(m.durationMinutes));
  const expect = Math.round((6.7 * 1024 ** 3 * 8) / (96 * 60));
  ok(m.bitrateEstimate === expect, 'bitrateEstimate computed', `${(m.bitrateEstimate / 1e6).toFixed(2)} Mbps`);
}
{
  // PAN-scan guards: no false punjabi
  const m1 = enrich('Movie.2024.1080p.PAN.SCAN.DVDRip', null);
  ok(!m1.countryCodes?.includes('pa'), 'languages: PAN.SCAN does not become Punjabi', JSON.stringify(m1.countryCodes));
  const m2 = enrich('Movie.2024.PAN&SCAN.720p', null);
  ok(!m2.countryCodes?.includes('pa'), 'languages: PAN&SCAN guard', JSON.stringify(m2.countryCodes));
}

// ── metaProbe additions ──
{
  const mod = await import('../src/utils/metaProbe.js');
  const { parseHlsAudioGroups, audioCodecFromCodecsAttr, hlsAudioMeta, parseHlsVariants } = mod.__internals;
  const manifest = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",NAME="English",LANGUAGE="en",DEFAULT=YES,CHANNELS="2"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",NAME="Hindi",LANGUAGE="hi",CHANNELS="6"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",NAME="Commentary",CHANNELS="2/6"',
    '#EXT-X-STREAM-INF:BANDWIDTH=17600000,RESOLUTION=3840x2160,CODECS="hvc1.2.4.L153.B0,ec-3"',
    'v1.m3u8',
  ].join('\n');
  const groups = parseHlsAudioGroups(manifest);
  ok(groups.length === 3, 'audio groups: 3 parsed', JSON.stringify(groups));
  ok(groups[0].lang === 'en' && groups[0].channels === '2.0' && groups[0].isDefault, 'group: en 2.0 default', JSON.stringify(groups[0]));
  ok(groups[1].lang === 'hi' && groups[1].channels === '5.1', 'group: hi 5.1', JSON.stringify(groups[1]));
  ok(groups[2].channels === '5.1', 'group: 2/6 RFC form → 5.1', JSON.stringify(groups[2]));
  ok(parseHlsVariants(manifest).length === 1, 'variants parse unchanged', '1');
  ok(audioCodecFromCodecsAttr('hvc1.2.4.L153.B0,ec-3') === 'DD+', 'audioCodec attr: ec-3 → DD+');
  ok(audioCodecFromCodecsAttr('avc1.640028,mp4a.40.2') === 'AAC', 'audioCodec attr: mp4a.40.2 → AAC');
  ok(audioCodecFromCodecsAttr('hvc1,opus') === 'Opus', 'audioCodec attr: opus');
  ok(audioCodecFromCodecsAttr('hvc1') === null, 'audioCodec attr: video-only → null');
  const audio = hlsAudioMeta(groups, 'hvc1.2.4.L153.B0,ec-3');
  ok(audio.audioCodec === 'DD+', 'hlsAudioMeta: codec', JSON.stringify(audio));
  ok(Array.isArray(audio.audioLangCodes) && audio.audioLangCodes.join(',') === 'en,hi', 'hlsAudioMeta: langs', JSON.stringify(audio.audioLangCodes));
  ok(audio.audioChannels === '2.0', 'hlsAudioMeta: default-group channels win', audio.audioChannels);
  ok(hlsAudioMeta([], null) === null, 'hlsAudioMeta: nothing → null');
}

// ── buildTitle additions ──
{
  const proto = StreamResolver.prototype;
  const t1 = proto.buildTitle({ meta: { title: 'Movie (2024)', bytes: 6.7 * 1024 ** 3, durationMinutes: 96, bitrateEstimate: Math.round((6.7 * 1024 ** 3 * 8) / (96 * 60)) }, label: 'Src' });
  // Task 302 re-pin: the default card now renders through the formatter's
  // formatSmartBitrate (auto-unit, precision-adaptive). 6.7GiB/96min =
  // 9,989,745 bps → "~9.99 Mbps" (was the old one-decimal "~10.0 Mbps").
  ok(/~9\.99 Mbps/.test(t1), 'buildTitle: bitrate estimate renders', t1.replace(/\n/g, ' | ').slice(0, 120));
  const t2 = proto.buildTitle({ meta: { title: 'Movie (2024)', subtitles: [{ lang: 'en' }, { lang: 'ar' }, { lang: 'hi' }, { lang: 'ko' }, { lang: 'ja' }] }, label: 'Src' });
  ok(/Subs: /.test(t2) && /\+\d more/.test(t2), 'buildTitle: Subs line with +N more', (t2.split('\n').find((l) => l.startsWith('Subs:')) || '').slice(0, 80));
  const t3 = proto.buildTitle({ meta: { title: 'Movie (2024)' }, label: 'Src' });
  ok(!/Subs: /.test(t3), 'buildTitle: no Subs line without tracks');
  const t4 = proto.buildTitle({ meta: { title: 'Movie (2024)', specialTags: 'EXTENDED, REMASTERED', streamingPlatform: 'Netflix' }, label: 'Src' });
  ok(/📌/.test(t4) && /EXTENDED/.test(t4), 'buildTitle: specialTags still render', (t4.split('\n').find((l) => l.includes('📌')) || '').slice(0, 80));
}

// ── Task 285b: per-source API mining grammar (playimdb file_name class) ──
{
  // Mutiny file_name — measured upstream payload 2026-10-15
  const m = enrich('Mutiny (2026) — Server 1', 'Mutiny.2026.1080p.WEBRip.x264.AAC5.1-[YTS.GG - YTS.BZ].mp4');
  ok(m.audioCodec === 'AAC', '285b: AAC5.1 digit-adjacent codec parsed', m.audioCodec);
  ok(m.audioChannels === '5.1', '285b: AAC5.1 channels parsed', m.audioChannels);
  ok(m.sourceType === 'WebRip', '285b: WEBRip sourceType', m.sourceType);
  ok(m.codec === 'AVC', '285b: x264 → AVC', m.codec);
  ok(m.releaseGroup === 'YTS.GG - YTS.BZ', '285b: trailing bracket group', m.releaseGroup);
  ok(m.height === 1080, '285b: height from releaseName', String(m.height));
}
{
  // Inception file_name — measured upstream payload 2026-10-15
  const m = enrich('Inception (2010) — Server 2', 'Inception.2010.1080p.BrRip.x264.YIFY.mp4');
  ok(m.sourceType === 'BRRip', '285b: BrRip → BRRip sourceType (new class)', m.sourceType);
  ok(m.codec === 'AVC', '285b: x264 → AVC (inception)', m.codec);
  // Task 285c CONTRACT CHANGE: dot-form trailing groups now parse — the
  // playimdb movie sweep measured "…x264.YIFY.mp4" (YIFY ships dot-form,
  // YTS ships bracket-form; both are real groups).
  ok(m.releaseGroup === 'YIFY', '285b→c: YIFY dot-form IS a group now (285c sweep)', m.releaseGroup);
}
{
  // bracket guard: metadata brackets never surface as groups
  const m1 = enrich('Movie.2024.1080p.WEB-DL', 'Movie.2024.1080p.WEB-DL.DDP5.1.[Hindi 5.1].mp4');
  ok(m1.releaseGroup == null, '285b: [Hindi 5.1] denied as group', m1.releaseGroup);
  const m2 = enrich('Movie.2024.1080p.WEB-DL', 'Movie.2024.1080p.WEBRip.[1080p].mp4');
  ok(m2.releaseGroup == null, '285b: [1080p] denied as group', m2.releaseGroup);
  const m3 = enrich('Movie.2024.1080p.WEB-DL', 'Movie.2024.1080p.WEB-DL.[EVO].mp4');
  ok(m3.releaseGroup === 'EVO', '285b: [EVO] real group passes', m3.releaseGroup);
}

// ── Task 285b: probeDirectFileSize 428 → no-Range retry ──
{
  const mod = await import('../src/utils/metaProbe.js');
  const { probeDirectFileSize } = mod.__internals;
  const realFetch = globalThis.fetch;
  try {
    let calls = [];
    globalThis.fetch = async (url, init = {}) => {
      calls.push(String(init.headers?.Range || 'no-range'));
      if (init.headers?.Range) {
        return new Response('no', { status: 428, headers: { 'content-type': 'text/html' } });
      }
      return new Response(null, { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': '123456789' } });
    };
    const got = await probeDirectFileSize('https://cdn.example/file.mp4', 4000, null);
    ok(got && got.bytes === 123456789, '285b probe: 428 → no-Range retry → 200 CL size', JSON.stringify(got));
    ok(calls.length === 2 && calls[0] !== 'no-range' && calls[1] === 'no-range', '285b probe: two calls, second without Range', JSON.stringify(calls));
    // Range-honoring host: unchanged single-call 206 path
    calls = [];
    globalThis.fetch = async (url, init = {}) => {
      calls.push('r');
      return new Response(null, { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-1/987654321' } });
    };
    const got2 = await probeDirectFileSize('https://cdn.example/file2.mp4', 4000, null);
    ok(got2 && got2.bytes === 987654321 && calls.length === 1, '285b probe: 206 path unchanged (single call)', JSON.stringify(got2));
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ── Task 285c: series sweep grammar (SPACE-form episode file_names) ──
{
  // One Piece S01E01 — measured playimdb tv payload 2026-10-15
  const op = enrich('One Piece — S01 E01', 'One Piece (1999) S01E01 (1080p HULU WEB-DL H264 SDR AAC 2.0 English - HONE).mkv');
  ok(op.audioCodec === 'AAC', '285c series: AAC codec (space form)', op.audioCodec);
  ok(op.audioChannels === '2.0', '285c series: "AAC 2.0" channels', op.audioChannels);
  ok(op.sourceType === 'WebDL', '285c series: WEB-DL sourceType', op.sourceType);
  ok(op.streamingPlatform === 'Hulu', '285c series: HULU platform', op.streamingPlatform);
  ok(op.releaseGroup === 'HONE', '285c series: paren-tail group HONE', op.releaseGroup);
  ok(op.countryCodes?.includes('en'), '285c series: English audio lang', JSON.stringify(op.countryCodes));
  // Attack on Titan S01E01 — measured
  const aot = enrich('AoT — S01 E01', 'Attack.on.Titan.S01E01.To.You,.After.2,000.Years.1080p.BluRay.Dual-Audio.DD+.2.0.X265-Ralphy.mkv');
  ok(aot.audioCodec === 'DD+', '285c series: DD+ codec', aot.audioCodec);
  ok(aot.audioChannels === '2.0', '285c series: DD+.2.0 channels', aot.audioChannels);
  ok(aot.sourceType === 'BluRay', '285c series: BluRay sourceType', aot.sourceType);
  ok(/DUAL/.test(aot.specialTags || ''), '285c series: Dual-Audio → DUAL tag', aot.specialTags);
  ok(aot.releaseGroup === 'Ralphy', '285c series: hyphen-tail group Ralphy', aot.releaseGroup);
  // Breaking Bad S01E01 — measured: DD5.1 digit-adjacent + trailing digit token
  const bb = enrich('Breaking Bad — S01 E01', 'Breaking.Bad.S01E01.Pilot.1080p.WEB.DL.DD5.1.H.264.mkv');
  ok(bb.audioCodec === 'DD', '285c series: DD5.1 → DD codec (was missed)', bb.audioCodec);
  ok(bb.audioChannels === '5.1', '285c series: DD5.1 → 5.1 channels', bb.audioChannels);
  ok(bb.releaseGroup == null, '285c series: trailing "H.264" denied as group (digit)', bb.releaseGroup);
  // Dot-form group + negatives
  const yify = enrich('Inception.2010.1080p.BrRip.x264.YIFY.mp4', null);
  ok(yify.releaseGroup === 'YIFY', '285c series: dot-form group YIFY', yify.releaseGroup);
  const n1 = enrich('Movie.2024.1080p.WEB-DL.mp4', null);
  ok(n1.releaseGroup == null, '285c series: WEB-DL tail denied as group', n1.releaseGroup);
  const n2 = enrich('Movie.2024.1080p.x264.mp4', null);
  ok(n2.releaseGroup == null, '285c series: x264 tail denied as group', n2.releaseGroup);
  const n3 = enrich('Movie.2024.1080p.PROPER.mkv', null);
  ok(n3.releaseGroup == null, '285c series: PROPER tail denied as group', n3.releaseGroup);
}

// ── Task 285c: explicit kbps token (RiveStream PrimeVids measured) ──
{
  const m = enrich('Inception (2010) [Rive primevids 1280x536 720p 23.974fps ~1117kbps multi]', null);
  ok(m.bitrateEstimate === 1117000, '285c kbps: explicit token parsed', String(m.bitrateEstimate));
  const t = StreamResolver.prototype.buildTitle({ meta: { title: 'Movie', bitrateEstimate: 1117000 }, label: 'Src' });
  // Task 302 re-pin: same smart-bitrate render — 1,117,000 bps → "~1.12 Mbps"
  // (precision-adaptive; the old one-decimal form was "~1.1 Mbps").
  ok(/~1\.12 Mbps/.test(t), '285c kbps: renders ~1.12 Mbps', (t.split('\n').find((l) => l.includes('Mbps')) || '').slice(0, 60));
  const m2 = enrich('Movie 64kbps audio', null);
  ok(m2.bitrateEstimate == null, '285c kbps: sub-100 audio bitrate denied', String(m2.bitrateEstimate));
  // PT-BR token (AnimesDigital measured)
  const m3 = enrich('One Piece (1999) · EP1 [PT-BR DUB]', null);
  ok(m3.countryCodes?.includes('pt'), '285c lang: PT-BR → pt', JSON.stringify(m3.countryCodes));
}

// ── Task 285c: AniSnatch per-card audioTracks → countryCodes override ──
{
  const { buildStreamResults } = await import('../src/source/nuvioHelpers.js');
  // Mirrors AniSnatch.js's Task-285c mapping (the live wiring is E2E-checked
  // by the boot probe; here we verify the buildStreamResults override path).
  const mapAudio = (lang) => String(lang).split(',').map((t) => t.trim().replace(/(^|\s)\w/g, (c) => c.toUpperCase())).filter(Boolean);
  const mk = (url, lang) => ({
    url, quality: '1080p', title: 'One Piece (1999) — card', name: 'PhoeniX · 1080p · AniSnatch · Pika',
    headers: { Referer: 'https://anisnatch.top/home' },
    ...(lang && { audioTracks: mapAudio(lang) }),
  });
  const rs = buildStreamResults({
    streams: [mk('https://v1.z0r0.top/sub.m3u8', 'japanese'), mk('https://v1.z0r0.top/dub.m3u8', 'english')],
    title: 'One Piece (1999)', sourceId: 'anisnatch', sourceLabel: 'AniSnatch', countryCodes: ['multi', 'ja', 'en'], ctx: {},
  });
  const subCard = rs.find((r) => r.url.href.includes('sub.m3u8'));
  const dubCard = rs.find((r) => r.url.href.includes('dub.m3u8'));
  ok(subCard?.meta?.countryCodes?.includes('ja') && !subCard.meta.countryCodes.includes('en'), '285c anisnatch: SUB card per-card audio (ja only)', JSON.stringify(subCard?.meta?.countryCodes));
  ok(dubCard?.meta?.countryCodes?.includes('en') && !dubCard.meta.countryCodes.includes('ja'), '285c anisnatch: DUB card per-card audio (en only)', JSON.stringify(dubCard?.meta?.countryCodes));
}

console.log(`\nTASK285 META PROBE: ${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
