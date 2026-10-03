// Task 164: movielinkbd content-gate attack — state snapshot first.
// Re-establishes (from sandbox egress):
//   1. which family mirrors are up, where search stands (empty? rows?)
//   2. whether content pages /movie|series/{slug} are still Turnstile-403
//   3. cheap path variations that might dodge the CF rule (?amp, /download,
//      trailing slash, HEAD vs GET, api-ish paths)
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const MIRRORS = [
  'https://yju532.movielinkbd.pw',
  'https://7wjhad.movielinkbd.pw',
  'https://w23gdv.movielinkbd.pw',
  'https://vpha33.movielinkbd.pw',
  'https://we3rmb.movielinkbd.pw',
];

const g = async (url, opts = {}) => {
  try {
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*;q=0.8', ...(opts.headers || {}) },
      timeout: { request: 12000 }, throwHttpErrors: false,
      followRedirect: opts.followRedirect ?? true,
    });
    return { status: r.statusCode, body: r.body, headers: r.headers };
  } catch (e) {
    return { status: 0, body: '', error: String(e?.message || e).slice(0, 80) };
  }
};

const isChallenge = (b) => !b || /Just a moment|cf-challenge|challenge-platform|Attention Required/i.test(b);

// 1. mirror up-state + search status
for (const m of MIRRORS) {
  const root = await g(m + '/', { followRedirect: false });
  const loc = typeof root.headers?.location === 'string' ? root.headers.location : '';
  const search = await g(`${m}/search?q=Inception`);
  const rows = (search.body.match(/\/(?:movie|series|anime|drama)\/mKs_[^"#?]+/g) || []).length;
  console.log(`${m}  root=${root.status}${loc ? ' →' + loc.slice(0, 45) : ''}  search=${search.status} rows=${rows}${isChallenge(search.body) ? ' [CHALLENGE]' : ''}`);
}

// 2. resolve canonical base via redirector, get a real content slug from shards
const man = await g('https://yju532.movielinkbd.pw/search-suggest/manifest');
let v = null;
try { v = JSON.parse(man.body)?.v; } catch {}
console.log(`\nmanifest: ${man.status} v=${v}`);
let slug = null, section = 'movie';
if (v) {
  const shard = await g(`https://yju532.movielinkbd.pw/search-suggest/${v}/in`);
  try {
    const rows = JSON.parse(shard.body);
    const hit = rows.find(r => /inception/i.test(String(r[0])));
    if (hit) { slug = hit[1]; section = ['movie','series','anime','drama'].includes(hit[3]) ? hit[3] : 'movie'; }
    console.log(`shard 'in': ${shard.status} rows=${rows.length} inception→ ${slug} (${section})`);
  } catch (e) { console.log(`shard 'in' parse fail: ${shard.status}`); }
}

// 3. content page gate status across mirrors + path variations
if (slug) {
  const path = `/${section}/${slug}`;
  console.log(`\ncontent path: ${path}`);
  for (const m of ['https://yju532.movielinkbd.pw', 'https://7wjhad.movielinkbd.pw', 'https://w23gdv.movielinkbd.pw']) {
    const r = await g(m + path);
    const marker = r.body.includes('mlbdInlinePlayerData') ? ' [HAS-DATA]' : '';
    console.log(`${m}${path} → ${r.status}${isChallenge(r.body) ? ' [CHALLENGE]' : ''}${marker}`);
  }
  // variations on canonical
  const c = 'https://yju532.movielinkbd.pw';
  const vars = [
    `${c}${path}/`,
    `${c}${path}?amp=1`,
    `${c}${path}?ref=google`,
    `${c}/download/${slug}`,
    `${c}/api/${section}/${slug}`,
    `${c}/wp-json/wp/v2/posts?slug=${slug.split('/').pop()}`,
  ];
  for (const u of vars) {
    const r = await g(u);
    console.log(`var ${u.replace(c, '')} → ${r.status}${isChallenge(r.body) ? ' [CHALLENGE]' : ''}${r.body.includes('mlbdInlinePlayerData') ? ' [HAS-DATA]' : ''} len=${(r.body||'').length}`);
  }
}

// 4. sitemap / feed (often ungated)
for (const p of ['/sitemap.xml', '/sitemap_index.xml', '/feed', '/rss']) {
  const r = await g(c0(p));
  function c0(x) { return x; }
  console.log(`${p} → ${r.status} len=${(r.body || '').length}${isChallenge(r.body) ? ' [CHALLENGE]' : ''}`);
  if (r.status === 200 && (r.body || '').length > 500 && !isChallenge(r.body)) {
    console.log(`  sample: ${(r.body.match(/<loc>[^<]+<\/loc>/) || [''])[0].slice(0, 120)}`);
    break;
  }
}
