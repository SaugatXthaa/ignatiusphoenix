// src/nuvio/mkvdrama.cjs — Task 646
// mkvdrama.net — Asian drama/movie/anime DIRECT-FILE download site (MKV packs
// with embedded soft-sub tracks; 1080p HEVC x265 measured class per the
// community RE blueprint; quality labels parsed per-release so 2160p ships
// when the release carries it — ranked 4K-first).
//
// REFERENCE: the owner-pointed Dhairya3391/mkvdrama.git (python/curl_cffi v2.0.0)
// ported verbatim to this .cjs layer. The chain it RE'd (all measured shapes):
//
//   GET /search?q=<q> (XHR header)            → HTML article.bs rows
//   GET /titles?type=…&order=latest           → JSON browse (drama/mini_drama/
//                                               tv_show/anime/special/movie)
//   GET /<slug>                               → JSON series (title/type/status/
//                                               release_date/score/total_episodes/
//                                               synopsis/cover/countries/genres/cast)
//   POST /<slug>/_vb3k_mnxr_w                 → boot {dec_key, gate_path, pass_path}
//   cookie _akx (b64 JSON {s,d})              → AES-256-GCM(dec_key, s, d) → token {n,v}
//   POST gate_path  {n:v, r:null, i:true,w:false} → expect HTTP 204 (gate)
//   POST pass_path  {n:v, r:null, w:false}    → {d,s} → AES-GCM(sha256("access-payload:"+gate_path)) → HTML
//   HTML div.soraddlx                         → h3 = episode-range label,
//        div.soraurlx                         → strong = quality, a = links
//   link = mkvdrama.net/<slug>/_c/<tok>       → 302 → ouo.io/<code> (SESSION-BOUND:
//                                               resolve in the same session)
//   ouo.io: two no-captcha form POSTs         → container URL (mkvdrama.net/c/…)
//   container page: id="w" data-s/p + id="xd" data-n/k/v (XOR-json) →
//        GET mkvdrama.net/<p>/<s>/p/<n>       → JSON {d} → AES-GCM(k, v) → links[]
//        (host/episode/quality/size; pixeldrain ranked first)
//   pixeldrain.com/u/<id>                     → https://pixeldrain.com/api/file/<id>
//
// SUBTITLES: mkvdrama packs are MKV containers with embedded soft-sub tracks
// (the site's namesake); the reference exposes NO external subtitle-file lane —
// the addon's unified subtitle engine (tsdb/osv3/granite/subtitlecat, the
// Task-644 worker verify protocol) serves the title's external subs, and the
// embedded tracks ride inside the delivered MKV. No sub file lane is invented.
//
// EGRESS-CLASS MEASUREMENT (the registry law — measured BEFORE this code
// landed, Task 646): mkvdrama.net is Cloudflare "Just a moment" managed-
// challenge gated for flagged datacenter IPs — measured 403 on EVERY transport
// from the sandbox (plain undici fetch, got-scraping chrome headers, python
// curl_cffi chrome-131 full TLS impersonation, cycletls chrome-JA3) AND 403
// from PRODUCTION undici (/debug/rawfetch, 4.3s). The reference works from its
// operator's residential IP (TLS-only pass, no JS) — the challenge here is
// IP-score-driven, not fingerprint-driven. The ONE unmeasured rung is
// production got-scraping (the Task-209 "strongest Render bet"): this module
// detects the challenge class honestly (never ships dead cards) so the
// /debug/source/mkvdrama face measures that rung. A terminal verdict there
// follows the vidly/mapple/stellar precedent (remove, or park honest-empty
// behind a documented egress class — owner's call).

let _gotScraping = null; // Task 648 fix: require('got-scraping') throws in CJS (ESM-only
// exports) — the rung silently degraded to undici fetch since Task 646 (masked: both
// transports hit the same challenge honest-empty). Lazy dynamic import engages the
// Chrome-TLS rung for real, so MKVDRAMA_PROXY/ALL_PROXY now rides proxyUrl as designed.
async function loadGotScraping() {
  if (_gotScraping !== null) return _gotScraping;
  try { _gotScraping = (await import('got-scraping')).gotScraping || false; }
  catch { _gotScraping = false; }
  return _gotScraping;
}
const { createHash, createDecipheriv } = require('crypto');
const { assertPublicProbeEntry, assertPublicProbeHop } = require('../utils/guardedProbe.cjs');

