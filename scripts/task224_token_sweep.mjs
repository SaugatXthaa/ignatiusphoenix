// Task 224 — in-app formatter token sweep: render a template using every
// identity/quality token against live /stream on prod and verify ZERO
// unrendered tokens and no random strings in the output.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const T = {
  name: '[{stream.server}] {stream.quality} · {stream.codecs} · {stream.size}',
  description: 'src={stream.source} sub={stream.subsource} srv={meta.serverName} idx={stream.indexer} prov={meta.provider} hdr={stream.hdr} audio={stream.audioCodecs} type={stream.sourceType} res={stream.resolution}',
};
const qs = `formatter_name=${encodeURIComponent(T.name)}&formatter_description=${encodeURIComponent(T.description)}`;
const CASES = [
  ['movie', 'tmdb:27205'],           // Inception
  ['series', 'tt0903747:1:1'],       // Breaking Bad
  ['series', 'tmdb:37854:1:1'],      // One Piece
];
let bad = 0;
for (const [type, id] of CASES) {
  const r = await fetch(`${BASE}/stream/${type}/${encodeURIComponent(id)}.json?${qs}`, { signal: AbortSignal.timeout(180000) });
  const j = await r.json();
  const streams = j.streams || [];
  const unrendered = [];
  const samples = [];
  for (const s of streams) {
    for (const v of [s.name, s.title]) {
      if (v && /\{(unknown|invalid|meta\.|stream\.|metadata\.)/.test(v)) unrendered.push(`${String(v).slice(0, 90)}`);
    }
    if (samples.length < 5) samples.push({ name: String(s.name).slice(0, 100), title: String(s.title).slice(0, 130) });
  }
  console.log(`\n== ${type}:${id} — ${streams.length} streams, unrendered tokens: ${unrendered.length}`);
  unrendered.slice(0, 6).forEach((u) => { console.log('   BAD: ' + u); bad++; });
  samples.forEach((s) => console.log(`   name: ${s.name}\n   title: ${s.title}`));
}
console.log(`\nTOTAL unrendered: ${bad}`);
