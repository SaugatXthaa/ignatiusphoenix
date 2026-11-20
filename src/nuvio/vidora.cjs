// src/nuvio/vidora.cjs — Vidora (vidora.ac) provider (Task 605)
//
// https://vidora.ac/ is a TMDB/MAL-driven embed API ("Biggest and Fastest
// Streaming API") whose React player is the SAME hls.lol backend family the
// Atlantic source already serves. The provider lanes below are the ones
// vidora.ac carries that Atlantic does NOT — everything else is documented
// as measured-overlap so no audit re-adds duplicates.
//
// FULL LANE VERDICT, measured 2026-11-21 from sandbox egress + the live site
// session (agent-browser network capture of /movie/786892, /tv/94605/2/1,
// /anime/5/1/sub):
//
//   SHIPPED (validated live, master+child+segment real bytes from our IP):
//   Dizipal    — GET pal.hls.lol/resolve?tmdbId&type&title&year
//                [&seasonId&episodeId] (the player's EXACT query build:
//                movie has no season params, tv uses seasonId/episodeId)
//                → {found, sources:{Dizipal:{url route.transcode.cfd/
//                m3u8-proxy master}}}. Furiosa measured: 720p+1080p variants,
//                audio0 group = English DEFAULT=YES + Türkçe DEFAULT=NO,
//                children media-ok, segments 1.9-2.4MB real TS. Bare-UA
//                master 403 → referer-gated → cards ride /proxy. 502 =
//                upstream weather / per-title miss (TV catalog answered 502
//                6/6 while movie answered 3/3 the same minute — honest drop;
//                the lane auto-activates if upstream fixes tv).
//   ZokoAnime  — GET anime.hls.lol/zokoanime?anilistId&episode&lang=sub|dub
//                [&malId&english&romaji&native&episodes&format]
//                → {found, kind:"hls", quality, audioLang ja|en, subtitles[
//                {url indiacdn.sbs/mp4-proxy vtt, lang, label}], url}.
//                Frieren E1 sub (audioLang ja, 1080) + dub (audioLang en,
//                1080) validated: masters parse, children media-ok, segments
//                0.8-2.1MB real TS. Embedded en vtt fetched 200 (18KB).
//   AnimeSalt  — GET anime.hls.lol/animesalt?<same params>
//                → kind:"hls", quality, audioTracks [jpn/eng/tel/tam/hin —
//                5-audio group], subtitles embedded. Frieren E1 sub+dub
//                validated real TS children+segments.
//   AnimeGG    — GET anime.hls.lol/animegg?<same params>
//                → kind:"mp4", qualities ladder, url indiacdn.sbs/mp4-proxy.
//                Payload ftypmp42 206-verified with a Range read. The SAME
//                endpoint atlantic's animegg lane rides — carried here so the
//                source mirrors the site's own provider order (animesalt →
//                zokoanime → animegg).
//
//   SKIPPED (measured, documented so no audit re-adds them):
//   Bandit     — GET pal.hls.lol/bandit/streams?type&tmdb[&season&episode]
//                → 200 {found, servers:[{name Bolo|bandit, streams:[
//                {quality, url api.obj2.top/hls/... , subtitles[]}]}]} BUT
//                the api.obj2.top masters answer CF "Website Access Blocked"
//                403 from datacenter egress with the FULL browser header set
//                (movie + tv, 2/2) → unvalidatable → per the only-add law
//                NOT added.
//   Vidbox/Play4u — schooling.cfd hm-decoy for datacenter (2/2) — the same
//                decoy law atlantic measured; the lane resolves through
//                atlantic's decoy-busting chain instead (below).
//   SHARED WITH ATLANTIC (surfaced under Vidora's name TOO — Task 606):
//   Shegu(Vespera)/Moscow/Silvia/Theia/Aphrodite(cdn.hls.lol/content)/Lyra
//   (mbox)/Chione/FileSuN(fs/embed)/Abigail(vidbox) — the IDENTICAL hls.lol
//   endpoints the Atlantic source already serves (measured same hosts, same
//   payload shapes, same CDNs). Task 605 left them out to avoid double
//   resolver load; the owner CONFIRMED they must surface under the Vidora
//   source too ("Yes want the 4K-tagged lanes surfaced under Vidora's name
//   too (they currently ship via Atlantic)") — the 4K class lives exactly
//   here (Theia measured 3840x2160 on the GoT master, Abigail 4K HDR10 PQ
//   @15.3Mbps on Iron Man, Aphrodite single-2160p masters). They are NOT
//   re-implemented here: the sharedChain below rides atlantic's OWN
//   getStreams through the getStreamsShared memo (in-flight join + 60s
//   non-empty TTL keyed by hostUrl — one upstream pass when both sources are
//   enabled) and ships relabeled COPIES of the validated cards, so Vidora
//   inherits the proven validation/wrap/decoy laws with zero diverged code.
//   The atlantic-only lanes (Helios·*, Amnesty) and AnimeGG (vidora's own
//   anime chain above) are filtered out — only the site's shared lane set
//   crosses the relabel (VOR_SHARED_LANES below, unit-pinned).
//
// Subtitles: cards carry NO subtitles field of their own — StreamResolver
//   merges the unified natsuki+granite set (the SAME providers the vidora
//   player itself uses: natsuki.hls.lol/subs + sub.vdrk.site/v1) into every
//   card. The anime lanes additionally attach their measured EMBEDDED subs
//   (indiacdn.sbs vtt rows from the provider payloads) to their cards.
//   anime.hls.lol/ids?anilistId → {tmdbId, imdbId, season, episodeOffset} is
//   the player's own mapping for subs; our universal engine matches by tmdb
//   ids already, no extra call needed.
//
// AniList dependency (fail-open): the anime lanes need graphql.anilist.co
//   (tmdb title → anilist media). REUSES atlantic's resolveAnilistForTmdb
//   (additive Task-605 export; guarded search, exact-match, process cache).
//   When the Render AniList gate is blocked (the Task-495 instrument: 400),
//   the anime lanes return 0 cards honestly and no-crash — they activate
//   automatically when the gate flips (the anilist-gate watcher tracks it).
//
// Deadline law: the SAME shared-deadline architecture as atlantic (10.5s
// default, every chain raced) — the function always RETURNS whatever
// validated in time instead of being truncated by the client budget.

