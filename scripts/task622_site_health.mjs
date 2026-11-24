// Task 622 — broad site health probe for the dead lanes: direct curl-class probes
// with desktop UA + mobile UA, checking status/CF markers/redirects.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { guardedProbeFetch } = require_('../src/utils/guardedProbe.cjs');

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const TARGETS = [
  ['moviebox api', 'https://h5-api.aoneroom.com', 'moviebox API'],
  ['moviebox site', 'https://movie-box.co', 'moviebox site'],
  ['animotvslash', 'https://animotvslash.org', 'animo lane site'],
  ['videasy player', 'https://player.videasy.net', 'videasy player api'],
  ['animecube', 'https://animecube.live', 'animecube site'],
  ['asiantv1.lol', 'https://asiantv1.lol', 'asiantv site'],
  ['pixeldrain', 'https://pixeldrain.com', 'antarctica chain'],
  ['rogmovies', 'https://rogmovies.autos', 'rogmovies site'],
  ['animesalt.cx', 'https://animesalt.cx', 'animesalt site'],
  ['ravok.buzz', 'https://ravok.buzz', 'animesalt chain host'],
  ['nikastream.blog', 'https://nikastream.blog', 'nikastream site'],
  ['nika-anikoto api', 'https://nika-anikoto-api.clashwithsudeep.workers.dev', 'nikastream upstream api'],
  ['moviesdrive', 'https://new2.moviesdrive.cyou', 'moviesdrivev2 site'],
  ['megaplay.buzz', 'https://megaplay.buzz', 'shared chain host'],
];

async function probe(url, ua) {
  try {
    const r = await guardedProbeFetch(url, {
      headers: { 'User-Agent': ua, Accept: 'text/html,*/*', 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });
    const cfMark = r.headers?.get?.('server') || r.headers?.get?.('server') || '';
    let loc = '';
    try { loc = r.headers?.get?.('location') || ''; } catch {}
    return { status: r.status, server: cfMark, loc, cfMitigated: (() => { try { return r.headers?.get?.('cf-mitigated') || ''; } catch { return ''; } })() };
  } catch (e) {
    return { error: String(e?.cause?.message || e?.message || e).slice(0, 110) };
  }
}

for (const [name, url, note] of TARGETS) {
  const d = await probe(url, DESKTOP);
  const m = await probe(url, MOBILE);
  const fmt = (x) => x.error ? `ERR ${x.error}` : `${x.status}${x.loc ? ' →' + x.loc.slice(0, 60) : ''}${x.cfMitigated ? ' CF-MIT:' + x.cfMitigated : ''} srv:${x.server || '?'}`;
  console.log(`${name.padEnd(22)} desktop: ${fmt(d)}  |  mobile: ${fmt(m)}  (${note})`);
}
