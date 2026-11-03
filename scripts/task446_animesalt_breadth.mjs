// Task 446 — breadth verification for animesalt.cx BEFORE writing the source:
// multiple titles (movies + series episodes), got-scraping transport (the
// repo's canonical one), ravok chain, master.m3u8 parse (audio langs +
// quality ladder), caption SRTs. Nothing here writes code yet.
const BASE = 'https://animesalt.cx';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function gs() { return (await import('got-scraping')).gotScraping; }

async function get(url, { headers = {}, method = 'GET', body, cookieJar } = {}) {
  const g = await gs();
  const h = { 'User-Agent': UA, ...headers };
  const m = body ? 'POST' : method;
  const res = await g(url, { headers: h, method: m, ...(body ? { body } : {}), timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: true });
  if (cookieJar && res.headers['set-cookie']) {
    for (const c of [].concat(res.headers['set-cookie'])) {
      const m = /^([^=]+)=([^;]*)/.exec(c);
      if (m) cookieJar[m[1]] = m[2];
    }
  }
  return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : String(res.body || ''), headers: res.headers };
}

function cookieHeader(jar) { return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '); }

function extractServers(pageHtml) {
  const out = { ravok: [], abyss: [] };
  for (const m of pageHtml.matchAll(/ravok\.buzz\/video\/([0-9a-f]{32})/g)) {
    if (!out.ravok.includes(m[1])) out.ravok.push(m[1]);
  }
  const blob = /plyr\/player\.php\?data=([^"']+)/.exec(pageHtml);
  if (blob) {
    try {
      const dec = Buffer.from(decodeURIComponent(blob[1]), 'base64').toString('utf8');
      for (const m of dec.matchAll(/"language":"([^"]+)","link":"([^"]+)"/g)) out.abyss.push({ lang: m[1], link: m[2] });
    } catch {}
  }
  return out;
}

async function ravokChain(hash) {
  const jar = {};
  await get(`https://ravok.buzz/video/${hash}`, { headers: { Referer: 'https://animesalt.cx/' }, cookieJar: jar });
  const api = await get(`https://ravok.buzz/player/index.php?data=${hash}&do=getVideo`, {
    method: 'POST',
    headers: { Referer: 'https://animesalt.cx/', Cookie: cookieHeader(jar), 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    body: `hash=${hash}&r=${encodeURIComponent('https://animesalt.cx/')}`,
  });
  let data;
  try { data = JSON.parse(api.body); } catch { return { error: `api non-json: ${api.status} ${api.body.slice(0, 60)}` }; }
  if (!data.videoSource) return { error: 'no videoSource', data: Object.keys(data) };
  const m3 = await get(data.videoSource, { headers: { Referer: 'https://ravok.buzz/' } });
  if (m3.status !== 200) return { error: `m3u8 ${m3.status}` };
  const audios = [...m3.body.matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^]*?NAME="([^"]+)"[^]*?/g)].map((m) => m[1]);
  const audioSet = [...new Set([...m3.body.matchAll(/EXT-X-MEDIA:TYPE=AUDIO,[^\n]*LANGUAGE="([^"]+)",NAME="([^"]+)"/g)].map((m) => `${m[2]} (${m[1]})`))];
  const qualities = [...new Set([...m3.body.matchAll(/#EXT-X-STREAM-INF:[^\n]*RESOLUTION=\d+x(\d+)[^\n]*NAME="([^"]+)"/g)].map((m) => m[2]))];
  // captions from the embed page (playerjsSubtitle) come separately; here just m3u8
  return { videoSource: data.videoSource, audioLangs: audioSet, qualities, bytes: m3.body.length };
}

async function captionsFor(pageHtml) {
  const m = /var playerjsSubtitle = "([^"]*)"/.exec(pageHtml);
  if (!m) return [];
  const out = [];
  for (const part of m[1].split(',')) {
    const pm = /\[([^\]]+)\](https?:\/\/\S+?)(?:,|$)/.exec(part);
    if (pm) out.push({ lang: pm[1], url: pm[2] });
  }
  return out;
}

const CASES = [
  { name: 'JJK-0 (movie)', path: '/movies/jujutsu-kaisen-0/' },
  { name: 'DemonSlayer InfinityCastle (movie)', path: '/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/' },
  { name: 'AoT-ish search: attack on titan', path: '/?s=attack+on+titan', search: true },
  { name: 'DS S1E1 (episode)', path: '/episode/demon-slayer-1x1/' },
  { name: 'Ben10 movie (multi-lang toon)', path: '/movies/ben-10-vs-the-universe-the-movie/' },
];

for (const c of CASES) {
  const r = await get(BASE + c.path);
  console.log(`\n=== ${c.name} — HTTP ${r.status} ===`);
  if (r.status !== 200) continue;
  const srv = extractServers(r.body);
  console.log('ravok hashes:', srv.ravok, '| abyss embeds:', srv.abyss.map((a) => a.lang).join(',') || '-');
  if (srv.ravok.length) {
    const chain = await ravokChain(srv.ravok[0]);
    console.log('ravok chain:', JSON.stringify(chain, null, 1).slice(0, 500));
  }
  const caps = await captionsFor(r.body);
  console.log('captions:', caps.map((x) => `${x.lang}:${x.url.slice(-24)}`).join(' | ') || '-');
}
console.log('\nDONE');
