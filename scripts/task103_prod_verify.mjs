#!/usr/bin/env node
// Task 103 prod verify — wait for v=106 deployment, then verify the formatter
// page upgrade end-to-end on the live service.
import zlib from 'node:zlib';

const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};
const seg = (cfg) => 'z' + zlib.deflateRawSync(JSON.stringify(cfg)).toString('base64url');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postPreview(body) {
  const r = await fetch(BASE + '/api/formatter-preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function main() {
  console.log('── waiting for v=106 deployment ──');
  let html = '';
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(BASE + '/configure', { headers: { 'Cache-Control': 'no-store' } });
      html = await r.text();
      if (html.includes('v=106')) break;
    } catch { /* retry */ }
    await sleep(15000);
  }
  ok(html.includes('v=106'), 'configure.html serves v=106 assets');
  ok(html.includes('v=106"') && !html.includes('v=105"'), 'both css+js bumped');

  console.log('── 1. endpoint live + legacy built-ins ──');
  const legacy = await postPreview({});
  ok(legacy.ok === true && Array.isArray(legacy.samples) && legacy.samples.length === 4, '4 built-in samples', JSON.stringify(legacy.samples?.length));
  ok(legacy.samples?.[0]?.name?.startsWith('🐦‍🔥 PhoeniX'), 'native name shape', JSON.stringify(legacy.samples?.[0]?.name));
  ok(!legacy.samples?.[0]?.description?.includes('🔗 undefined'), 'no "undefined" footer in native preview', JSON.stringify(legacy.samples?.[0]?.description?.slice(-40)));

  console.log('── 2. Default pair === native (byte-exact through prod engine) ──');
  const pair = await postPreview({ name: '{stream.provider}', description: '{stream.fullTitle}' });
  ok(JSON.stringify(pair.samples) === JSON.stringify(legacy.samples), 'pair output identical to native for all built-ins');

  console.log('── 3. same-to-same scenario → Torrentio shows itself ──');
  const scenario = {
    label: 'Movie',
    meta: {
      height: 2160, bytes: 62500000000, folderSize: 125000000000, duration: 9120000,
      title: 'Sample Movie', sourceType: 'BluRay', codec: 'HEVC', audioCodec: 'TrueHD Atmos',
      audioChannels: '7.1', hdr: 'DV', releaseGroup: 'GROUP', format: 'mkv',
      countryCodes: ['en', 'it'], subtitles: [],
      filename: 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv',
      folderName: 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP',
      year: '2024', indexer: 'RARBG', seeders: 125, age: '10d', message: 'This is a message',
      infoHash: '', streamType: 'debrid', library: false, private: false, freeleech: false,
      preloading: false, regexMatched: '', regexScore: 25, maxRegexScore: 50, seMatched: '',
      seScore: 150, maxSeScore: 100, rankedRegexMatched: [], rseMatched: [], seadex: false, seadexBest: false,
    },
    stream: { name: '', title: '' },
    url: 'https://cdn.example.com/Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv',
    requestType: 'movie', requestId: 'tt0000001',
    addonName: 'Torrentio',
    service: null,
    addon: { presetId: 'custom', manifestUrl: 'http://localhost:2000/manifest.json' },
    metadata: {
      type: 'movie', isAnime: false, title: 'Sample Movie', titles: ['Sample Movie', 'Sample Movie Alt Title'],
      year: 2024, yearEnd: null, season: null, episode: null, episodeTitles: [], genres: ['Action', 'Thriller'],
      runtime: 120, episodeRuntime: null, absoluteEpisode: null, relativeAbsoluteEpisode: null,
      originalLanguage: 'English', country: 'US', latestSeason: null, daysSinceRelease: 30,
      daysSinceFirstAired: null, daysSinceLastAired: null, hasNextEpisode: false,
      daysUntilNextEpisode: null, anilistId: null, malId: null, hasSeaDex: false,
    },
  };
  const t = await postPreview({
    name: '{stream.proxied["🕵️‍♂️ "||""]}{stream.private["🔑 "||""]}{stream.type::=p2p["[P2P] "||""]}{service.id::exists["[{service.shortName}"||""]}{service.cached["+] "||" download] "]}{addon.name} {stream.resolution::exists["{stream.resolution}"||"Unknown"]}\n{?{stream.visualTags::join(\' | \')}?}',
    description: 'x',
    samples: [scenario],
  });
  ok(t.ok && t.samples[0].name.includes('Torrentio 2160p'), 'Torrentio preset renders its own addon name', JSON.stringify(t.samples?.[0]?.name));

  console.log('── 4. scenario surface through prod engine ──');
  const probe = JSON.parse(JSON.stringify(scenario));
  probe.meta.streamType = 'p2p';
  probe.service = { id: 'realdebrid', cached: true };
  const e = await postPreview({
    name: '{stream.type}|{service.shortName}:{service.cached}|{stream.seeders}|{stream.ageHours}|{metadata.queryType}|{stream.year}',
    description: 'x',
    samples: [probe],
  });
  const row = e.samples[0].name.split('|');
  ok(row[0] === 'p2p' && row[1] === 'RD:true' && row[2] === '125', 'type/service/seeders', JSON.stringify(e.samples?.[0]?.name));
  ok(row[3] === '240' && row[4] === 'movie' && row[5] === '2024', 'ageHours/queryType/string year', JSON.stringify(e.samples?.[0]?.name));

  console.log('── 5. hostile input fails open ──');
  const hostile = JSON.parse(JSON.stringify(scenario));
  hostile.meta.streamType = 'javascript:alert(1)';
  hostile.service = { id: 'nope', cached: 'yes' };
  const h = await postPreview({ name: '{stream.type}|{service.shortName}', description: 'x', samples: [hostile] });
  const hrow = h.samples[0].name.split('|');
  ok(hrow[0] === 'http' && hrow[1] === '', 'hostile type/service collapse to defaults', JSON.stringify(h.samples?.[0]?.name));

  console.log('── 6. real streams: Default-pair config renders native cards ──');
  const pairCfg = seg({ formatter_name: '{stream.provider}', formatter_description: '{stream.fullTitle}' });
  const emptyCfg = seg({});
  const u1 = `${BASE}/${encodeURIComponent(pairCfg)}/stream/movie/tt1375666.json`;
  const u2 = `${BASE}/${encodeURIComponent(emptyCfg)}/stream/movie/tt1375666.json`;
  // resilient fetch: a rolling deploy can answer with an HTML error page
  const getStreams = async (url) => {
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(url);
        const ct = r.headers.get('content-type') || '';
        if (r.status === 200 && ct.includes('application/json')) {
          const body = await r.json();
          return body?.streams || [];
        }
      } catch { /* retry */ }
      await sleep(6000);
    }
    return [];
  };
  let a = await getStreams(u1);
  let b = await getStreams(u2);
  // one parity retry — upstream convergence windows flap both sides (Task 102 class)
  if (a.length && b.length && a.length !== b.length) {
    await sleep(5000);
    b = await getStreams(u2);
    if (a.length !== b.length) a = await getStreams(u1);
  }
  if (!a.length || !b.length) await sleep(8000);
  ok(a.length > 0 && b.length > 0, 'both configs return cards', `pair=${a.length} native=${b.length}`);
  ok(a.length === b.length, 'count parity', `${a.length} vs ${b.length}`);
  ok(a.every((s) => s.name?.startsWith('🐦‍🔥 PhoeniX')), 'pair cards are native-look', JSON.stringify(a[0]?.name));
  ok(a.every((s) => !/\{(?:stream|addon|service|metadata)\./.test(s.name + s.title)), 'zero token leakage on pair cards');
  ok(JSON.stringify(a.map((s) => [s.name, s.title])) === JSON.stringify(b.map((s) => [s.name, s.title])), 'pair cards byte-identical to native cards');
  const multi = a.filter((s) => (s.title || '').split('\n').length >= 3).length;
  ok(multi > 0, 'native multi-line descriptions present', `${multi}/${a.length}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('PROD VERIFY ERROR', e); process.exit(1); });
