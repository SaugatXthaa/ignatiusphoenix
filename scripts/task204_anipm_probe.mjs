// Task 204 — ani.pm (anipm) token-lifetime probe.
// Symptom: /debug/source/anipm ships 2 cards whose master URLs 404 the moment
// an external client fetches them, while the same chain minted standalone
// (search → bootstrap → session → embed-session) yields tokens that stay 200
// for 60s+ and work cross-IP. This script runs the source's REAL code path
// (AniPm + repo Fetcher) and immediately re-fetches every minted card URL,
// then re-resolves through the raw chain for comparison.
import { AniPm } from '../src/source/AniPm.js';
import { Fetcher } from '../src/utils/Fetcher.js';
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HGO = { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] };
const BASE = process.env.BASE || 'http://127.0.0.1:7322';

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function probe(url, label) {
  try {
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, Accept: '*/*' },
      timeout: { request: 20000 },
      throwHttpErrors: false,
      followRedirect: false,
      headerGeneratorOptions: HGO,
    });
    log(label, r.statusCode, r.body.toString().slice(0, 10).replace(/\n/g, ' '));
    return r.statusCode;
  } catch (e) {
    log(label, 'ERR', String(e).slice(0, 90));
    return -1;
  }
}

// ── A. the source's own code path ──
const fetcher = new Fetcher(console);
const src = new AniPm(fetcher);
const ctx = { hostUrl: BASE, id: 'task204', ip: '127.0.0.1', config: { multi: 'on', en: 'on' } };
log('resolving via AniPm.handleInternal…');
const cards = await src.handleInternal(ctx, 'series', 'tt22248376:1:1');
log('cards shipped:', cards.length);
for (const [i, c] of cards.entries()) {
  log(`card${i} url:`, c.url.href.slice(0, 90) + '…');
  await probe(c.url.href, `  card${i} immediate refetch:`);
}

// ── B. raw chain for the same entry (search 'Frieren' → first hit) ──
const gj = async (u, h = {}) => {
  const r = await gotScraping.get(u, {
    headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Referer: 'https://ani.pm/', ...h },
    timeout: { request: 20000 },
    throwHttpErrors: false,
    headerGeneratorOptions: HGO,
  });
  try { return JSON.parse(r.body.toString()); } catch { return null; }
};
const s = await gj('https://ani.pm/api/anime/search?q=' + encodeURIComponent('Frieren'));
const hit = (s?.items || [])[0];
log('raw chain entry:', hit?.id, 'anilist', hit?.anilistId);
const bs = await gj(`https://ani.pm/api/anime/playback-bootstrap/anilist/${hit.anilistId}?ep=1&lang=sub`);
const p = new URLSearchParams({ selection: bs.settlarSelection, provider: 'anipm', ep: '1', channel: 'sub', telemetry: '0' });
const sess = await gj('https://ani.pm/api/anime/settlar/session?' + p.toString());
const t = new URL(sess.embedUrl).searchParams.get('t');
const embed = await gj('https://embed.settlar.io/api/embed/session?t=' + encodeURIComponent(t), { Referer: sess.embedUrl });
log('raw chain minted, expiresAt:', embed?.expiresAt);
if (embed?.source) {
  await probe(embed.source, '  raw master immediate:');
  await new Promise((r) => setTimeout(r, 5000));
  await probe(embed.source, '  raw master +5s:');
}
