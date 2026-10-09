// Task 223 — debug resolveMegaRow hop by hop (exact copy of source logic).
const BASE = 'https://gogoanime.by';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const IFRAME_CONTEXT = {
  'Sec-Fetch-Dest': 'iframe',
  'Sec-Fetch-Site': 'cross-site',
  'Sec-Fetch-Mode': 'navigate',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};
const decodeEntities = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#0?38;/g, '&');

async function fetchText(url, headers) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({
      url,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, ...(headers || {}) },
      throwHttpErrors: false,
      timeout: { request: 20000 },
    });
    console.log(`   [fetch] ${r.statusCode} ${url.slice(0, 90)}`);
    if (r.statusCode !== 200) return null;
    return String(r.body || '');
  } catch (e) { console.log(`   [fetch ERR] ${e.message} ${url.slice(0, 90)}`); return null; }
}

async function resolveMegaRow(episodeUrl) {
  const epHtml = await fetchText(episodeUrl, { Referer: `${BASE}/` });
  if (!epHtml) { console.log('   ep page null'); return null; }
  if (!epHtml.includes('player-type-link')) { console.log('   ep page has no player-type-link (len=' + epHtml.length + ', title=' + (epHtml.match(/<title>([^<]*)/)?.[1] || '') + ')'); return null; }
  const rows = [...epHtml.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>\s*([^<]+?)\s*</g)]
    .map((m) => [m[2].trim(), decodeEntities(m[1])])
    .filter(([, src]) => /source=embed/.test(src) && /^https?:\/\//.test(src));
  console.log('   rows:', rows.map((r) => r[0]).join(','));
  if (!rows.length) { console.log('   no embed-source rows passed filter'); return null; }
  const ordered = [...rows.filter(([l]) => /mega/i.test(l)), ...rows.filter(([l]) => !/mega/i.test(l))].slice(0, 3);
  for (const [label, playerUrl] of ordered) {
    console.log(`   → resolving row "${label}"`);
    const playerHtml = await fetchText(playerUrl, { Referer: episodeUrl });
    if (!playerHtml) { console.log('   player page null'); continue; }
    const iframe = playerHtml.match(/<iframe[^>]+class="player-iframe"[^>]+src="([^"]+)"/)?.[1]
      || playerHtml.match(/<iframe[^>]+src="([^"]+)"[^>]+class="player-iframe"/)?.[1]
      || playerHtml.match(/<iframe[^>]+src="([^"]+)"/)?.[1];
    if (!iframe) { console.log('   no iframe in player page (len=' + playerHtml.length + ')'); continue; }
    console.log('   iframe:', iframe.slice(0, 100));
    const mv = iframe.match(/^https?:\/\/megavid\.buzz(\/mal\/[^?#]+)/);
    if (mv) {
      const page = await fetchText(`https://megavid.buzz${mv[1]}`, { ...IFRAME_CONTEXT, Referer: playerUrl });
      if (!page) { console.log('   megavid page null'); continue; }
      const sourceUrl = page.match(/"sourceUrl":"([^"]+)"/)?.[1];
      console.log('   sourceUrl:', sourceUrl || '(none)');
      if (!sourceUrl) continue;
      const src = await fetchText(new URL(sourceUrl, 'https://megavid.buzz').href, {
        Referer: `https://megavid.buzz${mv[1]}`,
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json,text/plain,*/*',
      });
      if (!src) { console.log('   source endpoint null'); continue; }
      let j = null;
      try { j = JSON.parse(src); } catch { console.log('   source non-JSON:', src.slice(0, 80)); continue; }
      const master = j?.source || j?.sources?.file;
      if (!master) { console.log('   no master in json, keys:', Object.keys(j).join(',')); continue; }
      const masterBody = await fetchText(master, { Referer: 'https://megavid.buzz/' });
      if (!masterBody || !masterBody.includes('#EXTM3U')) { console.log('   master validation fail'); continue; }
      const height = Number(masterBody.match(/RESOLUTION=\d+x(\d+)/)?.[1]) || 1080;
      console.log(`   SUCCESS megavid height=${height} tracks=${(j.tracks || []).length}`);
      return { kind: 'megavid', master, height, tracks: j.tracks || [], provider: j.provider || null };
    }
    if (/^https?:\/\/megaplay\.su\/embed\.php\?sid=/.test(iframe)) {
      const embedHtml = await fetchText(iframe, { Referer: playerUrl });
      const file = embedHtml?.match(/file:\s*["']([^"']+\.m3u8[^"']*)["']/)?.[1];
      if (!file) { console.log('   mpsu no file'); continue; }
      const body = await fetchText(file, {});
      if (!body || !body.includes('#EXTM3U')) { console.log('   mpsu master fail'); continue; }
      console.log('   SUCCESS mpsu');
      return { kind: 'mpsu', master: file, height: null, tracks: [], provider: null };
    }
    console.log('   iframe host not integrable, next row');
  }
  return null;
}

console.log('=== OP ep1 sub ===');
console.log(JSON.stringify(await resolveMegaRow(`${BASE}/one-piece-episode-1-english-subbed/`))?.slice(0, 200));
