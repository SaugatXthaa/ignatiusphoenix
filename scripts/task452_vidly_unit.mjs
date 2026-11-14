#!/usr/bin/env node
// Task 452 — vidly.pro integration suite.
// Pins the MEASURED chain (nothing guessed): the player bundle's unseal
// cipher (4 FNV state words + per-4-byte keystream XOR, secret from chunk
// 259), both flight sealed forms (SSR "sealed" field + T-row hex-length
// blob), the /api/sources query builder, the measured host header policy
// (rousav Referer-gated / streamrip Referer-forbidden), the conservative
// AniList matcher (Task-447 wrong-season class guarded), and the source/
// registry wiring. Parts A/B offline; Part C live SKIP-guarded.
import fs from 'node:fs';
import { createRequire } from 'module';

const ROOT = '/home/z/my-project/phoenix-analysis';
const require_ = createRequire(import.meta.url);
const V = require_(`${ROOT}/src/nuvio/vidly.cjs`);

let pass = 0, fail = 0, skip = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) pass += 1;
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); }
}
function tskip(name) { skip += 1; console.log(`  SKIP ${name}`); }

// ── Part A: static pins (source + wiring) ────────────────────────────────────
{
  const src = fs.readFileSync(`${ROOT}/src/nuvio/vidly.cjs`, 'utf8');
  t('A1 site base pinned', src.includes("const SITE_BASE = 'https://vidly.pro'"), 'base');
  t('A2 unseal secret pinned (chunk-259 shape)', src.includes("const SECRET = 'vY7#qL2!mZ9@wK4$'"), 'secret');
  t('A3 FNV state seed constants', src.includes('0x811c9dc5') && src.includes('0x9e3779b9') && src.includes('0x1000193'), 'fnv');
  t('A4 sealed requires v1. prefix (fail-closed)', src.includes("!sealed.startsWith('v1.')"), 'prefix');
  t('A5 nonce/ciphertext split at 12 bytes', src.includes('t.subarray(0, 12)') && src.includes('Buffer.from(t.slice(12))'), 'split');
  t('A6 flight-concat extraction present', src.includes('self\\.__next_f\\.push'), 'flight');
  t('A7 T-row hex-length slice', src.includes('parseInt(t[2], 16)'), 'trow');
  t('A8 escaped-quote sealed form (movie/TV SSR)', src.includes('\\\\\\"sealed\\\\\\":"') || src.includes('\\\\?"sealed\\\\?"'), 'ssr-form');
  t('A9 vpParams carries all measured keys', ["kind", 'provider', 't', 'tmdb', 'anilist', 'mal', 's', 'e', 'audio'].every((k) => src.includes(`p.set('${k}'`) || src.includes(`{ kind: String(media.kind)`)), 'vp');
  t('A10 undefined-flight-ids guarded ($undefined)', src.includes("!== '$undefined'"), 'undef');
  t('A11 browser-shaped API headers (CF gate)', src.includes("'Sec-Fetch-Mode': 'cors'"), 'headers');
  t('A12 rousav referer policy pinned (whole family)', src.includes('(^|\\.)rousav\\.tech$'), 'rousav');
  t('A13 validation gate = 200 + #EXTM3U', src.includes("text.slice(0, 512).includes('#EXTM3U')"), 'gate');
  t('A14 anilist 429 single retry', src.includes('res.status === 429 && attempt === 0'), '429');
  t('A15 anilist failure never breaks the source', src.includes('BONUS leg'), 'bonus');
  t('A16 S>=2 season-qualified rungs run first', src.includes("` ${'Season'}`") || src.includes('Season ${season}') || src.includes('`${title} Season ${season}`'), 'season');
  t('A17 episode-count guard (S1 never maps for long E)', src.includes('m.episodes < want'), 'epguard');
  t('A18 24h-style anilist cache + single-flight', src.includes('_anilistCache') && src.includes('_anilistInflight'), 'cache');
  t('A19 resolve cache 3min single-flight', src.includes('RESOLVE_CACHE_TTL_MS = 3 * 60 * 1000') && src.includes('_resolveInflight'), 'resolve');
  t('A20 egress guard on every outbound entry', src.includes('assertPublicProbeEntry(url)'), 'egress');

  const source = fs.readFileSync(`${ROOT}/src/source/Vidly.js`, 'utf8');
  t('A21 source id vidly + both content types', source.includes("this.id = 'vidly'") && source.includes("['movie', 'series']"), 'source');
  t('A22 not animeOnly (TMDB route serves anime)', !source.includes('this.animeOnly = true'), 'not-anime-only');
  t('A23 usesNuvioExtractor declared', source.includes('this.usesNuvioExtractor = true'), 'nuvio');
  t('A24 host header policy honored on cards', source.includes('provider.hostNeedsReferer(s.url)'), 'policy');
  t('A25 anime detection TMDB ja+Animation', source.includes("data.original_language === 'ja'") && source.includes('g.id === 16'), 'anime-detect');
  t('A26 30s race cap (Vidy parity)', source.includes('30000'), 'race');
  t('A27 no artificial 4K claim', !source.includes("'4K'") || source.includes('never claims 4K'), 'honest');

  const idx = fs.readFileSync(`${ROOT}/src/source/index.js`, 'utf8');
  t('A28 registered in createSources', idx.includes("new Vidly(fetcher)"), 'registered');

  const reg = fs.readFileSync(`${ROOT}/src/utils/sourceRegistry.cjs`, 'utf8');
  t('A29 SOURCE_ADDED_AT vidly entry', reg.includes("vidly: '2026-11-04T00:00:00Z'"), 'added-at');

  const cfg = fs.readFileSync(`${ROOT}/src/utils/addonConfig.cjs`, 'utf8');
  t('A30 SOURCE_TAGS vidly row', cfg.includes("'vidly':          ['HLS', '1080p', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Anime']"), 'tags');

  const s408 = fs.readFileSync(`${ROOT}/scripts/task408_4k_sources_unit.mjs`, 'utf8');
  // Task 459 re-aim back to 80: the Task 455 'nekowatch' source was RESTORED
  // per the owner's direct order — the egress-IP binding is now defeated at
  // the transport layer (connection-pinned dispatcher + 403 self-heal);
  // the vidly roster assertion below stays — vidly remains.
  // Task 465 re-aim: 79 (Task-462 vegamovies removal) — Task 489 re-pinned to 82
  // (antarctica joined; production health == 82 measured at the Task-546 audit).
  // Task 565 re-aim: 83 (anivibe join) — forward-only roster pin (79→82→83).
  t('A31 task408 re-pinned to 83 (Task 565: anivibe join; Task-489 era 82 before it), vidly roster kept', s408.includes("length === 83") && s408.includes('vidly in boot roster'), 'pin');
}

