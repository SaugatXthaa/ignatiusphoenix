// Task 225: verify {stream.server} / {stream.source} / {addon.name} render
// for the exact cards the user's app screenshot shows (playimdb, vidlink2,
// vixsrc) — the "missing server provider name tag" report.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { formatStream } = require_('../src/utils/formatter.cjs');

const cards = {
  vidlink2: {
    name: 'One Piece S01E01 (VidLink 480p)',
    url: 'https://bcdn.hakunaymatata.com/resource/h265/b58981903f5a8a76a81d2f82a8c84c6b.mp4?sign=10d8220975735',
    format: 'mp4',
    meta: {
      title: 'One Piece S01E01 (VidLink 480p)',
      sourceId: 'vidlink2', sourceLabel: 'VidLink', height: 480, sourceType: 'WebDL',
      countryCodes: ['multi'],
    },
  },
  playimdb: {
    name: 'One Piece S01E01',
    url: 'https://futurefocusedentrepreneurs.site/nnQPPoSQm/pl/H4sIAAAAAAAAAw3My3aCMBQAwF_KQ1rpEjFgFKwJSQo7yBU',
    format: 'hls',
    meta: {
      title: 'One Piece S01E01 — 🎬 One Piece - S1E1 (1999)\n💎 1080P | 🌍 English\n🎞️ M3U8 | ⏱️ 25 min | 📌 Server 1',
      sourceId: 'playimdb', sourceLabel: 'PlayIMDb', height: 1080,
      countryCodes: ['multi', 'en'],
    },
  },
  vixsrc: {
    name: 'One Piece S01E01',
    url: 'https://vixsrc.to/api/playlist/37854/1/1?token=',
    format: 'hls',
    meta: {
      title: 'One Piece S01E01',
      sourceId: 'vixsrc', sourceLabel: 'VixSrc',
      countryCodes: ['multi'],
    },
  },
};

const userLikeName = '🍿 {stream.resolution::replace("2160p","🔥 4K UHD")::replace("1080p","1080p FHD")} · {stream.server} · {addon.name}';
const tokens = [
  '🍿 1080p FHD · {stream.server} · {addon.name}',
  'Server tag: {stream.server} / {meta.serverName} / {stream.indexer}',
  'Source tag: {stream.source} / {stream.sourceName}',
];

for (const [id, stream] of Object.entries(cards)) {
  console.log(`\n===== ${id} =====`);
  for (const nameTemplate of tokens) {
    const out = formatStream({
      nameTemplate,
      descriptionTemplate: '',
      meta: stream.meta,
      stream: { name: stream.name, title: stream.meta.title },
      addonName: 'PhoeniX',
      inlineErrors: true,
    });
    console.log(`  ${JSON.stringify(out.name)}`);
  }
}
