// Task 270 probe 2: Jimaku deep-dive (title search variants, file shapes,
// season/episode behavior) + SubDL download-key question.
const KEYS = {
  subdl: '9FGtT1tQMroz87mUBip1HxuvWIm18EpZ',
  jimaku: 'AAAAAAAARJkuAS4aX7sn-xgD9Kja2a2QKIMw296OgYIdwrmSfloYVoNtdw',
  subsource: 'sk_b88ab8364b74bb18b61ea0fa1dcbe0d74ae193ffaa9d88939becccfdc08e7f89',
};
const UA = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';
const j = async (label, url, headers, raw) => {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
    const brief = typeof body === 'object' && body !== null ? JSON.stringify(body).slice(0, raw ? 3000 : 700) : String(body).slice(0, 200);
    console.log(`[${label}] HTTP ${r.status} ${Date.now() - t0}ms :: ${brief}`);
    return { status: r.status, body };
  } catch (e) {
    console.log(`[${label}] FAIL ${Date.now() - t0}ms :: ${e?.message || e}`);
    return { status: 0, body: null };
  }
};
const JK = { Authorization: KEYS.jimaku };

// A) Jimaku tmdb variants (is the prefix wrong?)
await j('jimaku.tmdb.noprefix.tv', `https://jimaku.cc/api/entries/search?tmdb_id=209867`, JK);
await j('jimaku.tmdb.noprefix.movie', `https://jimaku.cc/api/entries/search?tmdb_id=129`, JK);
await j('jimaku.tmdb.prefix.movie129', `https://jimaku.cc/api/entries/search?tmdb_id=movie:129`, JK);

// B) Japanese-title search with the CORRECT title
await j('jimaku.q.jp.correct', `https://jimaku.cc/api/entries/search?query=${encodeURIComponent('葬送のフリーレン')}`, JK);

// C) files for entry 729 (Frieren) — all + episode=1
await j('jimaku.files729.all', `https://jimaku.cc/api/entries/729/files`, JK, true);
await j('jimaku.files729.ep1', `https://jimaku.cc/api/entries/729/files?episode=1`, JK, true);

// D) does entry search support anidb_id / english flag?
await j('jimaku.anilist', `https://jimaku.cc/api/entries/search?anilist_id=154587`, JK);

// E) SubDL: does the zip download need the api_key?
const zipPath = '/subtitle/3717385-8638593.zip';
await j('subdl.zip.nokey', `https://dl.subdl.com${zipPath}`, {}, true);
await j('subdl.zip.withkey', `https://dl.subdl.com${zipPath}?api_key=${KEYS.subdl}`, {}, true);

// F) SubSource: subtitle list + download for Shawshank (movieId 97027)
const list = await j('subsource.list', `https://api.subsource.net/api/v1/subtitles?movieId=97027&sort=rating&limit=3`, { 'X-API-Key': KEYS.subsource });
const row = list?.body?.data?.[0];
console.log('subsource row keys:', row ? Object.keys(row).join(',') : 'none', '| subtitleId:', row?.subtitleId, '| lang:', row?.language, '| hi:', row?.hearingImpaired, '| machine:', row?.machineTranslated ?? row?.aiTranslated, '| framerate:', row?.framerate, '| releaseInfo:', JSON.stringify(row?.releaseInfo));
if (row?.subtitleId) {
  await j('subsource.download', `https://api.subsource.net/api/v1/subtitles/${row.subtitleId}/download`, { 'X-API-Key': KEYS.subsource }, true);
}
console.log('PROBE2 DONE');
