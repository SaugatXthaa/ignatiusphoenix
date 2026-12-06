// Task 661 phase 3 — domain aliveness sweep for verified-down sources.
// Checks each source's primary upstream domain(s) from THIS sandbox with a
// browser UA. Classifies: ALIVE / DEAD(dns/refused) / CF(challenge) / REDIR.
const DOMAINS = {
  // anime-class
  animecube: ['https://animecube.live'],
  animo: ['https://zanix.tr', 'https://flixera.co', 'https://cdn.4animo.xyz'],
  anichan: ['https://anichan.to'],
  gogoanime: ['https://gogoanime.by', 'https://megavid.buzz'],
  allwish: ['https://anirex.to', 'https://flixcloud.cc'],
  animesalt: ['https://animesalt.cx'],
  gotaku: ['https://gotaku.to'],
  toonworld4all: ['https://toonworld4all.me'],
  nekowatch: ['https://nekowatch.xyz'],
  anisnatch: ['https://anisnatch.cz'],
  animotvslash: ['https://animotvslash.org'],
  kadar: ['https://kadar.lol'],
  // movie-class
  moviebox: ['https://movie-box.co'],
  asiantv: ['https://asiantv1.lol'],
  vivarium: ['https://vivarium.st'],
  aether: ['https://fembox.aether.cx', 'https://www.febbox.com'],
  rogmovies: ['https://rogmovies.beauty'],
  katdrama: ['https://new.katmoviehd.top'],
  movies4u: ['https://movies4u.vet'],
  hdhub4uv2: ['https://new3.hdhub4u.free'],
  moviesmod: ['https://moviesmod.ai.in'],
  bollyflix: ['https://bollyflix.photo'],
  imdbplay: ['https://www.imdbplay.tech', 'https://vidbolt.xyz'],
  vidbolt: ['https://vidbolt.xyz'],
  mkvdrama: ['https://mkvdrama.net'],
  bingebang: ['https://bingebang.sx'],
  peckle: ['https://showbox.media', 'https://hls.shegu.net'],
  videasy: ['https://player.videasy.net', 'https://www.vidking.net'],
  // hls.lol family (atlantic/vidora upstreams)
  hls_lol: ['https://stream.hls.lol', 'https://shegu.hls.lol', 'https://pal.hls.lol', 'https://it.hls.lol', 'https://anime.hls.lol', 'https://lightspeed.hls.lol'],
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function check(url) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,*/*' } });
    const h = {};
    for (const k of ['server', 'cf-mitigated', 'cf-ray', 'location', 'content-type']) if (r.headers.has(k)) h[k] = r.headers.get(k).slice(0, 60);
    const body = await r.text().catch(() => '');
    const sig = body.slice(0, 400).replace(/\s+/g, ' ');
    let cls = 'ALIVE';
    if (r.status === 403 || r.status === 503 || h['cf-mitigated'] || /just a moment|challenge-platform|cf-browser-verification/i.test(body.slice(0, 3000))) cls = 'CF-CHALLENGE';
    else if (r.status >= 300 && r.status < 400) cls = 'REDIR->' + (h.location || '?');
    else if (r.status >= 400) cls = 'HTTP-' + r.status;
    return { url, status: r.status, cls, h, sig: sig.slice(0, 150) };
  } catch (e) {
    const m = String(e && e.cause && e.cause.code || e && e.message || e);
    return { url, status: 0, cls: /ENOTFOUND/.test(m) ? 'DNS-DEAD' : /ECONNREFUSED|ECONNRESET/.test(m) ? 'CONN-DEAD' : 'ERR', h: {}, sig: m.slice(0, 120) };
  } finally { clearTimeout(to); }
}

async function main() {
  for (const [src, urls] of Object.entries(DOMAINS)) {
    console.log(`\n== ${src} ==`);
    for (const u of urls) {
      const r = await check(u);
      console.log(`  ${r.cls} ${r.status} ${u}${r.h.location ? ' -> ' + r.h.location : ''}`);
      if (r.sig && r.cls !== 'ALIVE') console.log(`      sig: ${r.sig}`);
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