const BASE_URL = 'https://mkvdrama.net';
const BOOTSTRAP_PATH = '_vb3k_mnxr_w';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_HEADERS = {
  'user-agent': UA,
  'accept-language': 'en-GB,en-US;q=0.9,en;q=0.8',
  'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"macOS"',
};
const NAV_HEADERS = {
  ...CHROME_HEADERS,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'same-origin',
  'sec-fetch-user': '?1',
  'upgrade-insecure-requests': '1',
};
const SWEEP_DEADLINE_MS = 28000; // the katdrama sweep self-deadline law

let _log = [];
function resetLog() { _log = []; }
function getLog() { return _log.slice(0, 12); }
function log(msg) { _log.push(String(msg).slice(0, 160)); if (_log.length > 40) _log.shift(); }

function isChallengeBody(body) {
  const s = String(body || '');
  return /Just a moment/i.test(s) || (s.length < 8000 && /challenge-platform|cf-chl/i.test(s));
}

// ── AES-GCM (the reference gcm_decrypt: ciphertext_b64 includes the 16B tag) ──
function b64decode(v) {
  return Buffer.from(v + '='.repeat((4 - (v.length % 4)) % 4), 'base64');
}
function gcmDecrypt(key, iv, ciphertextB64) {
  const blob = b64decode(ciphertextB64);
  if (blob.length <= 16) throw new Error('encrypted payload too short');
  const data = blob.subarray(0, blob.length - 16);
  const tag = blob.subarray(blob.length - 16);
  const d = createDecipheriv(key.length === 32 ? 'aes-256-gcm' : key.length === 16 ? 'aes-128-gcm' : 'aes-192-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}
function xorStr(value) { const parts = JSON.parse(value); return parts[0].map((v, i) => String.fromCharCode(v ^ parts[1][i])).join(''); }
function xorBytes(value) { const parts = JSON.parse(value); return Buffer.from(parts[0].map((v, i) => v ^ parts[1][i])); }

// ── transport: got-scraping (chrome header/TLS rung) with a per-session cookie
// jar + manual guarded redirect walk. A served managed challenge (403 "Just a
// moment") throws the EGRESS_CHALLENGE class — the caller records it and
// returns honest empties; no retry burns the budget on a JS wall. ──
class Session {
  constructor() { this.cookies = new Map(); }
  absorb(res) {
    const raw = (res.headers && (res.headers['set-cookie'] || res.headers['Set-Cookie'])) || [];
    for (const c of [].concat(raw)) {
      const pair = String(c).split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  header() { return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '); }
}

// Task 646 verify: the CF managed challenge is IP-score-driven — measured
// terminal from BOTH datacenter egresses (sandbox: undici/got-scraping/curl_cffi/
// cycletls all 403; Render: undici /debug/rawfetch 403 AND got-scraping
// EGRESS_CHALLENGE on the live /debug/source face). The unblock path is a
// clean-egress proxy: MKVDRAMA_PROXY (source-specific) or ALL_PROXY (shared)
// rides got-scraping's proxyUrl — set it to a residential/ISP egress and the
// handshake chain resolves through it (the reference works from clean IPs
// with TLS-only impersonation, no JS). Unset = direct egress, honest empties.

class ChallengeError extends Error {
  constructor(msg) { super(msg); this.code = 'EGRESS_CHALLENGE'; }
}

async function mkvRequest(session, url, { method = 'GET', headers = {}, body = null, timeoutMs = 12000, hops = 0 } = {}) {
  const entry = assertPublicProbeEntry(url);
  let current = entry.href;
  for (;;) {
    const parsed = await assertPublicProbeHop(current);
    current = parsed.href;
    const merged = { ...CHROME_HEADERS, ...headers };
    const ck = session.header();
    if (ck) merged.cookie = ck;
    let res;
    const gotScraping = await loadGotScraping();
    if (gotScraping) {
      const proxyUrl = String(process.env.MKVDRAMA_PROXY || process.env.ALL_PROXY || '').trim() || undefined;
      res = await gotScraping({
        url: current,
        method,
        headers: merged,
        json: body && typeof body === 'object' ? body : undefined,
        body: body && typeof body === 'string' ? body : undefined,
        timeout: { request: timeoutMs },
        retry: { limit: 0 },
        followRedirect: false,
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
        ...(proxyUrl ? { proxyUrl } : {}),
      });
    } else {
      const r = await fetch(current, {
        method, headers: merged, body: body ? JSON.stringify(body) : undefined,
        redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      });
      res = { statusCode: r.status, headers: Object.fromEntries(r.headers.entries()), body: await r.text(), url: r.url };
    }
    session.absorb(res);
    const status = res.statusCode;
    const loc = res.headers && (res.headers.location || res.headers.Location);
    const rawBody = res.body == null ? '' : (Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body));
    if (status >= 300 && status < 400 && loc) {
      if (hops >= 8) throw new ChallengeError('redirect budget exhausted');
      current = new URL(String(loc), current).href;
      hops++;
      continue;
    }
    if (status === 403 && isChallengeBody(rawBody)) {
      throw new ChallengeError(`Cloudflare managed challenge served for ${current.slice(0, 60)}`);
    }
    return { status, body: rawBody, url: current, headers: res.headers };
  }
}

// ── site faces (the reference client verbatim) ──
async function searchSite(session, query) {
  const res = await mkvRequest(session, `${BASE_URL}/search?q=${encodeURIComponent(query)}`, {
    headers: { ...NAV_HEADERS, 'x-requested-with': 'XMLHttpRequest' },
  });
  if (res.status !== 200) { log(`search http ${res.status}`); return []; }
  const html = res.body;
  const results = [];
  const artRe = /<article class="bs"[^>]*>([\s\S]*?)<\/article>/g;
  for (const m of html.matchAll(artRe)) {
    const seg = m[1];
    const href = seg.match(/<a[^>]+href="([^"]+)"/)?.[1] || '';
    let slug = '';
    try { slug = new URL(href, BASE_URL).pathname.replace(/^\/+|\/+$/g, '').split('/')[0]; } catch { slug = href.replace(/^\/+/, ''); }
    if (!slug) continue;
    const anchorText = (seg.match(/<a[^>]*>([\s\S]*?)<\/a>/)?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const title = (seg.match(/<a[^>]+title="([^"]*)"/)?.[1] || anchorText).trim();
    const type = seg.match(/<div class="typez[^"]*">([^<]*)</)?.[1]?.trim() || null;
    const country = seg.match(/<div class="country[^"]*">([^<]*)</)?.[1]?.trim() || null;
    const status = seg.match(/<span class="epx[^"]*">([^<]*)</)?.[1]?.trim() || null;
    const cover = seg.match(/<img[^>]+src="([^"]+)"/)?.[1] || null;
    results.push({ slug, title, type, country, status, cover });
  }
  return results;
}

async function getTitleJson(session, slug) {
  const res = await mkvRequest(session, `${BASE_URL}/${encodeURIComponent(slug)}`, {
    headers: { ...CHROME_HEADERS, accept: 'application/json' },
  });
  if (res.status !== 200) return null;
  try {
    const data = JSON.parse(res.body);
    const raw = (data && data.series) || data || {};
    return {
      slug: raw.slug || slug,
      title: raw.title || slug,
      type: raw.type || 'unknown',
      status: raw.status || 'unknown',
      releaseDate: raw.release_date || null,
      score: raw.score ?? null,
      totalEpisodes: raw.total_episodes ?? null,
      synopsis: raw.synopsis || null,
      coverUrl: raw.cover_url ? (String(raw.cover_url).startsWith('http') ? raw.cover_url : BASE_URL + raw.cover_url) : null,
      countries: raw.countries || [],
      genres: Array.isArray(raw.genres) ? raw.genres.map((g) => (typeof g === 'string' ? g : g && g.name) || '').filter(Boolean) : [],
      cast: Array.isArray(raw.cast) ? raw.cast.map((c) => (typeof c === 'string' ? c : c && c.name) || '').filter(Boolean) : [],
    };
  } catch { return null; }
}

// ── handshake (the reference _get_streams_once verbatim) → blocks ──
function parseBlocks(html) {
  const blocks = [];
  const blockRe = /<div class="soraddlx[^"]*">([\s\S]*?)(?=<div class="soraddlx|$)/g;
  for (const bm of html.matchAll(blockRe)) {
    const seg = bm[1];
    const label = (seg.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1] || 'Downloads').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const qualities = [];
    const qRe = /<div class="soraurlx[^"]*">([\s\S]*?)(?=<div class="soraurlx|$)/g;
    for (const qm of seg.matchAll(qRe)) {
      const qseg = qm[1];
      const quality = (qseg.match(/<strong[^>]*>([\s\S]*?)<\/strong>/)?.[1] || 'unknown').replace(/<[^>]+>/g, '').trim();
      const links = [...qseg.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({
        label: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
        url: m[1],
      }));
      if (links.length) qualities.push({ quality, links });
    }
    if (qualities.length) blocks.push({ label, qualities });
  }
  return blocks;
}

