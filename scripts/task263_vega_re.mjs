// Task 263 — vegamovies2 RE via PROD rawfetch (sandbox egress cannot reach
// the vegamovies family — egress-split, Task 262).
//   1. search endpoint → check finalUrl (did the domain rotate?)
//   2. Inception post page (first 64KB) → link-domain census + nexdrive census
//   3. if truncated → retry through r.jina.ai for a text extraction
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const log = (...a) => console.log(...a);

async function rawfetch(url, params = '') {
  const u = `${BASE}/debug/rawfetch?url=${encodeURIComponent(url)}${params}`;
  const r = await fetch(u, { signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => null);
  return j;
}

// 1) search — where does it land now?
const s = await rawfetch('https://vegamovies.gallery/ts-search.php?q=Inception&page=1');
log('1) search status', s.status, 'finalUrl:', s.finalUrl || '?', 'len', (s.body || '').length);
try {
  const hits = JSON.parse(s.body).hits || [];
  log('   hits:', hits.length);
  hits.slice(0, 4).forEach((h) => log('   ·', h.document?.post_title?.slice(0, 60), '→', h.document?.permalink));
} catch { log('   body head:', String(s.body || '').slice(0, 200)); }

// 2) post page
const post = await rawfetch('https://vegamovies.gallery/inception-2010-hindi-dubbed-full-hd/', '&referer=' + encodeURIComponent('https://vegamovies.gallery/'));
log('2) post status', post.status, 'finalUrl:', post.finalUrl || '?', 'len', (post.body || '').length);
const html = String(post.body || '');
const domains = {};
for (const m of html.matchAll(/https?:\/\/[a-z0-9.-]+/gi)) {
  const d = m[0].replace(/^https?:\/\//, '');
  domains[d] = (domains[d] || 0) + 1;
}
const interesting = Object.entries(domains).filter(([d]) => !/vegamovies|wp-content|wp-includes|schema\.org|google|gstatic|w3\.org|yoast|gravatar|jquery|cloudflare|static\.|fonts|jsdelivr|cdn/.test(d));
log('   non-template link domains:', JSON.stringify(interesting));
log('   nexdrive mentions:', (html.match(/nexdrive/g) || []).length);
log('   fastdl mentions:', (html.match(/fastdl/g) || []).length);
log('   vegadrive mentions:', (html.match(/vegadrive/g) || []).length);
log('   vcloud mentions:', (html.match(/vcloud/g) || []).length);
log('   hubcloud/gdflix/drive mentions:', (html.match(/hubcloud|gdflix|drive\./g) || []).length);
// any <a href> at all in the first 64KB?
const hrefs = [...html.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"/gi)].map((m) => m[1]);
log('   anchor hrefs in first 64KB:', hrefs.length);
hrefs.slice(0, 12).forEach((h) => log('   ·', h.slice(0, 100)));
