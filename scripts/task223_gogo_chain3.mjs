// Task 223 B2e — construction assumptions + full chain proof:
// 1. constructed episode URLs (never scraped) resolve
// 2. series page → episode prefix derivation
// 3. Mega leg end-to-end: episode → player → embed → m3u8 → SEGMENT bytes
// 4. dub variant + Frieren (constructed slug) chain
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, referer) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};
const decodeEntities = (s) => s.replace(/&amp;/g, '&').replace(/&#0?38;/g, '&');

// series page → episode link prefix
async function seriesPrefix(seriesUrl) {
  const r = await g(seriesUrl);
  const eps = [...r.body.matchAll(/href=["']https?:\/\/gogoanime\.by\/([a-z0-9-]+-episode-\d+-english-(?:subbed|dubbed))\/["']/g)].map((m) => m[1]);
  const first = eps[0] || '';
  return { prefix: first.match(/^(.+)-episode-\d+-english-/)?.[1] || null, epLinks: eps.length, status: r.status };
}

// full Mega-leg resolution for one episode URL
async function resolveMega(episodeUrl) {
  const ep = await g(episodeUrl);
  if (!ep.body.includes('player-type-link')) return { fail: `no players (${ep.status})` };
  const rows = [...ep.body.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>\s*([^<]+?)\s*</g)].map((m) => [m[2].trim(), decodeEntities(m[1])]);
  const mega = rows.find(([label, src]) => /mega/i.test(label) && /source=embed/.test(src))
    || rows.find(([, src]) => /source=embed/.test(src));
  if (!mega) return { fail: 'no embed-source row', labels: rows.map((r) => r[0]) };
  const [, src] = mega;
  const player = await g(src, episodeUrl);
  const iframe = player.body.match(/<iframe[^>]+class="player-iframe"[^>]+src="([^"]+)"/)?.[1]
    || player.body.match(/<iframe[^>]+src="([^"]+)"[^>]+class="player-iframe"/)?.[1];
  if (!iframe) return { fail: 'player page has no iframe' };
  if (!/embed\.php\?sid=/.test(iframe) || !/megaplay\.(su|buzz)/.test(iframe)) return { fail: `unexpected iframe host: ${iframe.slice(0, 90)}` };
  const embed = await g(iframe, src);
  const file = embed.body.match(/file:\s*["']([^"']+\.m3u8[^"']*)["']/)?.[1];
  if (!file) return { fail: 'embed page has no jwplayer file' };
  const m = await g(file, iframe);
  if (!m.body.includes('#EXTM3U')) return { fail: `m3u8 ${m.status} not-hls` };
  const segRel = m.body.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  let seg = null;
  if (segRel) {
    const segUrl = new URL(segRel, file).href;
    const s = await g(segUrl, iframe);
    seg = `${s.status} bytes=${String(s.body).length}`;
  }
  return { m3u8: file, m3u8Status: m.status, label: mega[0], seg };
}

console.log('=== 1. series page → prefix ===');
for (const u of ['https://gogoanime.by/series/one-piece-1/', 'https://gogoanime.by/series/sousou-no-frieren-online/']) {
  const p = await seriesPrefix(u);
  console.log(`${u.slice(29)} → ${p.status} links=${p.epLinks} prefix="${p.prefix}"`);
}

console.log('\n=== 2. constructed episode URLs ===');
for (const u of [
  'https://gogoanime.by/one-piece-episode-5-english-subbed/',
  'https://gogoanime.by/sousou-no-frieren-online-episode-1-english-subbed/',
]) {
  const r = await g(u);
  const real = r.body.includes('player-type-link');
  console.log(`${u.slice(29)} → ${r.status} real=${real}`);
}

console.log('\n=== 3. full Mega chain ===');
console.log('One Piece ep1 SUB:');
console.log(JSON.stringify(await resolveMega('https://gogoanime.by/one-piece-episode-1-english-subbed/'), null, 1).slice(0, 500));
console.log('One Piece ep1 DUB:');
console.log(JSON.stringify(await resolveMega('https://gogoanime.by/one-piece-episode-1-english-dubbed/'), null, 1).slice(0, 500));
console.log('Frieren ep1 SUB:');
console.log(JSON.stringify(await resolveMega('https://gogoanime.by/sousou-no-frieren-online-episode-1-english-subbed/'), null, 1).slice(0, 500));
