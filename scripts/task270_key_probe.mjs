// Task 270: live probe of the four user-provided subtitle provider keys.
// Measures real API verdicts + response shapes (needed for the Jimaku
// romaji/english/japanese title-search work). Run: node scripts/task270_key_probe.mjs
const KEYS = {
  subsource: 'sk_b88ab8364b74bb18b61ea0fa1dcbe0d74ae193ffaa9d88939becccfdc08e7f89',
  subdl: '9FGtT1tQMroz87mUBip1HxuvWIm18EpZ',
  wyzie: 'wyzie-91alxzq7czo78qr86vqpcdbtw2ui4g3w',
  jimaku: 'AAAAAAAARJkuAS4aX7sn-xgD9Kja2a2QKIMw296OgYIdwrmSfloYVoNtdw',
};
const UA = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';
const j = async (label, url, headers) => {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000) });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text.slice(0, 300); }
    const brief = typeof body === 'object' && body !== null ? JSON.stringify(body).slice(0, 500) : String(body).slice(0, 200);
    console.log(`[${label}] HTTP ${r.status} ${Date.now() - t0}ms :: ${brief}`);
    return { status: r.status, body };
  } catch (e) {
    console.log(`[${label}] FAIL ${Date.now() - t0}ms :: ${e?.message || e}`);
    return { status: 0, body: null };
  }
};

// 1) SubSource — imdb search (the engine's real first call)
await j('subsource.search', `https://api.subsource.net/api/v1/movies/search?searchType=imdb&imdb=tt0111161`, { 'X-API-Key': KEYS.subsource });
// invalid-key contrast
await j('subsource.badkey', `https://api.subsource.net/api/v1/movies/search?searchType=imdb&imdb=tt0111161`, { 'X-API-Key': 'sk_invalid_probe_000' });

// 2) SubDL — movie + tv shapes
const subdlMovie = await j('subdl.movie', `https://api.subdl.com/api/v1/subtitles?api_key=${KEYS.subdl}&imdb_id=tt0111161&type=movie&subs_per_page=5`);
await j('subdl.tv', `https://api.subdl.com/api/v1/subtitles?api_key=${KEYS.subdl}&imdb_id=tt0903747&type=tv&season_number=1&episode_number=1&subs_per_page=5`);
await j('subdl.badkey', `https://api.subdl.com/api/v1/subtitles?api_key=INVALID_PROBE&imdb_id=tt0111161&type=movie`);

// 3) Wyzie — search by imdb id
await j('wyzie.movie', `https://sub.wyzie.io/search?id=tt0111161&key=${KEYS.wyzie}`);
await j('wyzie.badkey', `https://sub.wyzie.io/search?id=tt0111161&key=INVALID_PROBE`);

// 4) Jimaku — tmdb search (movie:27205 = Inception... but Jimaku is anime-focused;
// use an anime tmdb id) + title searches (romaji/english/japanese) + files shape.
const JK = { Authorization: KEYS.jimaku };
await j('jimaku.tmdb.tv', `https://jimaku.cc/api/entries/search?tmdb_id=tv:209867`, JK);        // Frieren
await j('jimaku.tmdb.movie', `https://jimaku.cc/api/entries/search?tmdb_id=movie:4935`, JK);    // Spirited Away? (tmdb 129)
await j('jimaku.q.romaji', `https://jimaku.cc/api/entries/search?query=sousou%20no%20frieren&anime=true`, JK);
await j('jimaku.q.english', `https://jimaku.cc/api/entries/search?query=frieren&anime=true`, JK);
await j('jimaku.q.japanese', `https://jimaku.cc/api/entries/search?query=%E8%91%AC%E3%81%AE%E5%88%97%E8%80%85&anime=true`, JK);
await j('jimaku.q.naruto', `https://jimaku.cc/api/entries/search?query=naruto&anime=true`, JK);
await j('jimaku.badkey', `https://jimaku.cc/api/entries/search?query=naruto`, { Authorization: 'INVALID_PROBE' });
// files for the first tmdb hit (probe shape: name/url/episode fields)
const fr = await j('jimaku.files.209867', `https://jimaku.cc/api/entries/search?tmdb_id=tv:209867`, JK);
let entryId = null;
if (fr.body && Array.isArray(fr.body) && fr.body[0]?.id) {
  entryId = fr.body[0].id;
  await j('jimaku.files.ep1', `https://jimaku.cc/api/entries/${entryId}/files?episode=1`, JK);
  await j('jimaku.files.all', `https://jimaku.cc/api/entries/${entryId}/files`, JK);
}
console.log('PROBE DONE');