async function handshake(session, slug) {
  const page = await mkvRequest(session, `${BASE_URL}/${encodeURIComponent(slug)}`, { headers: NAV_HEADERS });
  if (page.status !== 200) throw new Error(`title page http ${page.status}`);
  const realSlug = (new URL(page.url).pathname.split('/').filter(Boolean)[0]) || slug;

  const boot = await mkvRequest(session, `${BASE_URL}/${encodeURIComponent(realSlug)}/${BOOTSTRAP_PATH}`, {
    method: 'POST',
    headers: { ...CHROME_HEADERS, accept: 'application/json', origin: BASE_URL, referer: `${BASE_URL}/${realSlug}`, 'content-type': 'application/json' },
  });
  if (boot.status !== 200) throw new Error(`bootstrap http ${boot.status}`);
  const bootBody = JSON.parse(boot.body);
  if (!bootBody.dec_key || !bootBody.gate_path || !bootBody.pass_path) throw new Error('bootstrap payload incomplete');

  const akx = session.cookies.get('_akx');
  if (!akx) throw new Error('handshake cookie _akx missing');
  const cookieData = JSON.parse(b64decode(akx).toString('utf8'));
  const token = JSON.parse(gcmDecrypt(Buffer.from(bootBody.dec_key, 'hex'), Buffer.from(cookieData.s, 'hex'), cookieData.d));
  if (!token.n || token.v === undefined) throw new Error('handshake token invalid');

  const postHeaders = { ...CHROME_HEADERS, 'content-type': 'application/json', accept: '*/*', origin: BASE_URL, referer: `${BASE_URL}/${realSlug}` };
  const payload = (extra) => ({ ...extra, [token.n]: token.v });

  const gate = await mkvRequest(session, BASE_URL + bootBody.gate_path, { method: 'POST', headers: postHeaders, body: payload({ r: null, i: true, w: false }) });
  if (gate.status !== 204) {
    const detail = gate.body.slice(0, 120) || `http ${gate.status}`;
    throw new Error(`download links gated: ${detail}`);
  }
  const passed = await mkvRequest(session, BASE_URL + bootBody.pass_path, { method: 'POST', headers: postHeaders, body: payload({ r: null, w: false }) });
  if (passed.status !== 200) throw new Error(`pass http ${passed.status}`);
  const passBody = JSON.parse(passed.body);
  if (!passBody.d || !passBody.s) throw new Error('download payload missing');
  const payloadKey = createHash('sha256').update('access-payload:' + bootBody.gate_path).digest();
  const html = gcmDecrypt(payloadKey, Buffer.from(passBody.s, 'hex'), passBody.d);
  return { blocks: parseBlocks(html), realSlug };
}

