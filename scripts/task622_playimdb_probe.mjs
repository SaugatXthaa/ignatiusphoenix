// task622_playimdb_probe.mjs — Lane 3 root-cause probe (research-only).
// Probe streamdata.vaplayer.ru/api.php exactly as the lane + provider dial it
// (headers Origin/Referer https://nextgencloudfabric.com), several tmdb ids,
// then a small set of endpoint/param variants (≤4) + host liveness.
const API_BASE = 'https://streamdata.vaplayer.ru/api.php';
const HEADERS = {
  Origin: 'https://nextgencloudfabric.com',
  Referer: 'https://nextgencloudfabric.com/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

async function probe(label, url, ua) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers: { ...HEADERS, ...(ua ? { 'User-Agent': ua } : {}) }, signal: AbortSignal.timeout(15000) });
    const body = await res.text();
    const ct = res.headers.get('content-type') || '';
    console.log(`[${label}] ${res.status} ${Date.now() - t0}ms ct=${ct} len=${body.length}`);
    console.log(`    body: ${body.slice(0, 420).replace(/\s+/g, ' ')}`);
    try {
      const j = JSON.parse(body);
      const d = j?.data;
      console.log(`    parsed: status_code=${JSON.stringify(j?.status_code)} status=${JSON.stringify(j?.status)} data?=${Boolean(d)} stream_urls=${Array.isArray(d?.stream_urls) ? d.stream_urls.length : 'absent'} file_name=${JSON.stringify(d?.file_name || null)}`);
    } catch { console.log('    (not JSON)'); }
  } catch (e) {
    console.log(`[${label}] ERROR ${String(e?.cause?.code || e?.message || e).slice(0, 120)} (${Date.now() - t0}ms)`);
  }
  await new Promise((r) => setTimeout(r, 900));
}

async function main() {
  console.log(`=== task622 playimdb upstream probe ${new Date().toISOString()} ===`);
  // 1) host liveness (root)
  await probe('root GET /', 'https://streamdata.vaplayer.ru/', HEADERS['User-Agent']);

  // 2) the exact lane/provider queries
  await probe('Iron Man  tmdb=1726 movie', `${API_BASE}?tmdb=1726&type=movie`);
  await probe('Oppenheimer tmdb=872585 movie', `${API_BASE}?tmdb=872585&type=movie`);
  await probe('Breaking Bad tmdb=1396 tv s1e1', `${API_BASE}?tmdb=1396&type=tv&s=1&e=1`);
  await probe('Frieren tmdb=209867 tv s1e1', `${API_BASE}?tmdb=209867&type=tv&s=1&e=1`);

  // 3) header/param sensitivity
  await probe('Iron Man MOBILE-UA', `${API_BASE}?tmdb=1726&type=movie`, MOBILE_UA);
  await probe('Iron Man bare-UA (no origin/referer)', `${API_BASE}?tmdb=1726&type=movie`, 'curl/8.5.0');

  // 4) endpoint/param variants (bounded — 4 tries)
  await probe('VAR api.php?tmdb=1726 (no type)', `${API_BASE}?tmdb=1726`);
  await probe('VAR api.php?imdb=tt0371746&type=movie', `${API_BASE}?imdb=tt0371746&type=movie`);
  await probe('VAR api2.php?tmdb=1726&type=movie', 'https://streamdata.vaplayer.ru/api2.php?tmdb=1726&type=movie');
  await probe('VAR api.php?tmdb=1726&type=movie&season=1&episode=1', `${API_BASE}?tmdb=1726&type=movie&season=1&episode=1`);

  console.log('=== playimdb probe done ===');
}
main();
