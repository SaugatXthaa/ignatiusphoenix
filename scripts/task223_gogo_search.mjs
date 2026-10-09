// Task 223 B2d — inspect ?s= search results, dub page reality, SD body.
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

// ── 1. ?s= page: what result links does it carry? ───────────────────────────
const s = await g('https://gogoanime.by/?s=frieren');
const links = [...new Set([...s.body.matchAll(/href=["']https?:\/\/gogoanime\.by\/([^"']{2,90})["']/g)].map((m) => m[1]))]
  .filter((l) => !/^(genres|bookmark|category|wp-|#)/.test(l));
console.log(`?s=frieren → ${s.status} len=${s.body.length}`);
console.log('non-nav links:', links.slice(0, 20).join('\n  '));
// "no results" marker?
console.log('no-result marker:', /no results|nothing found|no anime found/i.test(s.body));
// title tag
console.log('title:', s.body.match(/<title>([^<]*)</)?.[1]);

// ── 2. dub page reality check ───────────────────────────────────────────────
for (const u of ['https://gogoanime.by/solo-leveling-episode-1-english-dubbed/', 'https://gogoanime.by/one-piece-episode-1-english-dubbed/']) {
  const d = await g(u);
  const hasPlayer = d.body.includes('player-type-link');
  const title = d.body.match(/<title>([^<]*)</)?.[1];
  console.log(`${u.slice(29)} → ${d.status} len=${d.body.length} player=${hasPlayer} title="${title}"`);
}
// sub page control
const subCtl = await g('https://gogoanime.by/one-piece-episode-1-english-subbed/');
console.log(`control sub page → ${subCtl.status} player=${subCtl.body.includes('player-type-link')} title="${subCtl.body.match(/<title>([^<]*)</)?.[1]}"`);
// fresh sub page sids (current tokens)
const fresh = [...subCtl.body.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>([^<]*)</g)].map((m) => [m[2].trim(), m[1]]);
for (const [label, src] of fresh) console.log('fresh server:', label, src.slice(0, 120));
