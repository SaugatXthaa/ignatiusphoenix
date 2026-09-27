// Task 110 probe: Castle + DahmerMovies + PurStream end-to-end liveness
import crypto from 'crypto';

const UA_OKHTTP = 'okhttp/4.9.3';
const CASTLE_BASE = 'https://api.hlowb.com';
const PKG = 'com.external.castle';
const CHANNEL = 'IndiaA';
const CLIENT = '1';
const LANG = 'en-US';
const API_HEADERS = {
  'User-Agent': UA_OKHTTP,
  Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  Connection: 'Keep-Alive',
  Referer: CASTLE_BASE,
};

function castleKeyIv(securityKey) {
  const raw = Buffer.concat([
    Buffer.from(securityKey, 'base64'),
    Buffer.from('T!BgJB', 'utf8'),
  ]);
  let keyIv;
  if (raw.length < 16) keyIv = Buffer.concat([raw, Buffer.alloc(16 - raw.length)]);
  else if (raw.length > 16) keyIv = raw.subarray(0, 16);
  else keyIv = raw;
  return keyIv;
}

function castleDecrypt(cipherB64, keyIv) {
  const data = Buffer.from(cipherB64, 'base64');
  const algo = keyIv.length === 32 ? 'aes-256-cbc' : 'aes-128-cbc';
  const decipher = crypto.createDecipheriv(algo, keyIv, keyIv);
  const out = Buffer.concat([decipher.update(data), decipher.final()]);
  return out.toString('utf8');
}

async function castleGet(url, json = false) {
  const res = await fetch(url, { headers: json ? { ...API_HEADERS, 'Content-Type': 'application/json' } : API_HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = (await res.text()).trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed?.data && typeof parsed.data === 'string') return parsed.data.trim();
  } catch {}
  return text;
}

