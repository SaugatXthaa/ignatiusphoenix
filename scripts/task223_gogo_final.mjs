// Task 223 B2j — final gate matrix + dub + frieren chain proof.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, headers = {}) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};
const IFRAME_HDRS = { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html,application/xhtml+xml', Referer: 'https://gogoanime.by/player/' };
const decodeEntities = (s) => s.replace(/&amp;/g, '&');

async function gogoChain(episodeUrl) {
  const ep = await g(episodeUrl, { Referer: 'https://gogoanime.by/' });
  if (!ep.body.includes('player-type-link')) return { fail: `episode page no players (${ep.status})` };
  const rows = [...ep.body.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>\s*([^<]+?)\s*</g)].map((m) => [m[2].trim(), decodeEntities(m[1])]);
  const pick = rows.find(([l, s]) => /mega/i.test(l) && /source=embed/.test(s)) || rows.find(([, s]) => /source=embed/.test(s));
  if (!pick) return { fail: 'no embed row', labels: rows.map((r) => r[0]).join(',') };
  const player = await g(pick[1], { Referer: episodeUrl });
  const iframe = player.body.match(/<iframe[^>]+src="([^"]+)"[^>]*/)?.[1] || '';
  if (/megaplay\.su\/embed\.php\?sid=/.test(iframe)) return { kind: 'mpsu', iframe };
  const mv = iframe.match(/^https?:\/\/megavid\.buzz(\/mal\/[^?]+)$/);
  if (!mv) return { fail: `iframe ${iframe.slice(0, 80)}` };
  const page = await g(`https://megavid.buzz${mv[1]}`, IFRAME_HDRS);
  if (page.status !== 200) return { fail: `megavid page ${page.status}` };
  const sourceUrl = page.body.match(/"sourceUrl":"([^"]+)"/)?.[1];
  if (!sourceUrl) return { fail: 'no sourceUrl in payload' };
  const src = await g(new URL(sourceUrl, 'https://megavid.buzz').href, {
    Referer: `https://megavid.buzz${mv[1]}`, 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'X-Requested-With': 'XMLHttpRequest',
  });
  if (src.status !== 200) return { fail: `source ${src.status}` };
  const j = JSON.parse(src.body);
  return { kind: 'megavid', master: j.source, tracks: j.tracks || [], provider: j.provider };
}

// ── chain runs ───────────────────────────────────────────────────────────────
const sub = await gogoChain('https://gogoanime.by/one-piece-episode-1-english-subbed/');
console.log('OP ep1 sub:', JSON.stringify({ ...sub, master: sub.master?.slice(0, 70), tracks: sub.tracks?.map((t) => `${t.label}:${t.kind}`) }));

let dub = null;
try { dub = await gogoChain('https://gogoanime.by/one-piece-episode-1-english-dubbed/'); } catch (e) { dub = { fail: e.message }; }
console.log('OP ep1 dub:', JSON.stringify({ ...dub, master: dub.master?.slice(0, 70), tracks: dub.tracks?.map((t) => `${t.label}:${t.kind}`) }));

let fri = null;
try { fri = await gogoChain('https://gogoanime.by/sousou-no-frieren-episode-1-english-subbed/'); } catch (e) { fri = { fail: e.message }; }
console.log('Frieren ep1 sub:', JSON.stringify({ ...fri, master: fri.master?.slice(0, 70), tracks: fri.tracks?.map((t) => `${t.label}:${t.kind}`) }));

// ── gate matrix on cdnx.aniwatchtv.site + subs host ─────────────────────────
const master = sub.master;
if (master) {
  const noRef = await g(master);
  console.log(`\ncdnx master no-referer → ${noRef.status} ${noRef.body.slice(0, 40).replace(/\n/g, ' ')}`);
  const gogoRef = await g(master, { Referer: 'https://gogoanime.by/' });
  console.log(`cdnx master gogo-referer → ${gogoRef.status}`);
  const sub1 = sub.tracks?.[0]?.file;
  if (sub1) {
    const sNoRef = await g(sub1);
    console.log(`sub no-referer → ${sNoRef.status} ${sNoRef.body.slice(0, 30).replace(/\n/g, ' ')}`);
  }
  // height parse
  const withRef = await g(master, { Referer: 'https://megavid.buzz/' });
  const res = withRef.body.match(/RESOLUTION=\d+x(\d+)/);
  console.log('height:', res ? res[1] : '(none)');
}
