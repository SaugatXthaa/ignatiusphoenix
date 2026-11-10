#!/usr/bin/env node
// Task 515 — live adapter-field diagnostic on production 1.9.315: which
// fields reach the formatter for the same cards. Labels avoid [ ] (engine
// syntax collision seen in the earlier ladder).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const NAME = 'DIAG|{addon.name}|{stream.title}';
const DESC =
  'V:{stream.visualTags::join(\',\')} ; A:{stream.audioTags::join(\',\')} ; ' +
  'C:{stream.audioChannels::join(\',\')} ; E:{stream.encode} ; Q:{stream.quality} ; ' +
  'ST:{stream.specialTags} ; N:{stream.network} ; F:{stream.filename} ; ' +
  'BL:{stream.badgeList::join(\',\')} ; L:{stream.languages::join(\',\')}';

const q = `?max_timeout=45&formatter_name=${encodeURIComponent(NAME)}&formatter_description=${encodeURIComponent(DESC)}`;
const res = await fetch(`${BASE}/stream/movie/tt27419466.json${q}`, { signal: AbortSignal.timeout(120000) });
const j = await res.json().catch(() => ({}));
const streams = Array.isArray(j.streams) ? j.streams : [];
console.log(`total=${streams.length}`);
for (const s of streams.filter((x) => ['fourkhdhubone', 'cinewave'].includes(x._src)).slice(0, 6)) {
  console.log(`--- [${s._src}] ${String(s.title || '').slice(0, 340)}`);
}