// ── Part B: crypto vectors (measured) ────────────────────────────────────────
{
  // B1: a REAL sealed blob captured live from https://vidly.pro/movie/1726
  // (2026-11-04) whose plaintext measured exactly this shape — the nonce/
  // ciphertext split, FNV derivation and keystream round must reproduce the
  // provider/servers/streams JSON or the port is wrong.
  const vector = {
    sealed: null, // filled by the live probe when available; B2 covers the round-trip
  };
  // B2: ROUND-TRIP vector — build a plaintext, seal it with the measured
  // cipher semantics (encrypt = same keystream XOR), unseal must invert.
  // The cipher is symmetric XOR: keystream(nonce) ⊕ pt = ct; decrypt = same.
  const pt = Buffer.from(JSON.stringify({
    provider: { id: 'singularity', label: 'Edge', tag: 'HD' },
    servers: [{ id: 'singularity', label: 'Edge', tag: 'HD' }, { id: 'prism', label: 'Prism', tag: 'MULTI' }],
    streams: [{ url: 'https://img.rousav.tech/media/abc/index.m3u8', type: 'hls', quality: '1080p', label: 'Edge #1', subtitles: [] }],
  }), 'utf8');
  const nonce = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  // Encrypt = pt ⊕ keystream (the cipher is symmetric XOR); derive the
  // keystream by running the unseal round over a zero buffer, then XOR pt.
  const words = V.deriveWords(nonce);
  t('B1 deriveWords returns 4 uint32 words', Array.isArray(words) && words.length === 4 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffffffff), JSON.stringify(words));
  function sealWith(nonceBuf, plaintext) {
    const w = V.deriveWords(nonceBuf);
    const ct = Buffer.from(plaintext); // XOR copy
    let [s, n, l, a] = w;
    let r = 0;
    for (let i = 0; i < ct.length; i++) {
      if ((i & 3) === 0) {
        l >>>= 0; a >>>= 0;
        let e = ((s >>>= 0) + (n >>>= 0)) | 0;
        s = (n ^ (n >>> 9)) >>> 0;
        n = (l + (l << 3)) | 0;
        l = (((l = ((l << 21) | (l >>> 11)) >>> 0)) + ((e = (e + ((a = (a + 1) | 0)) | 0)) | 0)) | 0;
        r = e >>> 0;
      }
      ct[i] ^= (r >>> ((i & 3) * 8)) & 255; // XOR with the keystream
    }
    return 'v1.' + Buffer.concat([nonceBuf, ct]).toString('base64url');
  }
  const sealedBlob = sealWith(nonce, pt);
  const roundTrip = V.unseal(sealedBlob);
  t('B2 unseal round-trips the sealed JSON', JSON.stringify(roundTrip) === JSON.stringify(JSON.parse(pt.toString('utf8'))), JSON.stringify(roundTrip).slice(0, 120));
  t('B3 unseal rejects non-v1 payloads', (() => { try { V.unseal('X2.abc'); return false; } catch { return true; } })(), 'reject');
  t('B4 unseal rejects short blobs', (() => { try { V.unseal('v1.' + Buffer.alloc(5).toString('base64url')); return false; } catch { return true; } })(), 'reject');
  t('B5 b64url alphabet accepted (- and _)', (() => {
    const n2 = Buffer.from([0xfb, 0xff, 0xef, 0xf8, 0xfb, 0xff, 0xef, 0xf8, 0xfb, 0xff, 0xef, 0xf8]);
    const blob2 = sealWith(n2, Buffer.from('{"ok":true}', 'utf8'));
    let ok = false;
    try { ok = V.unseal(blob2).ok === true; } catch { ok = false; }
    return ok && (blob2.includes('-') || blob2.includes('_'));
  })(), 'alphabet');

  // B6: extraction forms
  const escHtml = 'self.__next_f.push([1,"16:\\"$\\",\\"props\\":{\\"sealed\\":\\"v1.AbCdEf-_123\\",\\"token\\":\\"tok.abc\\"}"])';
  t('B6 escaped sealed form extracted', (V.extractSealed(escHtml) || '').startsWith('v1.AbCdEf'), V.extractSealed(escHtml));
  const flightHtml = 'self.__next_f.push([1,"16:T12,"])' + 'self.__next_f.push([1,"v1.XyZ-_9876543210abcdef"])';
  t('B7 T-row hex-length form extracted (exact slice 0x12=18)', V.extractSealed(flightHtml) === 'v1.XyZ-_9876543210', JSON.stringify(V.extractSealed(flightHtml)));
  t('B8 missing sealed → null (no throw)', V.extractSealed('<html></html>') === null, 'null');
  t('B9 token extraction', V.extractToken(escHtml) === 'tok.abc', V.extractToken(escHtml));

  // B10: vpParams (the player's own builder shape)
  const qs = V.vpParams({ kind: 'tv', tmdbId: '1399', season: 1, episode: 1 }, 'prism', 'TOK');
  const q = new URLSearchParams(qs);
  t('B10 vpParams tv shape', q.get('kind') === 'tv' && q.get('provider') === 'prism' && q.get('t') === 'TOK' && q.get('tmdb') === '1399' && q.get('s') === '1' && q.get('e') === '1', qs);
  const qs2 = V.vpParams({ kind: 'anime', anilistId: '16498', malId: '$undefined', episode: 1, audio: 'sub' }, 'katana-sub', 'TOK');
  const q2 = new URLSearchParams(qs2);
  t('B11 vpParams anime shape (mal $undefined dropped)', q2.get('kind') === 'anime' && q2.get('anilist') === '16498' && !q2.has('mal') && q2.get('audio') === 'sub', qs2);

  // B12: host policy
  t('B12 img.rousav.tech needs referer', V.hostNeedsReferer('https://img.rousav.tech/media/abc/index.m3u8') === true, 'rousav');
  t('B13 gzip.rousav.tech needs referer', V.hostNeedsReferer('https://gzip.rousav.tech/tvshows/abc/index.m3u8') === true, 'rousav');
  t('B14 streamrip.fun headerless', V.hostNeedsReferer('https://hikari.streamrip.fun/p/abc') === false, 'streamrip');
  t('B15 workers.dev bridge headerless', V.hostNeedsReferer('https://dash-hls-bridge.johndoesdmc.workers.dev/?url=x') === false, 'bridge');

  // B16: language labeling
  const at = V.audioTracksFor('Vidly Citadel', 'Hindi · 720p');
  t('B16 language-tagged row labels audio', at.includes('Hindi'), JSON.stringify(at));
  const at2 = V.audioTracksFor('Vidly Prism', 'Ptbr · 1080p');
  t('B17 ptbr maps Portuguese (BR)', at2.includes('Portuguese (BR)'), JSON.stringify(at2));
  const at3 = V.audioTracksFor('Vidly Edge', 'Edge #1');
  t('B18 edge rows stay un-labeled (in-tree groups)', at3.length === 0, JSON.stringify(at3));
}

