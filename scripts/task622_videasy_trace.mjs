// Task 622 — videasy follow-up: full _debug.trace from the filmu pool + direct
// videasy.to reachability from this egress. Sequential, polite.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const KEY = 'c2bee5b74986ab27aa92f3056f1b1732775e7b12022cab6b5267ad26bc9f65f1';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(url, { ua = UA, timeoutMs = 15000, follow = false, headers = {} } = {}) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua, Accept: 'application/json, text/plain, */*', ...headers },
      redirect: follow ? 'follow' : 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text().catch(() => '');
    return { status: res.status, location: res.headers.get('location'), ct: res.headers.get('content-type'), text, full: text };
  } catch (e) {
    return { status: 0, error: String(e?.cause?.code || e?.message || e).slice(0, 200) };
  }
}

console.log('── A. filmu videasy _debug.trace (FULL) — Oppenheimer + GoT ──');
const urls = [
  'https://showbox.filmu.in/scrape/Videasy/movie/tmdb872585?tmdbId=872585&title=Oppenheimer&year=2023',
  'https://showbox.filmu.in/scrape/Videasy/tv/tmdb1399?tmdbId=1399&title=Game%20of%20Thrones&season=1&episode=1',
];
for (const u of urls) {
  const r = await get(u, { follow: true, headers: { 'x-api-key': KEY, Referer: 'https://embed.filmu.in/' }, timeoutMs: 25000 });
  console.log(`\nGET ${u}\n→ ${r.status}`);
  try {
    const j = JSON.parse(r.full);
    console.log(JSON.stringify({ name: j.name, sources: (j.sources || []).length, cached: j.cached, _debug: j._debug }, null, 1).slice(0, 2200));
  } catch { console.log('body:', (r.text || '').slice(0, 400)); }
  await sleep(3000);
}

console.log('\n── B. videasy hosts reachability from this egress (retry ×3) ──');
for (const host of ['player.videasy.net', 'player.videasy.to', 'videasy.to', 'www.videasy.to']) {
  let line = `${host}: `;
  for (let i = 0; i < 3; i++) {
    const r = await get(`https://${host}/movie/872585`, { follow: false, timeoutMs: 12000 });
    line += `${r.status}${r.error ? `(${r.error})` : ''}${r.location ? `→${r.location}` : ''} `;
    await sleep(1500);
  }
  console.log(line);
}

console.log('\n── C. videasy.to API paths (only if reachable) ──');
for (const u of [
  'https://player.videasy.to/api/movie/872585',
  'https://player.videasy.to/api/tv/1399/1/1',
  'https://player.videasy.net/api/movie/872585',
]) {
  const r = await get(u, { follow: true, timeoutMs: 15000 });
  console.log(`GET ${u} → ${r.status} ct=${r.ct || '-'} ${r.error ? `ERR ${r.error}` : (r.text || '').slice(0, 240).replace(/\s+/g, ' ')}`);
  await sleep(2000);
}

console.log('\n── D. filmu pool siblings (is showbox itself healthy?) ──');
for (const u of [
  'https://showbox.filmu.in/scrape/Singularity/movie/tmdb872585?tmdbId=872585&title=Oppenheimer&year=2023',
  'https://api.filmu.in/scrape/Videasy/movie/tmdb872585?tmdbId=872585&title=Oppenheimer&year=2023',
]) {
  const r = await get(u, { follow: true, headers: { 'x-api-key': KEY, Referer: 'https://embed.filmu.in/' }, timeoutMs: 25000 });
  console.log(`GET ${u}\n→ ${r.status} ${(r.text || '').slice(0, 260).replace(/\s+/g, ' ')}`);
  await sleep(3000);
}
process.exit(0);
