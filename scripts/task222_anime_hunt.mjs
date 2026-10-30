// Task 222: anime source hunt — batch liveness + API-shape probe of candidates
// NOT yet in the registry (67+ sources checked against src/source/index.js).
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = (url, hdr = {}) => gotScraping({
  url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  headers: { 'User-Agent': UA, ...hdr }, throwHttpErrors: false,
  timeout: { request: 15000 },
});
const probe = async (tag, url, hdr = {}) => {
  try {
    const r = await g(url, hdr);
    const b = String(r.body || '');
    const title = (b.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    const cf = /just a moment|cf-challenge|captcha/i.test(b);
    console.log(`${tag.padEnd(22)} ${r.statusCode} ${String(b.length).padStart(7)}b ${cf ? '[CF-GATE] ' : ''}${title.slice(0, 45)}`);
    return { status: r.statusCode, len: b.length, body: b };
  } catch (e) { console.log(`${tag.padEnd(22)} ERR ${e.message.slice(0, 55)}`); return null; }
};

await probe('allanime-api', 'https://api.allanime.day/api?variables=%7B%22search%22:%7B%22allowAdult%22:false%7D%7D');
await probe('allanime-graphql', 'https://allanime.day');
await probe('animepahe', 'https://animepahe.ru/');
await probe('animepahe-si', 'https://animepahe.si/');
await probe('animenosub', 'https://www.animenosub.to/');
await probe('animeowl-live', 'https://animeowl.live/');
await probe('kaido', 'https://kaido.to/');
await probe('anitaku', 'https://anitaku.pe/');
await probe('9animetv', 'https://9animetv.to/');
await probe('aniplay', 'https://aniplaynow.live/');
await probe('miruro', 'https://miruro.tv/');
await probe('animekhor', 'https://animekhor.org/');
await probe('donghua-stream', 'https://donghua.stream/');
await probe('anitaku-biz', 'https://anitaku.bz/');
await probe('gogoanime-by', 'https://gogoanime.by/');