'use strict';

const { boundedFetchText } = require('../utils/bounded-read.cjs');
const atl = require('./atlantic.cjs'); // additive shared faces (Task 605)
// Task 606: the no-fetcher fallback in vtext dials through the SAME egress
// entry policy the Fetcher path enforces (Fetcher.fetchWithTimeout asserts
// every entry host) — the census law (task394): a scraper-tier bare dial
// never bypasses the guard fleet (EGRESS_PRIVATE → caught → fail-closed).
const { assertPublicProbeEntry } = require('../utils/guardedProbe.cjs');

const VOR_ORIGIN = 'https://vidora.ac';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = {
  'User-Agent': UA,
  'Origin': VOR_ORIGIN,
  'Referer': `${VOR_ORIGIN}/`,
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'cross-site',
};

const PAL_BASE = 'https://pal.hls.lol';
const ANIME_BASE = 'https://anime.hls.lol';
const RESOLVE_TIMEOUT_MS = 8000;
const MASTER_TIMEOUT_MS = 8000;
const DEADLINE_DEFAULT_MS = 10500;

const AUDIO_LANG_LABEL = { ja: 'Japanese', en: 'English' };

// → { ok, status, data } — never throws. Same shape/law as atlantic's ftext
// (fetcher first — kills the Render bare-fetch DNS-stall class; bounded body
// reads; real HTTP answers are not retried).
async function vtext(url, { headers = {}, timeoutMs = MASTER_TIMEOUT_MS, fetcher, ctx, attempts = 2, tag = '', method, data } = {}) {
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 400));
    if (fetcher && ctx) {
      try {
        const r = await fetcher.fetchWithTimeout(ctx, new URL(url), { timeout: timeoutMs, headers, ...(method ? { method } : {}), ...(data ? { data } : {}) });
        return { ok: r.status >= 200 && r.status < 300, status: r.status, data: String(r.data || '') };
      } catch (e) {
        const status = e?.statusCode || 0;
        console.log(`[Vidora] fetcher fail${tag ? ` (${tag})` : ''} attempt ${i + 1}/${attempts}: ${e?.message || e} (${url.slice(0, 70)})`);
        if (status >= 400) return { ok: false, status, data: '' };
        continue;
      }
    }
    try {
      assertPublicProbeEntry(url); // Task 606: census law — fail-closed entry guard on the bare-fetch fallback
      const res = await fetch(url, { method, body: data, headers, signal: AbortSignal.timeout(timeoutMs) });
      const text = await boundedFetchText(res);
      return { ok: res.ok, status: res.status, data: text };
    } catch (e) {
      console.log(`[Vidora] fetch fail${tag ? ` (${tag})` : ''} attempt ${i + 1}/${attempts}: ${e?.message || e} (${url.slice(0, 70)})`);
    }
  }
  return { ok: false, status: 0, data: '' };
}

