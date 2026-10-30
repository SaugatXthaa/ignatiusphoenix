// Task 285 — prod census of USER-VISIBLE card metadata: fetches the real
// /stream route and measures, per source, how many cards RENDER each
// metadata class on their title lines (size / bitrate / audio codec+channels
// / HDR / source type / audio languages / subtitle tracks / special tags /
// release group). This is the outcome the user sees in the picker.
// Run: node scripts/task285_prod_census.mjs [BASE]
const BASE = process.argv[2] || 'https://ignatiusphoenix-r82q.onrender.com';
const CASES = [
  { name: 'Inception', type: 'movie', id: 'tt1375666' },
  { name: 'Mutiny', type: 'movie', id: 'tt32338669' },
];

const perSrc = new Map();
let total = 0;
for (const c of CASES) {
  process.stdout.write(`== ${c.name} … `);
  const r = await fetch(`${BASE}/stream/${c.type}/${c.id}.json`, { signal: AbortSignal.timeout(180000) });
  const j = await r.json();
  const streams = j.streams || [];
  console.log(`${streams.length} streams`);
  total += streams.length;
  for (const s of streams) {
    const src = s._src || (s.name || '').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'unknown';
    if (!perSrc.has(src)) perSrc.set(src, { n: 0, size: 0, bitrate: 0, audio: 0, chan: 0, hdr: 0, srcType: 0, langs: 0, subs: 0, tags: 0, group: 0 });
    const b = perSrc.get(src);
    b.n++;
    const t = String(s.title || '');
    if (/💾|\d+(?:\.\d+)?\s*[GM]i?B\b/i.test(t)) b.size++;
    if (/~\d+(?:\.\d+)? Mbps/.test(t)) b.bitrate++;
    if (/TrueHD|Atmos|DD\+|DD\b|DTS(-HD MA|-X)?|AAC|Opus|FLAC|PCM/.test(t)) b.audio++;
    if (/[257]\.\d\b/.test(t)) b.chan++;
    if (/Dolby Vision|HDR10\+|HDR10|HLG|\bHDR\b/.test(t)) b.hdr++;
    if (/WebDL|BluRay|Remux|WebRip|HDRip|DVDRip|BRRip|HLS/.test(t)) b.srcType++;
    if (/Audio: .+\S/.test(t)) b.langs++;
    if (/^Subs: /m.test(t)) b.subs++;
    if (/📌/.test(t)) b.tags++;
    if (/🏷️/.test(t)) b.group++;
  }
}

console.log(`\n===== per-source VISIBLE metadata (total ${total} cards) =====`);
console.log('src'.padEnd(16), 'n'.padStart(4), 'size'.padStart(5), 'mbs'.padStart(4), 'aud'.padStart(4), 'chn'.padStart(4), 'hdr'.padStart(4), 'typ'.padStart(4), 'lng'.padStart(4), 'sub'.padStart(4), 'tag'.padStart(4), 'grp'.padStart(4));
let rows = [...perSrc.entries()].sort((a, b) => b[1].n - a[1].n);
for (const [k, b] of rows) {
  console.log(k.padEnd(16), String(b.n).padStart(4), String(b.size).padStart(5), String(b.bitrate).padStart(4), String(b.audio).padStart(4), String(b.chan).padStart(4), String(b.hdr).padStart(4), String(b.srcType).padStart(4), String(b.langs).padStart(4), String(b.subs).padStart(4), String(b.tags).padStart(4), String(b.group).padStart(4));
}
const agg = rows.reduce((a, [, b]) => ({ n: a.n + b.n, size: a.size + b.size, bitrate: a.bitrate + b.bitrate, audio: a.audio + b.audio, chan: a.chan + b.chan, hdr: a.hdr + b.hdr, srcType: a.srcType + b.srcType, langs: a.langs + b.langs, subs: a.subs + b.subs, tags: a.tags + b.tags, group: a.group + b.group }), { n: 0, size: 0, bitrate: 0, audio: 0, chan: 0, hdr: 0, srcType: 0, langs: 0, subs: 0, tags: 0, group: 0 });
console.log('TOTAL'.padEnd(16), String(agg.n).padStart(4), `${(100 * agg.size / agg.n).toFixed(0)}%`.padStart(5), `${(100 * agg.bitrate / agg.n).toFixed(0)}%`.padStart(4), `${(100 * agg.audio / agg.n).toFixed(0)}%`.padStart(4), `${(100 * agg.chan / agg.n).toFixed(0)}%`.padStart(4), `${(100 * agg.hdr / agg.n).toFixed(0)}%`.padStart(4), `${(100 * agg.srcType / agg.n).toFixed(0)}%`.padStart(4), `${(100 * agg.langs / agg.n).toFixed(0)}%`.padStart(4), `${(100 * agg.subs / agg.n).toFixed(0)}%`.padStart(4), `${(100 * agg.tags / agg.n).toFixed(0)}%`.padStart(4), `${(100 * agg.group / agg.n).toFixed(0)}%`.padStart(4));
