// Task 616: direct upstream liveness for down sources from the sandbox egress.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function show(label, url, headers) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000), redirect: 'follow' });
    const body = await res.text();
    const challenge = /Just a moment|_cf_chl_opt|Verifying you are human/i.test(body);
    console.log(`${label}: HTTP ${res.status} len=${body.length} challenge=${challenge} ct=${res.headers.get('content-type') || ''}`);
    return body;
  } catch (e) { console.log(`${label}: ERROR ${String(e.message || e).slice(0, 100)}`); return ''; }
}

(async () => {
  await show('gotaku.to api search', 'https://gotaku.to/api/v1/titles?q=frieren&limit=5', { 'User-Agent': UA });
  await show('gotakuplay.nl', 'https://gotakuplay.nl/', { 'User-Agent': UA });
  await show('tenies embed', 'https://tenies.tv/embed/player.php?type=movie&id=1&color=5e68f2&lang=ka&rl=', { 'User-Agent': UA });
  await show('anisnatch.cz home', 'https://anisnatch.cz/home', { 'User-Agent': UA });
  await show('animotvslash wp search', 'https://animotvslash.org/wp-json/wp/v2/search?search=frieren&per_page=5&_fields=id,url,title', { 'User-Agent': UA });
  await show('gdflix file page (fastdl class)', 'https://new7.gdflix.io/', { 'User-Agent': UA });
  await show('videasy', 'https://videasy.to/', { 'User-Agent': UA });
})();
