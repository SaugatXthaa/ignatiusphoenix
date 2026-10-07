// Task 104: reproduce the user-reported formatter UI bugs against :7100
// 1. Torrentio preset preview ("not showing anything just gaps")
// 2. Other presets preview ("other also showing gaps")
// 3. Scenario switching semantics (applied client-side; verified separately)
const BASE = 'http://localhost:7100';

// Pull the exact preset templates the UI would send (from public/configure.js)
import { readFileSync } from 'node:fs';
const js = readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
const start = js.indexOf('const FORMATTER_PRESETS = {');
const end = js.indexOf('const DEFAULT_FORMATTER_TEMPLATES');
const code = js.slice(start, end) + '\nreturn FORMATTER_PRESETS;';
const FORMATTER_PRESETS = new Function(`"use strict";${code}`)();

async function preview(body) {
  const r = await fetch(BASE + '/api/formatter-preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

console.log('== 1. Editor preview: built-in samples (no samples key) ==');
for (const [key, preset] of Object.entries(FORMATTER_PRESETS)) {
  const out = await preview({ name: preset.name, description: preset.description });
  const gaps = (out.samples || []).map(s => ({
    label: s.label,
    nameLen: (s.name || '').length,
    descLen: (s.description || '').length,
    err: s.error,
  }));
  const blank = gaps.filter(g => g.nameLen === 0 && g.descLen === 0).length;
  console.log(`${key.padEnd(20)} ok=${out.ok} cards=${gaps.length} BLANK=${blank} ${JSON.stringify(gaps.slice(0, 2))}`);
}

console.log('\n== 2. Default pair (pass-through) ==');
const d = await preview({ name: '{stream.provider}', description: '{stream.fullTitle}' });
console.log(JSON.stringify(d.samples?.map(s => ({ label: s.label, name: (s.name || '').slice(0, 40), desc: (s.description || '').slice(0, 40), err: s.error })), null, 1));

console.log('\n== 3. Scenario sample: buildScenarioSample movie-shape via Torrentio ==');
// mirror buildScenarioSample() output for the default movie scenario
const movieSample = {
  label: 'Movie',
  meta: {
    height: 2160, bytes: 62500000000, folderSize: 125000000000, bandwidth: 0,
    duration: 9120000, title: 'Sample Movie', sourceType: 'BluRay', codec: 'HEVC',
    audioCodec: 'TrueHD Atmos', audioChannels: '7.1', hdr: 'DV', releaseGroup: 'GROUP',
    streamingPlatform: '', format: 'mkv', countryCodes: ['en', 'it'], subtitles: [],
    filename: 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv',
    folderName: 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP',
    year: '2024', indexer: 'RARBG', seeders: 125, age: '10d', message: 'This is a message',
    infoHash: '', streamType: 'debrid', proxied: false, library: false, private: false,
    freeleech: false, preloading: false, regexMatched: '', regexScore: 25, maxRegexScore: 50,
    seMatched: '', seScore: 150, maxSeScore: 100, rankedRegexMatched: [], rseMatched: [],
    seadex: false, seadexBest: false,
  },
  stream: { name: '', title: '' },
  url: 'https://cdn.example.com/Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv',
  requestType: 'movie', requestId: 'tt0000001',
  addonName: 'Torrentio',
  service: null,
  addon: { presetId: 'custom', manifestUrl: 'http://localhost:2000/manifest.json' },
  metadata: {
    type: 'movie', isAnime: false, title: 'Sample Movie',
    titles: ['Sample Movie', 'Sample Movie Alt Title'], year: 2024, yearEnd: null,
    season: null, episode: null, episodeTitles: [], genres: ['Action', 'Thriller'],
    runtime: 120, episodeRuntime: null, absoluteEpisode: null, relativeAbsoluteEpisode: null,
    originalLanguage: 'English', country: 'US', latestSeason: null,
    daysSinceRelease: 30, daysSinceFirstAired: null, daysSinceLastAired: null,
    hasNextEpisode: false, daysUntilNextEpisode: null, anilistId: null, malId: null,
    hasSeaDex: false,
  },
};
for (const [key, preset] of Object.entries(FORMATTER_PRESETS)) {
  const out = await preview({ name: preset.name, description: preset.description, samples: [movieSample] });
  const s = out.samples?.[0];
  console.log(`${key.padEnd(20)} nameLen=${(s?.name || '').length} descLen=${(s?.description || '').length} err=${s?.error || 'none'}\n   name=${JSON.stringify((s?.name || '').slice(0, 90))}\n   desc=${JSON.stringify((s?.description || '').slice(0, 90))}`);
}

console.log('\n== 4. Torrentio malformed input (fail-open check) ==');
const bad = await preview({ name: '{stream.resolution::exists["', description: '' });
console.log(JSON.stringify(bad).slice(0, 200));