// ── container resolution (the reference containers.py verbatim) ──
function isContainerUrl(u) {
  try { const p = new URL(u); return (p.hostname === 'viewcrate.cc' || p.hostname === 'mkvdrama.net') && p.pathname.startsWith('/c/'); } catch { return false; }
}

async function fetchContainer(session, url) {
  const res = await mkvRequest(session, url, { headers: { ...CHROME_HEADERS, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
  if (res.status !== 200) throw new Error(`container http ${res.status}`);
  const html = res.body;
  const wrapper = html.match(/id="w"[^>]*data-s="([^"]+)"[^>]*data-p="([^"]+)"/);
  const hidden = html.match(/id="xd"([^>]*)>/);
  if (!wrapper || !hidden) throw new Error('container layout changed');
  const attr = (name) => {
    const m = hidden[1].match(new RegExp(`data-${name}="([^"]+)"`));
    if (!m) throw new Error(`container attr ${name} missing`);
    return m[1];
  };
  const xn = xorStr(attr('n'));
  const key = xorBytes(attr('k'));
  const iv = xorBytes(attr('v'));
  const endpoint = `${BASE_URL}/${wrapper[2]}/${wrapper[1]}/p/${xn}`;
  const dataRes = await mkvRequest(session, endpoint, { headers: { ...CHROME_HEADERS, accept: 'application/json', 'x-requested-with': 'XMLHttpRequest', referer: url } });
  if (dataRes.status !== 200) throw new Error(`container data http ${dataRes.status}`);
  const dataJson = JSON.parse(dataRes.body);
  const payload = JSON.parse(gcmDecrypt(key, iv, dataJson.d));
  const links = (payload.links || []).map((item) => ({
    label: String(item.label || ''),
    host: String(item.host || ''),
    url: String(item.url || ''),
    episode: item.episode ?? null,
    quality: item.quality || (String(item.label || '').match(/(\d{3,4}p)/i)?.[1]?.toLowerCase() || null),
    size: item.size ?? null,
  }));
  return { title: String(payload.title || ''), links };
}

// ouo.io two no-captcha form POSTs → container URL (the reference resolve_ouo)
async function resolveOuo(session, url, deadline) {
  let current = url;
  for (let step = 0; step < 5; step++) {
    if (Date.now() > deadline) throw new Error('ouo resolve budget exhausted');
    const res = await mkvRequest(session, current, { headers: { ...CHROME_HEADERS, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
    if (isContainerUrl(res.url)) return res.url;
    if (res.status !== 200) throw new Error(`ouo http ${res.status}`);
    const html = res.body;
    let next = null;
    const formRe = /<form[^>]+action="([^"]*(?:xreallcygo|\/go\/)[^"]*)"[^>]*>([\s\S]*?)<\/form>/gi;
    for (const fm of html.matchAll(formRe)) {
      const action = new URL(fm[1], res.url).href;
      const inputs = [...fm[2].matchAll(/<input[^>]+name="([^"]+)"[^>]*(?:value="([^"]*)")?[^>]*>/g)]
        .filter((m) => m[1] !== 'x-token')
        .map((m) => `${encodeURIComponent(m[1])}=${encodeURIComponent(m[2] || '')}`)
        .join('&');
      const submitted = await mkvRequest(session, action, {
        method: 'POST',
        headers: { ...CHROME_HEADERS, 'content-type': 'application/x-www-form-urlencoded', origin: new URL(res.url).origin, referer: res.url },
        body: inputs,
      });
      const loc = submitted.headers && (submitted.headers.location || submitted.headers.Location);
      if (loc && submitted.status >= 300 && submitted.status < 400) {
        next = new URL(String(loc), action).href;
        break;
      }
      // step-2 page rendered inline: parse its final form
      const stepForms = [...String(submitted.body).matchAll(/<form[^>]+action="([^"]*xreallcygo[^"]*)"[^>]*>([\s\S]*?)<\/form>/gi)];
      for (const f2 of stepForms) {
        const action2 = new URL(f2[1], submitted.url || action).href;
        const inputs2 = [...f2[2].matchAll(/<input[^>]+name="([^"]+)"[^>]*(?:value="([^"]*)")?[^>]*>/g)]
          .filter((m) => m[1] !== 'x-token')
          .map((m) => `${encodeURIComponent(m[1])}=${encodeURIComponent(m[2] || '')}`)
          .join('&');
        const finalRes = await mkvRequest(session, action2, {
          method: 'POST',
          headers: { ...CHROME_HEADERS, 'content-type': 'application/x-www-form-urlencoded', origin: new URL(submitted.url || action).origin, referer: submitted.url || action },
          body: inputs2,
        });
        const loc2 = finalRes.headers && (finalRes.headers.location || finalRes.headers.Location);
        if (loc2 && finalRes.status >= 300 && finalRes.status < 400) {
          return new URL(String(loc2), action2).href;
        }
      }
      return submitted.url || current;
    }
    if (!next) return res.url;
    if (isContainerUrl(next)) return next;
    current = next;
  }
  throw new Error('ouo redirect loop');
}

const HOST_RANK = { pixeldrain: 0, 'pixeldrain.com': 0, 'send.cm': 1, send: 1, 'gofile.io': 3, gofile: 3, 'send.now': 4 };

function episodeNumber(text) {
  if (!text) return null;
  const m1 = String(text).match(/(?:S\d+E|EP?\s*|Episode\s*)(\d+)/i);
  if (m1) return parseInt(m1[1], 10);
  const m2 = String(text).match(/(\d+)/);
  return m2 ? parseInt(m2[1], 10) : null;
}

function qualityRank(q) {
  const s = String(q || '').toLowerCase();
  if (s.includes('2160') || s.includes('4k')) return 2160;
  if (s.includes('1440')) return 1440;
  if (s.includes('1080')) return 1080;
  if (s.includes('720')) return 720;
  if (s.includes('480')) return 480;
  const m = s.match(/(\d{3,4})/);
  return m ? parseInt(m[1], 10) : 0;
}

// pick the container link for an episode+quality (the reference select_container_link)
function selectContainerLink(payload, { episode, quality }) {
  let candidates = (payload.links || []).filter((l) => l.url);
  if (!candidates.length) return null;
  const wantEp = episodeNumber(episode);
  if (wantEp != null) {
    const matching = candidates.filter((l) => episodeNumber(l.episode || l.label) === wantEp);
    if (matching.length) candidates = matching;
  }
  if (quality) {
    const wq = String(quality).toLowerCase();
    const matching = candidates.filter((l) => `${l.quality || ''} ${l.label}`.toLowerCase().includes(wq));
    if (matching.length) candidates = matching;
  }
  candidates = candidates.slice().sort((a, b) => (HOST_RANK[String(a.host || '').toLowerCase()] ?? 5) - (HOST_RANK[String(b.host || '').toLowerCase()] ?? 5));
  return candidates[0] || null;
}

function directMediaUrl(value) {
  try {
    const u = new URL(value);
    if (u.hostname === 'pixeldrain.com' || u.hostname === 'www.pixeldrain.com') {
      const m = u.pathname.match(/^\/u\/([^/]+)/);
      if (m) return `https://pixeldrain.com/api/file/${m[1]}`;
      if (/^\/api\/file\/[^/]+/.test(u.pathname)) return value;
    }
  } catch { }
  return null;
}

// one _c → shortener → container → selected host link → direct final
async function resolveLink(session, linkUrl, { episode, quality }, deadline) {
  if (Date.now() > deadline) return { ok: false, why: 'budget' };
  const cRes = await mkvRequest(session, linkUrl, { headers: { ...NAV_HEADERS, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', referer: BASE_URL + '/' } });
  const loc = cRes.headers && (cRes.headers.location || cRes.headers.Location);
  if (!(cRes.status >= 300 && cRes.status < 400 && loc)) return { ok: false, why: `_c no redirect (${cRes.status})` };
  const shortUrl = new URL(String(loc), linkUrl).href;
  const host = new URL(shortUrl).hostname.toLowerCase();
  if (/^ouo\.(io|press)$/.test(host)) {
    const containerUrl = await resolveOuo(session, shortUrl, deadline);
    if (!isContainerUrl(containerUrl)) return { ok: false, why: 'ouo → non-container page' };
    const payload = await fetchContainer(session, containerUrl);
    const link = selectContainerLink(payload, { episode, quality });
    if (!link) return { ok: false, why: 'container has no matching link' };
    const direct = directMediaUrl(link.url) || link.url;
    return { ok: true, final: direct, host: link.host, containerTitle: payload.title, quality: link.quality, size: link.size };
  }
  return { ok: false, why: `shortener ${host} gated (exe.io/gated host class — reference documented)` };
}

// ── TMDB matching (the reference tmdb.py similarity law, verbatim scores) ──
function normalizeTitle(value) {
  return String(value).toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(the|a|an|of|and|in|to|for|season|series)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function similarity(a, b) {
  const left = normalizeTitle(a);
  const right = normalizeTitle(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.includes(right) || right.includes(left)) return 0.85;
  const aTokens = new Set(left.split(' '));
  const bTokens = new Set(right.split(' '));
  let shared = 0;
  for (const t of aTokens) if (bTokens.has(t)) shared++;
  const union = new Set([...aTokens, ...bTokens]).size;
  return union ? shared / union : 0;
}

function pickSlugByTitleYear(results, title, year) {
  let best = null;
  let bestScore = -1;
  for (const r of results) {
    let score = similarity(title, r.title || '');
    if (year && r.releaseDate) {
      const ry = parseInt(String(r.releaseDate).slice(0, 4), 10);
      if (Number.isFinite(ry)) {
        const delta = Math.abs(year - ry);
        score += delta === 0 ? 0.4 : delta <= 1 ? 0.25 : delta <= 2 ? 0.1 : -0.15;
      }
    }
    if (score > bestScore) { bestScore = score; best = r; }
  }
  // the reference "rejects low-confidence matches" — 0.45 floor (title sim 0.85-1.0
  // + year bonus, or an exact-normalized title match) keeps wrong-title matches out.
  if (!best || bestScore < 0.45) return null;
  return { slug: best.slug, title: best.title, score: bestScore };
}

// ── the entry the adapter calls ──
async function getStreams(tmdbId, mediaType, season, episode, preloaded) {
  const t0 = Date.now();
  resetLog();
  const deadline = t0 + SWEEP_DEADLINE_MS;
  try {
    if (mediaType === 'tv' && (season == null || episode == null)) return [];

    // TMDB name/year (the Task-309 getTmdbNameAndYear law lives in the wrapper —
    // the .cjs reads the same site-secrets key the katdrama layer uses).
    const { TMDB_PRIMARY } = require('../utils/site-secrets.cjs');
    const tmdbApi = 'https://api.themoviedb.org/3';
    const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
    let tmdbTitle = '';
    let tmdbYear = null;
    try {
      const r = await fetch(`${tmdbApi}/${endpoint}/${tmdbId}?api_key=${TMDB_PRIMARY}`, { signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      tmdbTitle = mediaType === 'tv' ? (j.name || j.original_name || '') : (j.title || j.original_title || '');
      const date = mediaType === 'tv' ? j.first_air_date : j.release_date;
      tmdbYear = date ? parseInt(String(date).slice(0, 4), 10) : null;
    } catch { return []; }
    if (!tmdbTitle) return [];

    const session = new Session();
    // search + year-verified pick (the reference search → verify-year law)
    const wantSeason = mediaType === 'tv' && season != null ? season : null;
    const searchQuery = wantSeason != null ? `${tmdbTitle} Season ${wantSeason}` : `${tmdbTitle}${tmdbYear ? ' ' + tmdbYear : ''}`;
    let results = await searchSite(session, searchQuery);
    if (!results.length) results = await searchSite(session, tmdbTitle);
    if (!results.length) { log('search empty'); return []; }
    const picked = pickSlugByTitleYear(results, tmdbTitle, tmdbYear);
    if (!picked) { log(`slug reject (best sim under floor) for "${tmdbTitle}" (${tmdbYear || '-'})`); return []; }

    const meta = await getTitleJson(session, picked.slug);

    // handshake → blocks
    const { blocks } = await handshake(session, picked.slug);
    if (!blocks.length) { log('no download blocks'); return []; }

    // episode block selection: for TV prefer the single-episode block over packs;
    // movies use every block.
    const wantEp = mediaType === 'tv' ? Number(episode) : null;
    const candidateBlocks = [];
    for (const b of blocks) {
      const label = String(b.label || '');
      let eps = null;
      if (wantEp != null) {
        const range = label.match(/(?:EP?\s*|Episode\s*)(\d+)\s*(?:[-–]\s*(?:EP?\s*|Episode\s*)?(\d+))?/i);
        if (range) {
          const lo = parseInt(range[1], 10);
          const hi = range[2] ? parseInt(range[2], 10) : lo;
          if (wantEp >= lo && wantEp <= hi) eps = { lo, hi };
        }
      } else {
        eps = { lo: null, hi: null }; // movie: every block qualifies
      }
      if (eps) candidateBlocks.push({ block: b, label, isPack: eps.hi != null && eps.hi > eps.lo });
    }
    // prefer exact single-episode blocks; packs only when no single block matches
    const singles = candidateBlocks.filter((c) => !c.isPack);
    const chosen = singles.length ? singles : candidateBlocks;
    if (!chosen.length) { log(`no block for episode ${wantEp}`); return []; }

    // gather (quality, link) candidates from the chosen blocks — every quality tier,
    // best link per tier (the reference Link 1/2 duplicates collapse by tier rank)
    const wanted = new Map(); // qualityRank → { quality, url, label }
    for (const c of chosen) {
      for (const q of c.block.qualities) {
        const rank = qualityRank(q.quality);
        const existing = wanted.get(rank);
        if (!existing || q.links.length > existing.links) {
          const best = q.links[0];
          wanted.set(rank, { quality: q.quality, url: best.url, links: q.links.length, blockLabel: c.label });
        }
      }
    }
    if (!wanted.size) { log('no links'); return []; }
    // 4K-first, resolve the top tiers in parallel within the deadline
    const tiers = [...wanted.entries()].sort((a, b) => b[0] - a[0]).slice(0, 4);
    const resolutions = await Promise.allSettled(tiers.map(async ([rank, w]) => {
      const r = await resolveLink(session, w.url, { episode: wantEp != null ? String(wantEp) : null, quality: w.quality }, deadline);
      return { rank, w, r };
    }));

    const out = [];
    for (const settled of resolutions) {
      if (settled.status !== 'fulfilled') continue;
      const { rank, w, r } = settled.value;
      if (!r.ok) { log(`tier ${rank}: ${r.why}`); continue; }
      const isPixel = /pixeldrain\.com\/api\/file\//.test(r.final);
      if (!isPixel && !/\/api\/file\//.test(r.final)) {
        // send.cm/gofile page-class finals: not direct-play, not RE'd here — honest skip
        log(`tier ${rank}: non-direct host final skipped (${r.host || '?'})`);
        continue;
      }
      out.push({
        url: r.final,
        quality: rank >= 2160 ? '2160p' : `${rank}p`,
        size: r.size || undefined,
        _label: `${r.containerTitle || picked.title} — ${w.blockLabel} — ${w.quality}${r.size ? ' — ' + r.size : ''}`,
        _tier: rank,
      });
    }
    log(`delivered ${out.length}/${tiers.length} tiers (${mediaType}${wantEp != null ? ` E${wantEp}` : ''})`);
    return out;
  } catch (e) {
    if (e && e.code === 'EGRESS_CHALLENGE') {
      log(`EGRESS_CHALLENGE: ${String(e.message || e).slice(0, 90)}`);
    } else {
      log(`error: ${String(e?.message || e).slice(0, 120)}`);
    }
    return [];
  }
}

module.exports = {
  getStreams,
  searchSite,
  getTitleJson,
  handshake,
  parseBlocks,
  fetchContainer,
  resolveOuo,
  resolveLink,
  selectContainerLink,
  directMediaUrl,
  normalizeTitle,
  similarity,
  pickSlugByTitleYear,
  qualityRank,
  episodeNumber,
  gcmDecrypt,
  isChallengeBody,
  getLog,
  resetLog,
  BASE_URL,
};
