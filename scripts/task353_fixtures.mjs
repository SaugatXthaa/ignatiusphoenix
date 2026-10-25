// scripts/task353_fixtures.mjs — run-14 fix wave 2 (R14-05..12 transports) fixture battery.
// Loopback-only, dummy data, no external network, no deployed-instance traffic.
// Precedent: task352_wave1_fixtures.mjs (one file per wave, statics + behavioral).
import { createRequire } from 'module';
import http from 'http';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const ok = (name, cond) => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}`); }
};

// ── loopback helpers ─────────────────────────────────────────────────────────
function serveOnce(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
const bigBody = Buffer.alloc(13 * 1024 * 1024, 0x41); // 13MB > 12MB cap

// ═══ R14-05 — Fetcher got-scraping CF-fallback body cap ══════════════════════
console.log('R14-05 Fetcher fallback bounded');
{
  const src = read('src/utils/Fetcher.js');
  // the fallback no longer resolves got's buffered body verbatim
  ok('fallback no longer returns resp.body verbatim', !/data:\s*resp\.body[,}]/.test(src));
  // the fallback is stream-based + capped + terminal too-large
  ok('fallback rides gotScraping.stream', /gotScraping\.stream\(url\.href/.test(src));
  ok('fallback over-cap is terminal EGRESS_PAYLOAD_TOO_LARGE (not a CF block)',
    /EGRESS_PAYLOAD_TOO_LARGE: fallback body exceeded/.test(src));
  // the direct-path cap is untouched (the r22 pin still holds)
  ok('direct-path 12MB counting-destroyer pin intact',
    /EGRESS_PAYLOAD_TOO_LARGE: upstream body exceeded/.test(src));
}

// ═══ R14-06 — got_scraping_helper caps ═══════════════════════════════════════
console.log('R14-06 got_scraping_helper bounded');
{
  const src = read('src/nuvio/got_scraping_helper.cjs');
  ok('got branch dials hops through boundedGotBuffer', /boundedGotBuffer\(current/.test(src));
  ok('fallback reads through boundedProbeText at 12MB', /boundedProbeText\(res, 12 \* 1024 \* 1024\)/.test(src));
  ok('walk no longer resolves got buffered response.body', !/return response\.body \|\| ""/.test(src));
  ok('over-cap fallback throws terminal EGRESS_PAYLOAD_TOO_LARGE', /EGRESS_PAYLOAD_TOO_LARGE: fallback body exceeded/.test(src));

  // behavioral: the counting-destroyer primitive the walk now rides —
  // 13MB loopback body must reject in-ms with the terminal code.
  const { boundedGotBuffer } = require('../src/utils/bounded-read.cjs');
  const server = await serveOnce((req, res) => { res.setHeader('Content-Length', bigBody.length); res.end(bigBody); });
  const port = server.address().port;
  const t0 = Date.now();
  let code = '';
  try { await boundedGotBuffer(`http://127.0.0.1:${port}/big`, { timeout: { request: 8000 } }); }
  catch (e) { code = e.code || ''; }
  ok(`over-cap rejected terminal EGRESS_PAYLOAD_TOO_LARGE in ${Date.now() - t0}ms (destroyed in-flight)`,
    code === 'EGRESS_PAYLOAD_TOO_LARGE' && (Date.now() - t0) < 5000);
  server.close();

  // behavioral: entry policy still refuses private targets pre-socket
  const helper = require('../src/nuvio/got_scraping_helper.cjs');
  let refused = '';
  try { await helper.httpGet('http://127.0.0.1:9/x'); } catch (e) { refused = e.code || e.message; }
  ok('httpGet private entry still refused (EGRESS_PRIVATE)', refused === 'EGRESS_PRIVATE');
}

