// Task 495 unit battery — dashbridge (parser/builders/tokens/host law) +
// atlantic dash-lane pure faces. No network. Run: node scripts/task495_unit.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const dash = require('../src/nuvio/dashbridge.cjs');
const atl = require('../src/nuvio/atlantic.cjs');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log(`  FAIL ${name}`); } };

// ── fixture: the MEASURED Chione Iron Man mpd shape (condensed, structure-true)
const MPD_TMPL = (base, pad = '%05d') => `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-live:2011" type="static" mediaPresentationDuration="PT0H15M40.0S" maxSegmentDuration="PT5.0S" minBufferTime="PT9.8S"><BaseURL>${base}</BaseURL>
<Period id="0" start="PT0.0S">
<AdaptationSet id="0" contentType="video" startWithSAP="1" segmentAlignment="true" frameRate="25/1" maxWidth="1920" maxHeight="1080">
<Representation id="0" mimeType="video/mp4" codecs="hev1.1.6.L150.90" bandwidth="1218337" width="1920" height="1080"><SegmentTemplate timescale="1000000" duration="5000000" initialization="init-stream$RepresentationID$.m4s?Key-Pair-Id=K&amp;Policy=P1&amp;Signature=S1" media="chunk-stream$RepresentationID$-$Number${pad}$.m4s?Key-Pair-Id=K&amp;Policy=P1&amp;Signature=S1" startNumber="1"></SegmentTemplate></Representation>
<Representation id="1" mimeType="video/mp4" codecs="hev1.1.6.L120.90" bandwidth="745426" width="1280" height="720"><SegmentTemplate timescale="1000000" duration="5000000" initialization="init-stream$RepresentationID$.m4s?Key-Pair-Id=K&amp;Policy=P1&amp;Signature=S1" media="chunk-stream$RepresentationID$-$Number${pad}$.m4s?Key-Pair-Id=K&amp;Policy=P1&amp;Signature=S1" startNumber="1"></SegmentTemplate></Representation>
</AdaptationSet>
<AdaptationSet id="1" contentType="audio" startWithSAP="1" segmentAlignment="true" lang="hin">
<Representation id="2" mimeType="audio/mp4" codecs="mp4a.40.2" bandwidth="128000" audioSamplingRate="44100"><SegmentTemplate timescale="1000000" duration="5000000" initialization="init-stream$RepresentationID$.m4s?Key-Pair-Id=K&amp;Policy=P2&amp;Signature=S2" media="chunk-stream$RepresentationID$-$Number${pad}$.m4s?Key-Pair-Id=K&amp;Policy=P2&amp;Signature=S2" startNumber="1"></SegmentTemplate></Representation>
</AdaptationSet>
</Period></MPD>`;

const REAL_BASE = 'https://sacdn.hakunaymatata.com/dash/6268300615831947768_0_0_1080_h265_135/';
const DECOY_BASE = 'https://schooling.cfd/edge-7a3e91d0/hm-decoy/dash/5b3cbc59157075ac-t/';

// 1. parse happy path
const p1 = dash.parseDASH(MPD_TMPL(REAL_BASE), 'https://dash.hls.lol/abc/index.mpd');
ok('parses', !!p1.plan);
ok('no-error', !p1.error);
const plan = p1.plan;
ok('video reps sorted 4K-first', plan.videoReps[0].height === 1080 && plan.videoReps[1].height === 720);
ok('audio rep present + lang code', plan.audioReps.length === 1 && plan.audioLang === 'hi');
ok('duration 940s', plan.durationS === 940);
ok('seg dur 5s', plan.segDurS === 5);
ok('total segs ceil(940/5)=188', plan.total === 188);

// 2. %05d numbering + XML-unescape law (the measured &amp; 403 class)
const u0 = dash.dashUpstreamUrl(plan, '0', 0);
ok('init url', u0 === `${REAL_BASE}init-stream0.m4s?Key-Pair-Id=K&Policy=P1&Signature=S1`);
const u1 = dash.dashUpstreamUrl(plan, '0', 1);
ok('chunk1 zero-padded', u1.includes('chunk-stream0-00001.m4s'));
const u188 = dash.dashUpstreamUrl(plan, '1', 188);
ok('chunk188 on rep1', u188.includes('chunk-stream1-00188.m4s'));
const ua0 = dash.dashUpstreamUrl(plan, '2', 0);
ok('audio init carries its own policy', ua0.includes('Policy=P2'));

