// Task 249 — probe vidy.st's doc-accurate ANIME chain end-to-end:
//   AniList id → graphql.anilist.co (English title) → anime.vidy.st/api/search
//   → anikoto/sources-id?providerId&episodeId&dub  (both sub & dub)
// Titles: Jujutsu Kaisen (AniList 113415), One Piece (21, doc example),
//         Frieren (154587), Attack on Titan (16498), Demon Slayer (101922).
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function anilistTitle(id) {
  const q = `query ($id: Int) { Media(id: $id, type: ANIME) { id title { english romaji userPreferred } episodes format startDate { year } } }`;
  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ query: q, variables: { id } }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json().catch(() => null);
  const m = j?.data?.Media;
  return m ? { id, ...m } : { id, error: `HTTP ${res.status}` };
}

async function animeSearch(keyword) {
  const res = await fetch(`https://anime.vidy.st/api/search?keyword=${encodeURIComponent(keyword)}&page=1`, {
    headers: { 'User-Agent': UA, 'Referer': 'https://vidy.st/', Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  if (res.status !== 200) return { status: res.status, body: text.slice(0, 200) };
  try {
    const j = JSON.parse(text);
    const rows = j?.results?.data || [];
    return { status: 200, count: rows.length, rows: rows.slice(0, 3).map((r) => ({ slug: r.slug, title: r.title, sub: r.sub, dub: r.dub, type: r.type })) };
  } catch { return { status: 200, parse: 'non-json', body: text.slice(0, 200) }; }
}

async function anikoto(providerId, episode, dub) {
  const url = `https://api.wecollege.net/anikoto/sources-id?providerId=${encodeURIComponent(providerId)}&episodeId=${episode}&dub=${dub}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Referer': 'https://vidy.st/' },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  if (res.status !== 200) return { status: res.status, body: text.slice(0, 200) };
  try {
    const j = JSON.parse(text);
    const ms = j?.mediaSources || {};
    return {
      status: 200,
      sources: (ms.sources || []).length,
      subs: (ms.subtitles || []).length,
      episodes: (j?.details?.episodes || []).length,
      sample: (ms.sources || []).slice(0, 2).map((s) => ({ quality: s.quality, url: String(s.url).slice(0, 110) })),
      subSample: (ms.subtitles || []).slice(0, 2).map((s) => ({ lang: s.lang || s.language, url: String(s.url).slice(0, 90) })),
    };
  } catch { return { status: 200, parse: 'non-json', body: text.slice(0, 200) }; }
}

const CASES = [
  { anilist: 113415, episode: 1, label: 'Jujutsu Kaisen' },
  { anilist: 21, episode: 1, label: 'One Piece (doc example)' },
  { anilist: 154587, episode: 1, label: 'Frieren' },
  { anilist: 16498, episode: 1, label: 'Attack on Titan' },
  { anilist: 101922, episode: 1, label: 'Demon Slayer' },
];

for (const c of CASES) {
  console.log(`\n===== ${c.label} (AniList ${c.anilist}) ep${c.episode} =====`);
  const meta = await anilistTitle(c.anilist);
  console.log('anilist:', JSON.stringify({ id: meta.id, english: meta.title?.english, romaji: meta.title?.romaji, userPreferred: meta.title?.userPreferred, format: meta.format, episodes: meta.episodes }));
  const key = meta.title?.english || meta.title?.romaji || meta.title?.userPreferred;
  if (!key) { console.log('no title — skip'); continue; }
  const search = await animeSearch(key);
  console.log(`search "${key}":`, JSON.stringify(search).slice(0, 600));
  const rows = search.rows || [];
  if (!rows.length) { await sleep(1500); continue; }
  const exact = rows.find((r) => String(r.title || '').toLowerCase() === key.toLowerCase()) || rows[0];
  const providerId = String(exact.slug || '').split('/')[0];
  console.log('providerId:', providerId, 'from', exact.slug, `sub=${exact.sub} dub=${exact.dub}`);
  const sub = await anikoto(providerId, c.episode, false);
  console.log('anikoto SUB:', JSON.stringify(sub).slice(0, 500));
  await sleep(1200);
  const dub = await anikoto(providerId, c.episode, true);
  console.log('anikoto DUB:', JSON.stringify(dub).slice(0, 500));
  await sleep(1800);
}
console.log('\nDONE');
