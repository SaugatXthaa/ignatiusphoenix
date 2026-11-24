// Task 622 — LANE 3ii evidence: animesalt.cx search for "Breaking Bad" — what
// does the WP search return, and what do the scorer gates pass?
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry } = require_('../src/utils/guardedProbe.cjs');
const mod = require_('../src/nuvio/animesalt.cjs');

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const gs = (await import('got-scraping')).gotScraping;

async function grab(url, ua) {
  const p = assertPublicProbeEntry(url);
  try {
    const res = await gs(p.href, {
      headers: { 'user-agent': ua, accept: 'text/html,*/*', 'accept-language': 'en-US,en;q=0.9' },
      timeout: { request: 14000 }, throwHttpErrors: false, followRedirect: true,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '' };
  } catch (e) { return { status: 0, error: String(e?.code || e?.message || e).slice(0, 100), body: '' }; }
}

for (const [tag, ua] of [['desktop-155', DESKTOP], ['mobile', MOBILE]]) {
  const r = await grab('https://animesalt.cx/?s=' + encodeURIComponent('Breaking Bad'), ua);
  console.log(`[${tag}] GET /?s=Breaking%20Bad → ${r.status} (${r.body.length}b)${r.error ? ' ERR:' + r.error : ''}`);
  if (r.status === 200 && r.body.length > 500) {
    const cards = mod.parseSearchResults(r.body);
    console.log(`  cards parsed: ${cards.length}`);
    for (const c of cards.slice(0, 8)) {
      const s = mod.scoreSearchResult(c.title, 'Breaking Bad', true) + mod.scoreClassBonus(c.url, true);
      console.log(`    score=${s.toFixed(3)} "${c.title.slice(0, 60)}" → ${c.url}`);
    }
    break;
  }
}
