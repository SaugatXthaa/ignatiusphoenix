// task622_playimdb_probe2.mjs — one-request full-payload key dump (evidence)
const API = 'https://streamdata.vaplayer.ru/api.php?tmdb=1726&type=movie';
const HEADERS = {
  Origin: 'https://nextgencloudfabric.com',
  Referer: 'https://nextgencloudfabric.com/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};
async function main() {
  const res = await fetch(API, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
  const body = await res.text();
  console.log(`status=${res.status} len=${body.length}`);
  console.log(`FULL BODY:\n${body}`);
  try {
    const j = JSON.parse(body);
    console.log(`\ntop-level keys: ${JSON.stringify(Object.keys(j))}`);
    console.log(`data keys: ${JSON.stringify(j?.data && typeof j.data === 'object' ? Object.keys(j.data) : [])}`);
    console.log(`stream_urls present: ${('stream_urls' in (j?.data || {}))}`);
    console.log(`default_subs present: ${('default_subs' in j)}`);
  } catch (e) { console.log(`json parse fail: ${e?.message}`); }
}
main();
