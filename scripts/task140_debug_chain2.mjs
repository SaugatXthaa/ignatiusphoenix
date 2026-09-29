// Task 140 — debug Animo embed chain + AniKage CF bypass with got-scraping
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';
const CDN = 'https://cdn.4animo.xyz';

async function show(label, res, max = 400) {
  const text = await res.text();
  console.log(`\n[${label}] ${res.status} ${res.headers.get('content-type') || ''} len=${text.length}`);
  console.log(`  ${text.slice(0, max).replace(/\s+/g, ' ')}`);
  return text;
}

// ---- ANIMO embed chain for Frieren E1 (episode.id=4439, embed_id=107257, ani=154587/1) ----
console.log('===== ANIMO EMBED CHAIN =====');
const episode = { id: 4439, ani: '154587/1', embed_id: '107257' };
const targets = [
  { server: 'a-1', url: `${CDN}/embed/a-1/${episode.id}/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1` },
  { server: 's-1', url: `${CDN}/embed/s-1/${episode.embed_id || episode.id}/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1` },
  { server: 'hd-1', url: `${CDN}/embed/hd-1/ani/${episode.ani}/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1` },
];
const EMBED_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.7',
};
for (const t of targets) {
  try {
    const res = await fetch(t.url, { headers: EMBED_HEADERS, signal: AbortSignal.timeout(20000) });
    const text = await show(`animo:embed ${t.server}`, res, 250);
    const tokenMatch = text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
    console.log(`  token: ${tokenMatch ? tokenMatch[1].slice(0, 40) + '…' : 'NOT FOUND'}`);
    if (!tokenMatch) {
      // dump interesting script srcs / iframe hints
      const srcs = [...text.matchAll(/src="([^"]+)"/g)].map(m => m[1]).slice(0, 5);
      console.log(`  srcs: ${srcs.join(' | ')}`);
      const m3u8 = text.match(/https?:[^"']+\.(m3u8|mp4)[^"']*/);
      console.log(`  direct media in page: ${m3u8 ? m3u8[0].slice(0, 120) : 'none'}`);
    } else {
      const reqHeaders = {
        'User-Agent': UA, 'Accept': '*/*',
        'Referer': t.url, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty',
      };
      const srcRes = await fetch(`${CDN}/stream/getSources?t=${tokenMatch[1]}`, { headers: reqHeaders, signal: AbortSignal.timeout(20000) });
      const body = await srcRes.text();
      console.log(`  getSources: ${srcRes.status} len=${body.length} ${body.slice(0, 200).replace(/\s+/g, ' ')}`);
    }
  } catch (e) {
    console.log(`\n[animo:embed ${t.server}] FAIL: ${e.message}`);
  }
}

// ---- ANIKAGE with got-scraping (repo's proven CF bypass) ----
console.log('\n\n===== ANIKAGE got-scraping test =====');
const { gotScraping } = await import('got-scraping');
async function akGet(label, url) {
  try {
    const res = await gotScraping.get(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://anikage.cc/',
        'Origin': 'https://anikage.cc',
        'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin',
      },
      timeout: { request: 25000 },
      throwHttpErrors: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    const text = res.body.toString();
    console.log(`\n[${label}] ${res.statusCode} len=${text.length}`);
    console.log(`  ${text.slice(0, 300).replace(/\s+/g, ' ')}`);
    try { return JSON.parse(text); } catch { return null; }
  } catch (e) {
    console.log(`\n[${label}] FAIL: ${e.message}`);
    return null;
  }
}
const search = await akGet('ak:search', 'https://anikage.cc/api/media/anime/search?q=frieren&limit=5');
if (search) {
  const list = search.data || [];
  const first = list[0];
  console.log(`  slug: ${first?.slug}`);
  if (first) {
    for (const provider of ['koto', 'kiwi', 'wave']) {
      const src = await akGet(`ak:src-${provider}-sub`, `https://anikage.cc/api/media/anime/${first.slug}/episodes/1/sources?lang=sub&provider=${provider}`);
      if (src) {
        console.log(`  [${provider}] sources: ${JSON.stringify((src.sources || []).slice(0, 1)).slice(0, 300)}`);
        console.log(`  [${provider}] subtitles: ${JSON.stringify((src.subtitles || []).slice(0, 2)).slice(0, 300)}`);
      }
    }
    // dub on one provider
    await akGet('ak:src-koto-dub', `https://anikage.cc/api/media/anime/${first.slug}/episodes/1/sources?lang=dub&provider=koto`);
  }
}
