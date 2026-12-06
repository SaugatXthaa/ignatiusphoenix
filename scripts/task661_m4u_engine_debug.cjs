// Task 661 debug: call the engine's searchPosts directly with a wrapped fetch
const m = require('/home/z/my-project/phoenix-analysis/src/nuvio/movies4u.cjs');

const origFetch = global.fetch;
global.fetch = async function wrappedFetch(url, opts) {
  const u = String(url);
  const r = await origFetch(url, opts);
  if (u.includes('movies4u')) {
    const t = await r.clone().text().catch(() => '');
    console.log('[FETCH-TRACE]', r.status, u.slice(0, 110), '| bytes:', t.length, '| head:', t.slice(0, 80).replace(/\s+/g, ' '));
    return new Response(t, { status: r.status, headers: r.headers });
  }
  return r;
};

(async () => {
  const posts = await m.searchPosts('https://movies4u.fly', 'Inception');
  console.log('searchPosts ->', posts.length, 'posts');
  for (const p of posts) console.log('  ', p.title, '|', p.url);
  if (posts.length) {
    const s = m.scoreCandidate('Inception', 2010, posts[0].title, false, null);
    console.log('score:', s);
    const best = m.pickBestPost(posts, { title: 'Inception', year: '2010' }, false, null);
    console.log('pickBestPost:', best && best.url);
  }
  process.exit(0);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
