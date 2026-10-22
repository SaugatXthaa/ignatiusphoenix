// Task 312 — live E2E: the tokyo-kyoto leg through the real cinecat getStreams wave.
import { createRequire } from 'module';
import fs from 'fs';

const require_ = createRequire(import.meta.url);
const { getStreams } = require_('/home/z/my-project/port-wt/src/nuvio/cinecat.cjs');

const CASES = [
  { tag: 'frieren-s1e1', tmdbId: '209867', mediaType: 'tv', season: 1, episode: 1, name: 'Frieren: Beyond Journey\'s End', isAnime: true },
  { tag: 'oshi-no-ko-s2e1', tmdbId: '166531x', mediaType: 'tv', season: 2, episode: 1, name: 'Oshi no Ko', isAnime: true },
  { tag: 'your-name-movie', tmdbId: '372058', mediaType: 'movie', season: null, episode: null, name: 'Your Name', isAnime: true },
  { tag: 'inception-nonanime', tmdbId: '27205', mediaType: 'movie', season: null, episode: null, name: 'Inception', isAnime: false },
];

const out = [];
for (const c of CASES) {
  const t0 = Date.now();
  const logs = [];
  try {
    const cards = await getStreams(c.tmdbId, c.mediaType, c.season, c.episode, {
      imdbId: '', title: c.name, name: c.name, isAnime: c.isAnime, year: 2016,
      log: (m) => logs.push(m),
    });
    const tokyo = cards.filter((x) => String(x.server).startsWith('Tokyo Kyoto'));
    out.push({
      tag: c.tag, wallMs: Date.now() - t0, total: cards.length,
      tokyo: tokyo.map((x) => ({
        server: x.server, urlHead: String(x.url).slice(0, 60),
        payloadRelay: /^https:\/\/totallyacdn\.org\/\?payload=/.test(String(x.url)),
        subs: (x.subtitles || []).length, subLangs: (x.subtitles || []).map((s) => s.lang).slice(0, 12),
      })),
      tokyoLogs: logs.filter((l) => /tokyo/i.test(l)),
      legLine: logs.find((l) => l.startsWith('cinecat legs done')) || '',
    });
    console.log(`${c.tag}: total=${cards.length} tokyo=${tokyo.length} wall=${Date.now() - t0}ms`);
  } catch (e) {
    out.push({ tag: c.tag, err: String(e?.message || e).slice(0, 120) });
    console.log(`${c.tag}: ERR ${e?.message || e}`);
  }
}
fs.writeFileSync('/tmp/task312_e2e.json', JSON.stringify(out, null, 1));
console.log('saved /tmp/task312_e2e.json');