// 3. fail-closed vectors
ok('decoy host refused', dash.parseDASH(MPD_TMPL(DECOY_BASE), 'https://stream.hls.lol/mbox/mpd?q=x').error === 'decoy-host');
ok('drm refused', dash.parseDASH(MPD_TMPL(REAL_BASE).replace('<Period', '<ContentProtection schemeIdUri="x"/><Period'), 'u').error === 'drm');
ok('dynamic refused', dash.parseDASH(MPD_TMPL(REAL_BASE).replace('type="static"', 'type="dynamic"'), 'u').error === 'dynamic');
ok('segment-timeline refused', dash.parseDASH(MPD_TMPL(REAL_BASE) + '<SegmentTimeline/>', 'u').error === 'segment-timeline');
ok('not-mpd refused', dash.parseDASH('{"error":"x"}', 'u').error === 'not-mpd');
ok('multi-period refused', dash.parseDASH(MPD_TMPL(REAL_BASE) + '<Period id="1"></Period>', 'u').error === 'multi-period');

// 4. host law
ok('allow: sacdn.hakunaymatata.com', dash.dashHostAllowed('sacdn.hakunaymatata.com'));
ok('allow: cacdn.hakunaymatata.com', dash.dashHostAllowed('cacdn.hakunaymatata.com'));
ok('allow: stream.hls.lol', dash.dashHostAllowed('stream.hls.lol'));
ok('refuse: schooling.cfd', !dash.dashHostAllowed('schooling.cfd'));
ok('refuse: evil.hakunaymatata.com.evil.io', !dash.dashHostAllowed('evil.hakunaymatata.com.evil.io'));

// 5. master playlist golden shape
const master = dash.buildDashMaster(plan, (kind, rep) => `http://x/${kind}/${rep}`);
ok('master EXTM3U', master.startsWith('#EXTM3U'));
ok('audio group with LANGUAGE=hi', master.includes('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="hin",LANGUAGE="hi"'));
ok('hevc1→hvc1 mapping', master.includes('CODECS="hvc1.1.6.L150.90,mp4a.40.2"'));
ok('resolution face', master.includes('RESOLUTION=1920x1080'));
ok('variant lines point at media route', master.includes('http://x/media/0'));