// ── Castle ──
async function probeCastle() {
  console.log('════ CASTLE ════');
  const keyRes = await (await fetch(`${CASTLE_BASE}/v0.1/system/getSecurityKey/1?channel=${CHANNEL}&clientType=${CLIENT}&lang=${LANG}`, { headers: API_HEADERS })).json();
  const securityKey = keyRes.data;
  const keyIv = castleKeyIv(securityKey);
  console.log('securityKey:', securityKey, '| keyIv:', keyIv.toString('utf8'), `(${keyIv.length}B)`);

  const cipher = await castleGet(`${CASTLE_BASE}/film-api/v1.1.0/movie/searchByKeyword?${new URLSearchParams({ channel: CHANNEL, clientType: CLIENT, keyword: 'Inception 2010', lang: LANG, mode: '1', packageName: PKG, page: '1', size: '30' })}`);
  const search = JSON.parse(castleDecrypt(cipher, keyIv));
  const rows = search?.data?.rows || [];
  console.log('search rows:', rows.length, rows.slice(0, 3).map(r => `${r.title || r.name}#${r.id || r.redirectId}`));
  const movie = rows.find(r => (r.title || r.name || '').toLowerCase().includes('inception')) || rows[0];
  if (!movie) return console.log('CASTLE: no search match');
  const movieId = String(movie.id || movie.redirectId || movie.redirectIdStr);

  const detCipher = await castleGet(`${CASTLE_BASE}/film-api/v1.9.9/movie?channel=${CHANNEL}&clientType=${CLIENT}&lang=${LANG}&movieId=${movieId}&packageName=${PKG}`);
  const det = JSON.parse(castleDecrypt(detCipher, keyIv));
  const d = det?.data || {};
  console.log('details: title=', d.title || d.name, '| seasons=', (d.seasons || []).length, '| episodes=', (d.episodes || []).length);
  const ep = (d.episodes || [])[0];
  console.log('first ep:', ep?.id, '| tracks:', JSON.stringify((ep?.tracks || []).slice(0, 3)));

  // fetch video for first track or shared
  let video = null;
  const tracks = ep?.tracks || [];
  for (const t of tracks) {
    if (!t.existIndividualVideo || !t.languageId) continue;
    const body = {
      mode: '1', appMarket: 'GuanWang', clientType: CLIENT, woolUser: 'false',
      apkSignKey: 'ED0955EB04E67A1D9F3305B95454FED485261475', androidVersion: '13',
      movieId: String(movieId), episodeId: String(ep.id), languageId: String(t.languageId),
      isNewUser: 'true', resolution: '2', packageName: PKG,
    };
    try {
      const vc = await castleGet(`${CASTLE_BASE}/film-api/v2.0.1/movie/getVideo2?clientType=${CLIENT}&packageName=${PKG}&channel=${CHANNEL}&lang=${LANG}`, true);
      const res2 = await fetch(`${CASTLE_BASE}/film-api/v2.0.1/movie/getVideo2?clientType=${CLIENT}&packageName=${PKG}&channel=${CHANNEL}&lang=${LANG}`, {
        method: 'POST', headers: { ...API_HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const c2 = await castleDecrypt(await res2.text().then(t => t.trim()).then(t => { try { const j = JSON.parse(t); if (j?.data && typeof j.data === 'string') return j.data.trim(); } catch {} return t; }), keyIv);
      video = JSON.parse(c2);
      console.log(`track ${t.languageName || t.abbreviate}: videoUrl=`, (video?.data?.videoUrl || video?.data?.videos?.[0]?.url || '').slice(0, 110));
      console.log('  videos:', JSON.stringify((video?.data?.videos || []).map(v => ({ r: v.resolution, rd: v.resolutionDescription, size: v.size }))));
      console.log('  subtitles:', JSON.stringify((video?.data?.subtitles || []).slice(0, 6).map(s => ({ ab: s.abbreviate, t: s.title, url: (s.url || '').slice(0, 80) }))));
      break;
    } catch (e) {
      console.log(`track ${t.languageName}: FAIL ${e.message}`);
    }
  }
  if (!video && ep?.id) {
    const body = { mode: '1', appMarket: 'GuanWang', clientType: CLIENT, woolUser: 'false', apkSignKey: 'ED0955EB04E67A1D9F3305B95454FED485261475', androidVersion: '13', movieId: String(movieId), episodeId: String(ep.id), isNewUser: 'true', resolution: '2', packageName: PKG };
    const res2 = await fetch(`${CASTLE_BASE}/film-api/v2.0.1/movie/getVideo2?clientType=${CLIENT}&packageName=${PKG}&channel=${CHANNEL}&lang=${LANG}`, {
      method: 'POST', headers: { ...API_HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const t2 = (await res2.text()).trim();
    let c2 = t2; try { const j = JSON.parse(t2); if (j?.data && typeof j.data === 'string') c2 = j.data.trim(); } catch {}
    video = JSON.parse(castleDecrypt(c2, keyIv));
    console.log('shared v2: videoUrl=', (video?.data?.videoUrl || '').slice(0, 110));
    console.log('  videos:', JSON.stringify((video?.data?.videos || []).map(v => ({ r: v.resolution, rd: v.resolutionDescription }))));
    console.log('  subtitles:', JSON.stringify((video?.data?.subtitles || []).slice(0, 6).map(s => ({ ab: s.abbreviate, url: (s.url || '').slice(0, 80) }))));
  }
}

// ── Dahmer ──
async function probeDahmer() {
  console.log('\n════ DAHMER ════');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
  const API = 'https://a.111477.xyz';
  const q = 'Inception (2010)'.replace(/:/g, '');
  const url = `${API}/movies/${encodeURIComponent(q)}/`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  console.log('dir status:', res.status, url);
  if (res.ok) {
    const html = await res.text();
    const rows = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gis)].map(m => m[1]);
    const links = rows.map(r => r.match(/<a[^>]*href=["']([^"']*)["'][^>]*>([^<]*)<\/a>/i)).filter(Boolean).map(m => ({ href: m[1], text: m[2].trim() })).filter(l => l.text && l.href !== '../' && /\.(mkv|mp4|avi|webm)$/i.test(l.text));
    console.log('files:', links.length, links.slice(0, 6).map(l => l.text));
    if (links[0]) {
      let full = links[0].href.startsWith('http') ? links[0].href : `${API}/${links[0].href.replace(/^\//, '')}`;
      const head = await fetch(full, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Android) ExoPlayer', Referer: `${API}/` } });
      console.log('HEAD:', head.status, head.headers.get('content-type'), head.headers.get('content-length'), '→', head.url?.slice(0, 100));
    }
  }
}

// ── PurStream ──
async function probePurstream() {
  console.log('\n════ PURSTREAM ════');
  const PUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const API = 'https://api.purstream.club/api/v1';
  const REF = 'https://purstream.club/';
  const H = { 'User-Agent': PUA, Referer: REF };
  const search = await (await fetch(`${API}/search-bar/search/inception`, { headers: H })).json();
  const items = search?.data?.items?.movies?.items || [];
  console.log('search items:', items.map(i => ({ id: i.id, t: i.title, y: i.release_date?.slice(0, 4), anime: i.isAnime })));
  const m = items[0];
  if (!m) return;
  const sheet = await (await fetch(`${API}/media/${m.id}/sheet`, { headers: H })).json();
  const urls = sheet?.data?.items?.urls || [];
  console.log('movie urls:', urls.length);
  console.log(JSON.stringify(urls.slice(0, 8), null, 1).slice(0, 1200));
  const first = urls.find(u => /m3u8|mp4/i.test(u.url || ''));
  if (first) {
    const head = await fetch(first.url, { headers: H });
    const body = await head.text();
    console.log('probe:', head.status, head.headers.get('content-type'), '| head:', body.slice(0, 120).replace(/\n/g, '⏎'));
  }
  // TV probe: Game of Thrones S01E01? search first
  const tvSearch = await (await fetch(`${API}/search-bar/search/game%20of%20thrones`, { headers: H })).json();
  const tvItems = (tvSearch?.data?.items?.movies?.items || tvSearch?.data?.items?.tv?.items || []);
  const tv = tvItems[0];
  if (tv) {
    console.log('tv item:', tv.id, tv.title);
    const ep = await (await fetch(`${API}/stream/${tv.id}/episode?season=1&episode=1`, { headers: H })).json();
    const sources = ep?.data?.items?.sources || [];
    console.log('episode sources:', sources.length, JSON.stringify(sources.slice(0, 4), null, 1).slice(0, 800));
  }
}

await probeCastle().catch(e => console.log('CASTLE ERR:', e.message));
await probeDahmer().catch(e => console.log('DAHMER ERR:', e.message));
await probePurstream().catch(e => console.log('PURSTREAM ERR:', e.message));