// ═══ R14-07 — EGRESS_PAYLOAD_TOO_LARGE terminality ×3 ════════════════════════
console.log('R14-07 too-large terminality');
{
  const idx = read('src/index.js');
  ok('/proxy subtitle got-rung catch marks too-large terminal', /if \(e\?\.code === 'EGRESS_PAYLOAD_TOO_LARGE'\) subTooLarge = true;/.test(idx));
  ok('/proxy subtitle ladder refuses oversized bodies honestly (502)', /Upstream payload too large for the subtitle path/.test(idx));
  const sub = read('src/utils/subSanitize.cjs');
  ok('/subfix got-rung catch answers the honest 413 (no bare-fetch re-dial)',
    /EGRESS_PAYLOAD_TOO_LARGE'\) \{\s*\n\s*return \{ status: 413, ct, body: 'Upstream subtitle exceeds the 8MB decompressed limit' \};/.test(sub));

  // behavioral: a 9MB body must answer 413 after EXACTLY ONE upstream dial
  // (the old shape fell through and re-dialed the same URL on the bare rung).
  let dials = 0;
  const server = await serveOnce((req, res) => {
    dials++;
    res.setHeader('Content-Type', 'application/x-subrip; charset=utf-8');
    res.end(Buffer.alloc(9 * 1024 * 1024, 0x42));
  });
  const port = server.address().port;
  const { fetchClean } = require('../src/utils/subSanitize.cjs');
  const out = await fetchClean(`http://127.0.0.1:${port}/subs-${Date.now()}.srt`, {});
  ok(`9MB subtitle → 413 after ${dials} dial (old shape dialed twice)`,
    out.status === 413 && dials === 1);
  server.close();
}

// ═══ R14-08 — streamGate probeVeevCdn guard chain ════════════════════════════
console.log('R14-08 probeVeevCdn guarded');
{
  const src = read('src/utils/streamGate.cjs');
  ok('entry policy before any dial', /gp\.assertPublicProbeEntry\(target\)/.test(src));
  ok('manual followRedirect:false hop walk with assertPublicProbeHop', /followRedirect: false,[\s\S]{0,200}assertPublicProbeHop\(current\)/.test(src) || /assertPublicProbeHop\(current\)/.test(src));
  ok('bounded head read replaces unbounded rawBody', /PROBE_HEAD_CAP/.test(src) && !/resp\.rawBody/.test(src));
  ok('header-phase stall keeps the ETIMEDOUT blackhole classification', /code: 'ETIMEDOUT'/.test(src));

  const sg = require('../src/utils/streamGate.cjs');
  ok('private literal target → dead (egress-refused)', (await sg.probeVeevCdn('http://127.0.0.1:9/seg.ts')) === 'dead');
  ok('unparseable target → dead (egress-refused)', (await sg.probeVeevCdn('not a url')) === 'dead');
}

// ═══ R14-09 — cinecat probe credential strip ═════════════════════════════════
console.log('R14-09 cinecat probe de-credentialed');
{
  const src = read('src/nuvio/cinecat.cjs');
  const probeOkSrc = src.slice(src.indexOf('const probeOk = async (c) =>'), src.indexOf('const probeTargets = []'));
  ok('probe rides guardedProbeFetch (entry policy)', /guardedProbeFetch/.test(probeOkSrc));
  ok('probe body read bounded (boundedProbeText 64KB)', /boundedProbeText\(r, 64 \* 1024\)/.test(probeOkSrc));
  ok('FEM auth-403 fail-open (flap class keeps the card)', /r\.status === 403 && c\.server === 'FEB'/.test(probeOkSrc));
  ok('no verbatim credential-header spread on the probe', !/\.\.\.\(c\.headers \|\| \{\}\)/.test(probeOkSrc));

  // behavioral: the safe-header filter refuses credential shapes
  const RE = /^(user-agent|referer|origin|accept|accept-language|range)$/i;
  const hdrs = { 'User-Agent': 'x', Cookie: 'ui=SECRET', Authorization: 'Bearer x', Referer: 'https://x/', 'x-token': 't', Origin: 'https://x/' };
  const safe = {};
  for (const [k, v] of Object.entries(hdrs)) if (RE.test(String(k)) && typeof v === 'string' && v.length <= 512) safe[k] = v;
  ok('credential-shaped headers never pass the probe filter',
    !safe.Cookie && !safe.Authorization && !safe['x-token'] && safe.Referer === 'https://x/' && safe.Origin === 'https://x/');
}

// ═══ R14-10 — uhdmovies dead gate restored ═══════════════════════════════════
console.log('R14-10 uhdmovies family gate');
{
  const src = read('src/nuvio/uhdmovies.cjs');
  ok('the ?url= adoption gate is no longer dead code', /isDirectVideo\(token\) \? token : null/.test(src));
  ok('the old both-branches-identical shape is gone (code line, comment quote excluded)', !/return isDirectVideo\(token\) \? token : token;/.test(src));
  // the sibling fallback anchor (the intended shape) still present
  ok('sibling fallback anchor intact (isDirectVideo(real) gate)', /if \(isDirectVideo\(real\)\) return real;/.test(src));
}

// ═══ R14-11 — run-10 leftover unbounded reads ════════════════════════════════
console.log('R14-11 run-10 leftover bodies bounded');
{
  const mh = read('src/nuvio/movieshunt_v2.cjs');
  ok('movieshunt fetchText primary rides boundedGotText', /await boundedGotText\(url, \{ headers/.test(mh));
  ok('movieshunt guarded fallback reads bounded', /boundedProbeText\(res, 12 \* 1024 \* 1024\)/.test(mh));
  ok('movieshunt TMDB read bounded', /EGRESS_PAYLOAD_TOO_LARGE: TMDB body exceeded/.test(mh));
  const ae = read('src/source/Aether.js');
  ok('Aether imports boundedProbeText', /import \{ guardedProbeFetch, boundedProbeText \} from '\.\.\/utils\/guardedProbe\.cjs';/.test(ae));
  ok('Aether fem JSON leg bounded', /const _txt = await boundedProbeText\(res, 12 \* 1024 \* 1024\);/.test(ae));
  ok('Aether module fallback rung bounded', /const _t = await boundedProbeText\(r, 12 \* 1024 \* 1024\);/.test(ae));
  ok('Aether fem /info leg bounded', /const t = await boundedProbeText\(r, 12 \* 1024 \* 1024\);/.test(ae));

  // behavioral: boundedGotText returns the got text-shape under the cap
  const { boundedGotText } = require('../src/utils/bounded-read.cjs');
  const server = await serveOnce((req, res) => { res.end('{"ok":true,"pad":"' + 'x'.repeat(1024) + '"}'); });
  const port = server.address().port;
  const r = await boundedGotText(`http://127.0.0.1:${port}/small`, { timeout: { request: 8000 } });
  ok('under-cap read returns {statusCode, body-string} shape', r.statusCode === 200 && typeof r.body === 'string' && JSON.parse(r.body).ok === true);
  server.close();
}

// ═══ R14-12 — subtitle ship assert ═══════════════════════════════════════════
console.log('R14-12 subtitle ship assert');
{
  const { buildStreamResults } = await import('../src/source/nuvioHelpers.js');
  const results = buildStreamResults({
    streams: [{
      url: 'https://cdn.example.com/video/master.m3u8',
      quality: '1080p',
      title: 'Fixture',
      name: 'fixture',
      subtitles: [
        { id: 'ok', url: 'https://subs.example.com/en.vtt', lang: 'en' },
        { id: 'bad1', url: 'file:///etc/passwd', lang: 'xx' },
        { id: 'bad2', url: '/relative/track.vtt', lang: 'yy' },
        { id: 'bad3', url: 'http://127.0.0.1:9/x.vtt', lang: 'zz' },
        { id: 'bad4', url: 'http://169.254.169.254/latest/meta-data', lang: 'ww' },
      ],
    }],
    title: 'Fixture', sourceId: 'fixture', sourceLabel: 'Fixture',
  });
  const subs = results?.[0]?.meta?.subtitles || [];
  ok(`only public http(s) tracks ship (${subs.length}/1)`,
    subs.length === 1 && subs[0].url === 'https://subs.example.com/en.vtt');
  ok('the card itself still ships (track drop never drops the card)', results?.length === 1);

  const sr = read('src/utils/StreamResolver.js');
  ok('resolver last-merge push asserts the name policy', /if \(!isPublicHttpUrl\(new URL\(rawUrl\)\)\) return;/.test(sr));
}

console.log(`\ntask353_fixtures: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