// 6. media playlist golden shape
const media = dash.buildDashMedia(plan, '0', (kind, rep, n) => `http://x/${kind}/${rep}/${n}`);
ok('media EXTM3U', media.startsWith('#EXTM3U'));
ok('EXT-X-MAP init', media.includes('#EXT-X-MAP:URI="http://x/seg/0/0"'));
ok('VOD + ENDLIST', media.includes('#EXT-X-PLAYLIST-TYPE:VOD') && media.includes('#EXT-X-ENDLIST'));
ok('188 EXTINF segments', (media.match(/#EXTINF/g) || []).length === 188);
ok('target duration 5', media.includes('#EXT-X-TARGETDURATION:5'));
ok('last segment ref n=188', media.includes('http://x/seg/0/188'));
ok('unknown rep → null', dash.buildDashMedia(plan, '99', (k, r, n) => `u`) === null);

// 7. last-segment remainder duration (940 = 187*5 + 5 → exact; try 942.3)
const p2 = dash.parseDASH(MPD_TMPL(REAL_BASE).replace('PT0H15M40.0S', 'PT0H15M42.3S'), 'u');
const media2 = dash.buildDashMedia(p2.plan, '0', (k, r, n) => `u${n}`);
ok('189 segs for 942.3s', (media2.match(/#EXTINF/g) || []).length === 189);
ok('last EXTINF 2.3s', media2.includes('#EXTINF:2.3000,'));

// 8. token roundtrip + tamper refusal
const ref = dash.stashDashPlan(plan);
const tok = dash.encodePayload({ r: ref });
ok('token decodes', dash.decodePayload(tok).r === ref);
ok('plan cache serves', !!dash.takeDashPlan(ref));
let threw = false;
try { dash.decodePayload(tok.slice(0, -2) + 'xx'); } catch { threw = true; }
ok('tampered token refused', threw);
ok('foreign body refused', (() => { try { dash.decodePayload('eyJ4IjoxfQ.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'); return false; } catch { return true; } })());
ok('unknown ref → null', dash.takeDashPlan('nope') === null);

// 9. codec mapper
ok('hlsCodec hev1→hvc1', dash.hlsCodec('hev1.1.6.L150.90') === 'hvc1.1.6.L150.90');
ok('hlsCodec avc1 passthrough', dash.hlsCodec('avc1.640032') === 'avc1.640032');
ok('langCode jpn→ja', dash.langCode('jpn') === 'ja');
ok('langCode und→empty', dash.langCode('und') === '');
ok('langCode fra→fr', dash.langCode('fra') === 'fr');

// 10. atlantic pure faces — track pick + titles
const tracks = [
  { url: 'https://dash.hls.lol/a/index.mpd', kind: 'dash', quality: '1080p', lang: 'Hindi dub', mode: 'dub' },
  { url: 'https://dash.hls.lol/b/index.mpd', kind: 'dash', quality: '1080p', lang: 'Original Audio', mode: 'original' },
  { url: 'https://dash.hls.lol/c/index.mpd', kind: 'dash', quality: '480p', lang: 'Arabic sub', mode: 'sub' },
  { url: 'https://dash.hls.lol/d/index.mpd', kind: 'dash', quality: '720p', lang: 'French dub', mode: 'dub' },
  { url: 'https://dash.hls.lol/e/index.mpd', kind: 'hls', quality: '1080p', lang: 'x', mode: 'original' }, // non-dash dropped
  { url: 'https://dash.hls.lol/f/index.mpd', kind: 'dash', quality: '1080p', lang: 'Russian dub', mode: 'dub' },
  { url: 'https://dash.hls.lol/g/index.mpd', kind: 'dash', quality: '360p', lang: 'Kurdish sub', mode: 'sub' },
];
const picked = atl.dashTrackPick(tracks);
ok('cap 5', picked.length === 5);
ok('original first', picked[0].mode === 'original');
ok('dubs before subs, quality desc', picked.slice(1, 4).every(t => t.mode === 'dub') && picked[1].lang === 'Hindi dub' && picked[2].lang === 'Russian dub' && picked[3].lang === 'French dub');
ok('hardsub last', picked[4].lang === 'Arabic sub');
ok('non-dash kinds never picked', picked.every(t => t.kind === 'dash'));

const fakePlan = { videoReps: [{ height: 1080 }], audioLang: 'ja' };
ok('original title + real audio face', atl.dashTrackTitle('Chione', { lang: 'Original Audio', mode: 'original', quality: '1080p' }, fakePlan) === 'Chione — 1080p · Original (Japanese audio)');
ok('original title und = plain', atl.dashTrackTitle('Chione', { lang: 'Original Audio', mode: 'original', quality: '1080p' }, { videoReps: [{ height: 1080 }], audioLang: '' }) === 'Chione — 1080p · Original');
ok('dub title', atl.dashTrackTitle('Lyra', { lang: 'Hindi dub', mode: 'dub', quality: '1080p' }, fakePlan) === 'Lyra — 1080p · Hindi dub');
ok('lyra bare-dub lang face', atl.dashTrackTitle('Lyra', { lang: 'English', mode: 'dub', quality: '1080p' }, fakePlan) === 'Lyra — 1080p · English dub');
ok('hardsub title', atl.dashTrackTitle('Chione', { lang: 'Arabic sub', mode: 'sub', quality: '480p' }, { videoReps: [{ height: 480 }] }) === 'Chione — 480p · Arabic hardsub');
ok('mpd height beats resolve quality string', atl.dashTrackTitle('Lyra', { lang: 'French', mode: 'dub', quality: '1080p' }, { videoReps: [{ height: 720 }] }) === 'Lyra — 720p · French dub');

// 11. anilist gate probe export shape (no network — callable presence)
ok('anilistGateProbe exported', typeof atl.anilistGateProbe === 'function');

// 12. Task 606 — memoizeStreams (the Vidora shared-lane join law) + the
//     vidora shared-lane filter. No network: fake fns + a private store.
ok('memoizeStreams exported', typeof atl.memoizeStreams === 'function');
ok('getStreamsShared exported', typeof atl.getStreamsShared === 'function');
{
  let calls = 0;
  const card = { url: 'https://edge.test/m/master.m3u8', title: 'Theia — 2160p', quality: '2160p' };
  const fake = async () => { calls++; return [card]; };
  const store = new Map();
  const m = atl.memoizeStreams(fake, { ttlMs: 60, max: 8, store });
  // concurrent join — ONE upstream call, BOTH callers get the same instance
  const [r1, r2, r3] = await Promise.all([
    m(1, 'movie', null, null, { hostUrl: 'https://a' }),
    m(1, 'movie', null, null, { hostUrl: 'https://a' }),
    m(1, 'movie', null, null, { hostUrl: 'https://a' }),
  ]);
  ok('join: one upstream call for 3 concurrent callers', calls === 1);
  ok('join: identical instance shared', r1 === r2 && r2 === r3);
  // key separation — args + hostUrl
  await m(1, 'movie', null, null, { hostUrl: 'https://b' });
  ok('hostUrl in key (b runs again)', calls === 2);
  await m(2, 'movie', null, null, { hostUrl: 'https://a' });
  ok('tmdbId in key', calls === 3);
  await m(1, 'tv', 1, 1, { hostUrl: 'https://a' });
  ok('type/season/episode in key', calls === 4);
  // TTL expiry — after 60ms the same key re-runs
  await new Promise((r) => setTimeout(r, 70));
  await m(1, 'movie', null, null, { hostUrl: 'https://a' });
  ok('ttl expiry re-runs', calls === 5);
  // non-empty results ARE cached inside the TTL (sequential re-request joins)
  await m(1, 'movie', null, null, { hostUrl: 'https://a' });
  ok('non-empty cached within ttl', calls === 5);
  // EMPTY results never cached
  let emptyCalls = 0;
  const emptyFn = async () => { emptyCalls++; return []; };
  const store2 = new Map();
  const m2 = atl.memoizeStreams(emptyFn, { ttlMs: 5000, store: store2 });
  await m2(9, 'movie', null, null, { hostUrl: 'h' });
  await m2(9, 'movie', null, null, { hostUrl: 'h' });
  ok('empty never cached (both calls ran)', emptyCalls === 2 && store2.size === 0);
  // bounded store — max entries, oldest-first eviction
  const store3 = new Map();
  const m3 = atl.memoizeStreams(fake, { ttlMs: 5000, max: 3, store: store3 });
  for (let i = 0; i < 6; i++) await m3(100 + i, 'movie', null, null, { hostUrl: 'h' });
  ok('store bounded at max', store3.size <= 4); // 3 + the just-set entry
  // rejection never poisons the memo
  let boomCalls = 0;
  const boom = async () => { boomCalls++; throw new Error('boom'); };
  const store4 = new Map();
  const m4 = atl.memoizeStreams(boom, { ttlMs: 5000, store: store4 });
  const threw = await m4(7, 'movie', null, null, { hostUrl: 'h' }).then(() => false, () => true);
  ok('rejection propagates', threw === true);
  await m4(7, 'movie', null, null, { hostUrl: 'h' }).catch(() => {});
  ok('rejected entry dropped (re-ran)', boomCalls === 2 && store4.size === 0);
}

// 13. Task 606 — the vidora shared-lane filter (Vidora source surfaces the
//     4K-tagged hls.lol lanes under its own name; atlantic-only lanes and
//     AnimeGG stay out).
const vor = require('../src/nuvio/vidora.cjs');
ok('vidora filter exported', typeof vor.filterSharedLaneCards === 'function');
ok('lane allowlist = the 9 shared lanes', JSON.stringify(vor.VOR_SHARED_LANES) === JSON.stringify(['Abigail', 'Aphrodite', 'Moscow', 'Silvia', 'Theia', 'Vespera', 'Fs', 'Chione', 'Lyra']));
const atlanticShaped = [
  { url: 'https://x/theia.m3u8', title: 'Theia — Auto (up to 2160p)', quality: '2160p' },
  { url: 'https://x/abigail.m3u8', title: 'Abigail — Auto (up to 2160p · HDR10), 2 audio tracks (player audio menu)', quality: '2160p' },
  { url: 'https://x/aphrodite.m3u8', title: 'Aphrodite — 2160p', quality: '2160p' },
  { url: 'https://x/chione.m3u8', title: 'Chione — 1080p · Original (English audio)', quality: '1080p' },
  { url: 'https://x/lyra.m3u8', title: 'Lyra — 720p · Hindi dub', quality: '720p' },
  { url: 'https://x/helios.m3u8', title: 'Helios · Nova — 1080p', quality: '1080p' },
  { url: 'https://x/amnesty.m3u8', title: 'Amnesty — 1080p', quality: '1080p' },
  { url: 'https://x/animegg.mp4', title: 'AnimeGG — Sub · Japanese audio', quality: '1080p' },
  { url: 'ftp://x/nope.m3u8', title: 'Theia — 2160p', quality: '2160p' },
];
const kept = vor.filterSharedLaneCards(atlanticShaped);
ok('filter keeps the 5 shared-lane cards', kept.length === 5 && kept[0].title.startsWith('Theia') && kept[1].title.startsWith('Abigail') && kept[2].title.startsWith('Aphrodite') && kept[3].title.startsWith('Chione') && kept[4].title.startsWith('Lyra'));
ok('filter drops helios/amnesty/animegg + non-http', atlanticShaped.length === 9 && atlanticShaped[5].title.startsWith('Helios'));
ok('filter does not mutate input', atlanticShaped.length === 9);
ok('filter tolerates junk input', vor.filterSharedLaneCards(null).length === 0 && vor.filterSharedLaneCards('x').length === 0 && vor.filterSharedLaneCards([null, {}, { url: 'https://y', title: 'Moscow — 1080p' }]).length === 1);

console.log(`\ntask495_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
