// task622_animecube_probe5.mjs — watch-page payload census: where do the
// player sources live now? (case-insensitive embed hunt + RSC flight probe)
import { httpGet } from '../src/nuvio/got_scraping_helper.cjs';
import { isChallengeBody } from '../src/utils/cf-fetch.cjs';

const BASE = 'https://animecube.live';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0 Safari/537.36';

async function grab(url, referer, extraHeaders) {
  try {
    const body = await httpGet(url, {
      headers: { 'User-Agent': UA, Referer: referer || BASE + '/', ...(extraHeaders || {}) },
      timeout: 20000,
    });
    if (body && !isChallengeBody(body)) return { ok: true, len: String(body).length, body: String(body) };
    return { ok: false, why: body ? 'challenge-body' : 'empty', len: 0 };
  } catch (e) {
    return { ok: false, why: String(e?.code || e?.message || e).slice(0, 120), len: 0 };
  }
}

function ctx(body, re, span = 160, limit = 5) {
  const out = [];
  let m; const rx = new RegExp(re, 'gi');
  while ((m = rx.exec(body)) !== null && out.length < limit) {
    out.push(body.slice(Math.max(0, m.index - 40), m.index + span).replace(/\s+/g, ' '));
  }
  return out;
}

async function main() {
  console.log(`=== watch payload census ${new Date().toISOString()} ===`);
  const wp = await grab(BASE + '/watch/jj4gtp8', BASE + '/catalog');
  if (!wp.ok) { console.log(`[watch] failed: ${wp.why}`); return; }
  console.log(`[watch] len=${wp.len}`);
  for (const re of ['dailymotion', 'rumble', 'iframe', '<embed', 'player', 'sources', 'subtitle', '\\.m3u8', 'server action', 'action-id', '\\$ACTION_ID']) {
    const hits = ctx(wp.body, re, 150, 3);
    console.log(`[watch] /${re}/i → ${hits.length ? '\n      ' + hits.join('\n      ') : 'NONE'}`);
  }
  // episode-list markers in RSC payload
  for (const re of ['"episodes?"', 'episodeList', 'watch-page-player', 'episodeCode']) {
    const hits = ctx(wp.body, re, 180, 3);
    console.log(`[watch] /${re}/ → ${hits.length ? '\n      ' + hits.join('\n      ') : 'NONE'}`);
  }

  await new Promise((r) => setTimeout(r, 1200));

  // RSC flight probe — Next.js App Router flight data view
  const rsc = await grab(BASE + '/watch/jj4gtp8', BASE + '/catalog', { RSC: '1' });
  console.log(`[rsc] ok=${rsc.ok} len=${rsc.len}`);
  if (rsc.ok) {
    for (const re of ['dailymotion', 'rumble', 'm3u8', 'sources']) {
      const hits = ctx(rsc.body, re, 150, 3);
      console.log(`[rsc] /${re}/i → ${hits.length ? '\n      ' + hits.join('\n      ') : 'NONE'}`);
    }
  }

  await new Promise((r) => setTimeout(r, 1200));

  // title page — name mapping
  const tp = await grab(BASE + '/title/jj4gtp8', BASE + '/catalog');
  console.log(`[title] ok=${tp.ok} len=${tp.len}`);
  if (tp.ok) {
    const h1 = [...tp.body.matchAll(/<h1[^>]*>([^<]{2,80})<\/h1>/g)].map((m) => m[1]);
    console.log(`[title] h1: ${JSON.stringify(h1)}`);
    const eps = ctx(tp.body, 'episode', 120, 4);
    console.log(`[title] episode ctx: ${eps.length ? '\n      ' + eps.join('\n      ') : 'NONE'}`);
  }
  console.log('=== payload census done ===');
}
main();
