// Prod behavioral verify: anisnatch cards + stellar 4K on the live deployment
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';

async function round(path) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(120000) });
  const j = await res.json();
  return { streams: j.streams || [], ms: Date.now() - t0 };
}

(async () => {
  let pass = 0, fail = 0;
  const ok = (name, cond, extra) => { console.log((cond ? '  PASS ' : '  FAIL ') + name + (extra ? ' — ' + extra : '')); cond ? pass++ : fail++; };

  // 1. Stellar 4K on prod (Inception movie)
  console.log('=== stellar 4K (Inception) ===');
  let r = await round('/stream/movie/tt1375666.json');
  let stellar = r.streams.filter(s => /Stellar/i.test(s.name || ''));
  const fourK = stellar.filter(s => /4K|2160/i.test(s.name));
  ok('stellar cards present', stellar.length > 0, stellar.length + ' cards in ' + Math.round(r.ms / 1000) + 's');
  ok('stellar 4K card present', fourK.length > 0, fourK.map(s => s.name).slice(0, 2).join(' | '));
  if (fourK.length) {
    // probe the 4K master through the wire url
    const u = fourK[0].url;
    const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    const txt = await res.text();
    ok('stellar 4K master answers #EXTM3U', res.ok && txt.includes('#EXTM3U'), res.status + ' ' + txt.slice(0, 12));
    ok('stellar 4K master carries 2160p variant', /3840|2160/.test(txt.split('#EXT-X-STREAM-INF').slice(0, 4).join('')), '');
  }

  // 2. AniSnatch on prod (Naruto S1E1, re-poll)
  console.log('=== anisnatch (Naruto S1E1) ===');
  r = await round('/stream/series/tt0877057:1:1.json');
  r = await round('/stream/series/tt0877057:1:1.json'); // re-poll (caches warm)
  let ani = r.streams.filter(s => /AniSnatch/i.test(s.name || ''));
  const dubs = ani.filter(s => /\[DUB\]/.test(s.name));
  const subs = ani.filter(s => /\[SUB\]/.test(s.name));
  const softs = ani.filter(s => /\[SOFT-SUB\]/.test(s.name));
  const withSubs = ani.filter(s => s.subtitles && s.subtitles.length);
  ok('anisnatch cards present', ani.length > 0, ani.length + ' cards in ' + Math.round(r.ms / 1000) + 's');
  ok('sub cards', subs.length > 0, subs.length + '');
  ok('dub cards', dubs.length > 0, dubs.length + '');
  ok('subtitle files attached', withSubs.length > 0, withSubs[0] ? withSubs[0].subtitles.length + ' langs' : '');
  if (ani.length) {
    const s = ani[0];
    const res = await fetch(s.url, { headers: { 'User-Agent': 'Mozilla/5.0', ...(s.behaviorHints || {}) }, signal: AbortSignal.timeout(15000) }).catch(e => null);
    ok('top card url reachable', !!res && res.ok, res ? res.status + '' : 'fetch fail');
  }

  // 3. AniSnatch anime movie on prod (Your Name)
  console.log('=== anisnatch (Your Name movie) ===');
  r = await round('/stream/movie/tt5311514.json');
  r = await round('/stream/movie/tt5311514.json');
  ani = r.streams.filter(s => /AniSnatch/i.test(s.name || ''));
  ok('anisnatch movie cards present', ani.length > 0, ani.length + ' cards');

  console.log(`\n=== PROD VERIFY: ${pass} PASS / ${fail} FAIL ===`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL:', e.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); });