// ─── Dizipal (the NEW vidora movie/tv lane; measured live Task 605) ────────
// The player's EXACT query build (agent-browser capture):
//   movie: GET /resolve?tmdbId=<id>&type=movie&title=<t>&year=<y>
//   tv:    GET /resolve?tmdbId=<id>&type=tv&title=<t>&year=<y>&seasonId=<s>&episodeId=<e>
// 502 = upstream weather / per-title miss (honest drop, no retry storm —
// measured movie 3/3 ok vs tv 6/6 502 the same minute).
async function resolveDizipal(id, type, season, episode, title, year, fetcher, ctx) {
  const t = String(title || '').trim();
  const y = String(year || '').trim();
  if (!t) return null;
  const q = new URLSearchParams();
  q.set('tmdbId', String(id));
  q.set('type', type);
  q.set('title', t);
  if (y) q.set('year', y);
  if (type === 'tv') {
    q.set('seasonId', String(season || 1));
    q.set('episodeId', String(episode || 1));
  }
  const r = await vtext(`${PAL_BASE}/resolve?${q.toString()}`, { headers: HEADERS, fetcher, ctx, attempts: 1, timeoutMs: RESOLVE_TIMEOUT_MS, tag: 'dizipal' });
  if (!r.ok || !r.data || r.data[0] !== '{') return null;
  let j;
  try { j = JSON.parse(r.data); } catch { return null; }
  const u = j?.found === true ? j?.sources?.Dizipal?.url : null;
  if (typeof u !== 'string' || !/^https?:\/\//.test(u)) return null;
  return { url: u, server: 'Dizipal' };
}

// ─── Anime providers (animesalt → zokoanime → animegg, the site's own
// provider order measured in-page; lang sub|dub faces) ──────────────────────
// Response: {found, url, kind hls|mp4, quality, audioLang, subtitles[{url,
// lang, label}], audioTracks[{lang,label}], title}. 404 = not cataloged.
async function resolveAnimeProvider(provider, anilist, episode, lang, fetcher, ctx) {
  const q = new URLSearchParams();
  q.set('anilistId', String(anilist.id));
  q.set('episode', String(episode || 1));
  q.set('lang', lang);
  if (anilist.idMal) q.set('malId', String(anilist.idMal));
  if (anilist.english) q.set('english', String(anilist.english));
  if (anilist.romaji) q.set('romaji', String(anilist.romaji));
  if (anilist.native) q.set('native', String(anilist.native));
  if (anilist.episodes) q.set('episodes', String(anilist.episodes));
  if (anilist.format) q.set('format', String(anilist.format));
  const r = await vtext(`${ANIME_BASE}/${provider}?${q.toString()}`, { headers: HEADERS, fetcher, ctx, attempts: 1, timeoutMs: RESOLVE_TIMEOUT_MS, tag: provider });
  if (!r.ok || !r.data || r.data[0] !== '{') return null;
  let j;
  try { j = JSON.parse(r.data); } catch { return null; }
  if (j?.found !== true || typeof j.url !== 'string' || !/^https?:\/\//.test(j.url)) return null;
  return j;
}

// Embedded provider subs → the raw-stream subtitles shape nuvioHelpers
// enforces (public https only, capped). Measured: {url indiacdn.sbs/mp4-proxy,
// lang "en", label "English"}.
function providerSubs(j) {
  const rows = Array.isArray(j?.subtitles) ? j.subtitles : [];
  const out = [];
  for (const s of rows) {
    if (!s || typeof s.url !== 'string' || !/^https?:\/\//.test(s.url)) continue;
    try { if (new URL(s.url).protocol !== 'https:') continue; } catch { continue; }
    out.push({
      id: `vor:${providerSubsKey(s.url)}`,
      url: s.url,
      lang: String(s.lang || '').toLowerCase().slice(0, 24),
    });
    if (out.length >= 8) break;
  }
  return out;
}
function providerSubsKey(u) {
  try { const h = new URL(u).hostname; return `${h}-${u.length.toString(36)}`; } catch { return String(u.length); }
}

// ─── Task 606: the shared hls.lol lanes surfaced under Vidora's name ────────
// The lane allowlist = EXACTLY the Task-605 recon skip list (the lanes
// vidora.ac's player fires that Atlantic also serves) + Abigail/vidbox (the
// skip note "vidbox ships via atlantic" — the 4K HDR10/DV face). Excluded:
// Helios·*/Amnesty (atlantic-only lanes, never measured on vidora.ac) and
// AnimeGG (vidora's own anime chain above — a relabel would dupe it).
// Atlantic's card titles are built `${lane} — …` by every push site (master
// lanes, assemblePlainMasterCards, dashTrackTitle) — the prefix IS the lane
// identity (unit-pinned).
const VOR_SHARED_LANES = ['Abigail', 'Aphrodite', 'Moscow', 'Silvia', 'Theia', 'Vespera', 'Fs', 'Chione', 'Lyra'];
const VOR_SHARED_LANE_SET = new Set(VOR_SHARED_LANES);
// Pure face (unit-pinned): pick the shared-lane cards out of an atlantic
// result array. Never mutates the input — the memoized array is SHARED with
// the Atlantic source's own buildStreamResults pass; callers copy.
function filterSharedLaneCards(streams) {
  const out = [];
  for (const s of (Array.isArray(streams) ? streams : [])) {
    if (!s || typeof s.url !== 'string' || !/^https?:\/\//.test(s.url)) continue;
    const lane = String(s.title || '').split(' — ')[0].trim();
    if (!VOR_SHARED_LANE_SET.has(lane)) continue;
    out.push(s);
  }
  return out;
}

// ─── Main ───
// getStreams(tmdbId, mediaType, season, episode, preloaded)
// preloaded: { title, year, imdbId, hostUrl, fetcher, ctx } — same contract
// as atlantic. Returns nuvio stream objects for buildStreamResults.
async function getStreams(tmdbId, mediaType, season, episode, preloaded) {
  try {
    const type = mediaType === 'tv' ? 'tv' : 'movie';
    const id = parseInt(tmdbId, 10);
    if (!id) return [];

    const fetcher = preloaded?.fetcher || null;
    const ctx = preloaded?.ctx || null;

    const DEADLINE_MS = Math.max(4000, parseInt(process.env.VIDORA_DEADLINE_MS, 10) || DEADLINE_DEFAULT_MS);
    const t0 = Date.now();
    const remainingMs = () => DEADLINE_MS - (Date.now() - t0);
    const withDeadline = (p) => Promise.race([
      p.catch(() => null),
      new Promise((r) => setTimeout(() => r(null), Math.max(250, remainingMs()))),
    ]);
    const timed = (label, v) => {
      const desc = v === null || v === undefined ? 'null'
        : Array.isArray(v) ? `${v.length} items`
        : (v && v.parsed) ? 'master-ok' : 'ok';
      console.log(`[Vidora] ${label}: ${desc} +${Date.now() - t0}ms`);
      return v;
    };

    const SELF_ORIGIN = String(preloaded?.hostUrl || '').replace(/\/+$/, '');
    const streams = [];
    const seen = new Set();
    // All measured masters/payloads are referer-gated (bare-UA 403/429) —
    // every card rides /proxy with the vidora identity injected; the proxy
    // re-attaches it onto the whole rewritten tree (the atlantic Task-60 law,
    // proven on the same CDN families). `hls` appends hls=1 for the ANIME HLS
    // faces: their indiacdn.sbs URLs carry NO .m3u8 in the path, so without
    // the marker the proxy plain-pipes the master with RAW children that the
    // player then fetches headerless → 429 (measured). hls=1 switches the
    // master to the buffered-rewrite path — children get origin/referer/hls
    // stamped and the whole tree authenticates (the Animo law, Task 150).
    // Dizipal's route.transcode.cfd masters keep the plain wrap (m3u8 in path
    // → rewrite by URL pattern + the atlantic payload tier already covers
    // transcode.cfd), and the animegg mp4 relays keep the plain wrap too (the
    // Task-493 "no hls=1 on an mp4 byte relay" law).
    const wrapPlainProxy = (u, hls) => {
      if (!SELF_ORIGIN || !u) return u;
      return `${SELF_ORIGIN}/proxy?url=${encodeURIComponent(u)}` +
        `&origin=${encodeURIComponent(VOR_ORIGIN)}` +
        `&referer=${encodeURIComponent(`${VOR_ORIGIN}/`)}` +
        (hls ? '&hls=1' : '');
    };

    // push — the SAME card shape atlantic ships (headers carried for the
    // play-time proxy guard's documentation value; the URL is already
    // /proxy-wrapped so players never need them). `subs` attaches the anime
    // lanes' measured embedded rows (public-https enforced at the boundary
    // by nuvioHelpers). `audioTracks` passes the providers' REAL audio rows
    // (animesalt measured: jpn/eng/tel/tam/hin; zoko/animegg audioLang) —
    // buildStreamResults uses them as the authoritative audio face.
    const push = (url, quality, title, subs, audioTracks, hls) => {
      if (!url || !/^https?:\/\//.test(url)) return;
      const finalUrl = wrapPlainProxy(url, hls);
      if (seen.has(finalUrl)) return;
      seen.add(finalUrl);
      const card = { url: finalUrl, quality, title, name: 'Vidora', headers: HEADERS };
      if (Array.isArray(subs) && subs.length) card.subtitles = subs;
      if (Array.isArray(audioTracks) && audioTracks.length) card.audioTracks = audioTracks;
      streams.push(card);
      return card;
    };

    const assemble = (m, opts) => atl.assemblePlainMasterCards(m, { push: (u, q, t) => push(u, q, t, opts?.subs, opts?.audioTracks), withDeadline, fetcher, ctx, t0, label: opts?.label || 'vidora' });

    // — Dizipal (movie + tv; tv upstream 502s today → honest drop) —
    const dizipalChain = (async () => {
      const res = await resolveDizipal(id, type, season, episode, preloaded?.title || '', preloaded?.year || '', fetcher, ctx);
      if (!res) return null;
      const r = await vtext(res.url, { headers: HEADERS, fetcher, ctx, attempts: 1, tag: 'dizipal-master' });
      if (!r.ok || !r.data || !r.data.startsWith('#EXTM3U')) return null;
      return { ...res, parsed: atl.parseMaster(r.data), masterOk: true, flatBody: r.data };
    })();

    // — Anime (tv path only; fail-open on the AniList gate) —
    const animeChain = (async () => {
      if (type !== 'tv') return null;
      const anilist = await atl.resolveAnilistForTmdb(id, type, season, preloaded, fetcher, ctx);
      if (!anilist) return null;
      const ep = parseInt(episode, 10) || 1;
      // Drift guard (the atlantic law): a TMDB episode beyond the AniList run
      // length is exactly the sequel-mismatch class — skip, never guess.
      if (anilist.episodes && ep > anilist.episodes) {
        console.log(`[Vidora] anime: ep${ep} > anilist run ${anilist.episodes} — skipping (drift guard)`);
        return null;
      }
      const faces = [];
      // The site's own provider order: animesalt → zokoanime → animegg; both
      // audio faces per provider (sub = ja audio, dub = en audio).
      for (const provider of ['animesalt', 'zokoanime']) {
        for (const lang of ['sub', 'dub']) {
          faces.push({ provider, lang, kind: 'hls' });
        }
      }
      faces.push({ provider: 'animegg', lang: 'sub', kind: 'mp4' });
      faces.push({ provider: 'animegg', lang: 'dub', kind: 'mp4' });
      // Task 605 (production-measured): STREAMING face chains — resolve AND
      // validate inside each face's own promise, not resolve-all-then-
      // validate. The first prod run showed why: animesalt's Render-egress
      // resolve timed out at ~8s while zokoanime answered in ~2s, and the
      // old await-all ordering pushed zoko's child validations past the
      // 10.5s deadline (the dub face lost its window with a FAIL-by-deadline).
      // Each face now lands its cards the moment ITS chain validates; a slow
      // provider can only ever cost itself, never the others.
      const faceJobs = faces.map(async (f) => {
        try {
          const j = await resolveAnimeProvider(f.provider, anilist, ep, f.lang, fetcher, ctx);
          if (!j) return 0;
          const langName = AUDIO_LANG_LABEL[j.audioLang] || (f.lang === 'dub' ? 'English' : 'Japanese');
          const subs = providerSubs(j);
          // The providers' REAL audio rows when present (animesalt measured
          // 5-audio groups); a single honest row derived from audioLang
          // otherwise (zoko/animegg).
          const audioTracks = (Array.isArray(j.audioTracks) && j.audioTracks.length)
            ? j.audioTracks.map((a) => ({ lang: String(a?.lang || '').slice(0, 8), label: String(a?.label || '').slice(0, 24) }))
            : [{ lang: j.audioLang || (f.lang === 'dub' ? 'en' : 'ja'), label: langName }];
          const provLabel = f.provider === 'animesalt' ? 'AnimeSalt' : f.provider === 'zokoanime' ? 'ZokoAnime' : 'AnimeGG';
          const face = f.lang === 'dub' ? 'Dub' : 'Sub';
          if (f.kind === 'mp4') {
            // animegg: mp4 byte relay — magic probe is the gate (the atlantic
            // animegg law; probeSegmentInfo carries its own header set, and
            // the payload CDNs are referer-agnostic — measured both).
            const magicOk = (await withDeadline(atl.probeSegmentInfo(j.url)))?.magic || false;
            if (!magicOk) return 0;
            const qLabel = j.quality ? atl.qualityLabel(parseInt(String(j.quality), 10) || 0) : 'Auto';
            push(j.url, qLabel, `${provLabel} ${face} — ${qLabel} (${langName} audio)`, subs, audioTracks, false);
            return 1;
          }
          // hls providers: resolve → master parse → the shared ladder law.
          // The face's cards wrap with hls=1 (the indiacdn ambiguous-URL law
          // — see wrapPlainProxy above): the push closure binds the flag.
          const r = await vtext(j.url, { headers: HEADERS, fetcher, ctx, attempts: 1, tag: `${f.provider}-master` });
          if (!r.ok || !r.data || !r.data.startsWith('#EXTM3U')) return 0;
          const master = { url: j.url, server: `${provLabel} ${face}`, parsed: atl.parseMaster(r.data), flatBody: r.data };
          if (!master.parsed) return 0;
          // assemblePlainMasterCards builds "Auto (up to …)" titles from
          // master.server — the Sub/Dub face + the embedded rows travel with
          // the master card.
          await atl.assemblePlainMasterCards(master, {
            push: (u, q, t) => push(u, q, t, subs, audioTracks, true),
            withDeadline, fetcher, ctx, t0, label: `${f.provider}-${f.lang}`,
          });
          return 1;
        } catch { return 0; }
      });
      const shipped = await Promise.all(faceJobs);
      return shipped.reduce((a, b) => a + b, 0);
    })();

    // — Task 606: the shared hls.lol lanes (the 4K class) under Vidora's
    //   name — atlantic's OWN validated resolution through the memo, filtered
    //   to the site's shared lane set, shipped as relabeled copies. The race
    //   carries a +1.2s GRACE over vidora's own deadline: atlantic enforces
    //   its own 10.5s deadline internally, but its t0 starts a beat after
    //   ours (an empty imdbId costs one TMDB meta call BEFORE its deadline
    //   timer) — without the grace the outer race could null a run that is
    //   about to return and drop every shared card on a few-ms edge.
    const SHARED_LANE_GRACE_MS = 1200;
    const sharedChain = (async () => {
      if (typeof atl.getStreamsShared !== 'function') return 0;
      const atlStreams = await atl.getStreamsShared(id, type, season, episode, preloaded);
      const shared = filterSharedLaneCards(atlStreams);
      let n = 0;
      for (const s of shared) {
        if (!s.url || seen.has(s.url)) continue;
        seen.add(s.url);
        // COPY — never mutate the memoized cards (Atlantic may be reading
        // them concurrently); only the card's name flips to the source.
        streams.push({ ...s, name: 'Vidora' });
        n++;
      }
      console.log(`[Vidora] shared lanes: ${n}/${(Array.isArray(atlStreams) ? atlStreams.length : 0)} atlantic cards surfaced under the Vidora name`);
      return n;
    })();
    const sharedRace = Promise.race([
      sharedChain.catch(() => null),
      new Promise((r) => setTimeout(() => r(null), Math.max(250, remainingMs() + SHARED_LANE_GRACE_MS))),
    ]);

    const [dizipalMaster, animeCards, sharedCards] = await Promise.all([
      withDeadline(dizipalChain).then((v) => timed('dizipal', v)),
      withDeadline(animeChain).then((v) => timed('anime', v)),
      sharedRace.then((v) => timed('shared', v)),
    ]);

    // — Ship Dizipal (master card for separate-audio ladders, per-variant
    //   cards for muxed ones — the shared assemblePlainMasterCards law) —
    if (dizipalMaster && dizipalMaster.parsed) {
      await assemble(dizipalMaster, { label: 'dizipal' });
    } else if (dizipalMaster) {
      console.log('[Vidora] dizipal master unparsed — dropping');
    }
    // The anime faces ship inside their own streaming chains (animeCards is
    // the landed-card count, logged by timed() above).

    // — Ship anime faces — DONE inside the streaming face chains above.

    // Task 606: 4K first (the atlantic law — Stremio renders cards top-down).
    // Stable sort: equal ranks keep their chain order (Dizipal/anime faces
    // keep their relative order; the shared cards carry real heights).
    streams.sort((a, b) => {
      const rank = (q) => { const m = /(\d{3,4})/.exec(String(q)); return m ? parseInt(m[1], 10) : 0; };
      return rank(b.quality) - rank(a.quality);
    });

    console.log(`[Vidora] total ${streams.length} cards +${Date.now() - t0}ms`);
    return streams;
  } catch (e) {
    console.error(`[Vidora] getStreams error: ${e?.message || e}`);
    return [];
  }
}

module.exports = { getStreams, filterSharedLaneCards, VOR_SHARED_LANES };