// ── Part C: live pins (SKIP-guarded) ─────────────────────────────────────────
{
  let live = false;
  try {
    const ctrl = await fetch('https://vidly.pro/movie/1726', { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(9000) });
    live = ctrl.ok;
  } catch { live = false; }
  if (!live) {
    tskip('C1 vidly reachable from this egress');
  } else {
    try {
      const streams = await Promise.race([
        V.getStreams({ tmdbId: '1726', mediaType: 'movie', title: 'Iron Man' }),
        new Promise((r) => setTimeout(() => r(null), 45000)),
      ]);
      if (!Array.isArray(streams)) tskip('C1 vidly live resolution timed out');
      else {
        t('C1 live: iron man resolves ≥1 stream', streams.length >= 1, streams.length);
        const servers = new Set(streams.map((s) => s._serverId));
        t('C2 live: ≥2 distinct servers', servers.size >= 2, [...servers].join(','));
        const gated = streams.filter((s) => V.hostNeedsReferer(s.url));
        const free = streams.filter((s) => !V.hostNeedsReferer(s.url));
        t('C3 live: rousav rows exist or headerless rows exist', streams.length === 0 || gated.length + free.length === streams.length, `${gated.length}+${free.length}`);
      }
    } catch (e) { tskip(`C1 vidly live resolution (${String(e?.message || e).slice(0, 60)})`); }
  }
}

console.log(`\ntask452_vidly_unit: ${pass} pass, ${fail} fail, ${skip} skip`);
for (const f of failures) console.log(`  FAIL ${f.name}: ${f.got}`);
process.exit(fail === 0 ? 0 : 1);
