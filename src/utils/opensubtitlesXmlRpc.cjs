// src/utils/opensubtitlesXmlRpc.cjs — Task 285 r18: KEYLESS anonymous
// OpenSubtitles layer, revived from the retired src/utils/SubtitleFetcher.js
// (deleted in Task 266, commit 376970c) and re-shaped for the Task 266
// candidate engine (subtitleProviders.js KEYLESS_SEARCHERS).
//
// User order (2026-10-17): "Also include this the keyless layers (granite/
// natsuki/subtitlecat scrapers + anonymous OpenSubtitles" — the four keyless
// sources ride EVERY install with ZERO API keys. granite was revived in r17;
// this file is the "anonymous OpenSubtitles" quarter.
//
// LIVE-VERIFIED 2026-10-17 (sandbox): the XML-RPC endpoint
// https://api.opensubtitles.org/xml-rpc still accepts ANONYMOUS LogIn
// ('', '', 'en', 'PhoeniXStremio v1.0') → token → SearchSubtitles 200 OK.
// The UA string is the retired layer's own (a bare UA gets "415 Disabled
// user agent" — measured).
//
// Transport: the addon's battle-tested Fetcher (https.request family:4,
// node-level timeout, got-scraping CF fallback) — the retired layer's own
// hardening note (bare undici fetch hangs on Render during resolve storms)
// applies verbatim. DownloadSubtitles (NOT the session-signed
// dl.opensubtitles.org URLs) is the materialization path: those URLs 403
// CF-challenge direct player fetches AND ship gzipped (both measured in
// Task 201) — the XML-RPC download returns base64+gzip bytes that decode
// server-side with zero player involvement.

'use strict';

const OPENSUBS_XMLRPC_URL = 'https://api.opensubtitles.org/xml-rpc';
const USER_AGENT = 'PhoeniXStremio v1.0';

const FETCH_TIMEOUT_MS = 9000;
const TOKEN_TTL = 12 * 60 * 1000; // server-side tokens last 15 min — renew early
const SEARCH_TTL = 6 * 60 * 60 * 1000;        // 6h — subtitle sets are stable
const SEARCH_TTL_EMPTY = 5 * 60 * 1000;       // 5min — don't hammer a flaky upstream
const SEARCH_CACHE_MAX = 240;

// OpenSubtitles anonymous rate limit: 5 req/s → cap 4 concurrent calls
// (the retired layer's exact guard; SearchSubtitles is ONE call per search
// and DownloadSubtitles is per-track materialization, both under this cap).
const MAX_CONCURRENT_API_CALLS = 4;
let _activeApiCalls = 0;
const _apiCallQueue = [];
async function withRateLimit(fn) {
  if (_activeApiCalls >= MAX_CONCURRENT_API_CALLS) {
    await new Promise((resolve) => _apiCallQueue.push(resolve));
  }
  _activeApiCalls++;
  try {
    return await fn();
  } finally {
    _activeApiCalls--;
    const next = _apiCallQueue.shift();
    if (next) next();
  }
}

let _sessionToken = null;
let _sessionTokenTs = 0;

// ─── XML-RPC codec (the retired layer's parser, battle-tested) ───────────

function buildXmlRpcCall(methodName, params) {
  let xml = '<?xml version="1.0"?><methodCall><methodName>' + methodName + '</methodName><params>';
  for (const p of params) {
    xml += '<param><value>' + xmlRpcValue(p) + '</value></param>';
  }
  xml += '</params></methodCall>';
  return xml;
}

function xmlRpcValue(v) {
  if (v === null || v === undefined) return '<string></string>';
  if (typeof v === 'string') {
    return '<string>' + v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') + '</string>';
  }
  if (typeof v === 'number') return '<int>' + v + '</int>';
  if (typeof v === 'boolean') return '<boolean>' + (v ? 1 : 0) + '</boolean>';
  if (Array.isArray(v)) {
    let s = '<array><data>';
    for (const item of v) s += '<value>' + xmlRpcValue(item) + '</value>';
    return s + '</data></array>';
  }
  if (typeof v === 'object') {
    let s = '<struct>';
    for (const [k, val] of Object.entries(v)) {
      s += '<member><name>' + k + '</name><value>' + xmlRpcValue(val) + '</value></member>';
    }
    return s + '</struct>';
  }
  return '<string>' + String(v) + '</string>';
}

function xmlDecode(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// Recursive descent parser (nested structs inside arrays of structs break
// regex parsing — the retired layer's comment, kept verbatim).
// Task 621 audit (run-16, F10): hostile nesting recursed per <array>/<struct>
// with NO depth cap — stack exhaustion on a crafted OpenSubs response. Depth
// counter added; callers pass the default, recursion threads depth+1.
const XMLRPC_PARSE_MAX_DEPTH = 64;
function parseValueAt(xml, startPos, depth = 0) {
  if (depth > XMLRPC_PARSE_MAX_DEPTH) throw new Error('XML-RPC nesting too deep');
  let i = startPos;
  while (i < xml.length && /\s/.test(xml[i])) i++;

  if (xml.slice(i, i + 8) === '<string>') {
    const end = xml.indexOf('</string>', i + 8);
    if (end === -1) throw new Error('Unterminated <string>');
    const valueClose = xml.indexOf('</value>', end + 9);
    if (valueClose === -1) throw new Error('Unterminated <value> (string)');
    return { result: xmlDecode(xml.slice(i + 8, end)), nextPos: valueClose + 8 };
  }
  const intMatch = xml.slice(i).match(/^<(int|i4)>(-?\d+)<\/\1>/);
  if (intMatch) {
    const after = i + intMatch[0].length;
    const valueClose = xml.indexOf('</value>', after);
    return { result: parseInt(intMatch[2], 10), nextPos: valueClose + 8 };
  }
  const dblMatch = xml.slice(i).match(/^<double>(-?[\d.]+)<\/double>/);
  if (dblMatch) {
    const after = i + dblMatch[0].length;
    const valueClose = xml.indexOf('</value>', after);
    return { result: parseFloat(dblMatch[1]), nextPos: valueClose + 8 };
  }
  const boolMatch = xml.slice(i).match(/^<boolean>(0|1)<\/boolean>/);
  if (boolMatch) {
    const after = i + boolMatch[0].length;
    const valueClose = xml.indexOf('</value>', after);
    return { result: boolMatch[1] === '1', nextPos: valueClose + 8 };
  }
  if (xml.slice(i, i + 13) === '<array><data>') {
    let pos = i + 13;
    const items = [];
    while (pos < xml.length && /\s/.test(xml[pos])) pos++;
    while (xml.slice(pos, pos + 7) === '<value>') {
      const inner = parseValueAt(xml, pos + 7, depth + 1);
      items.push(inner.result);
      pos = inner.nextPos;
      while (pos < xml.length && /\s/.test(xml[pos])) pos++;
    }
    const dataClose = xml.indexOf('</data></array>', pos);
    if (dataClose === -1) throw new Error('Unterminated <array>');
    const afterArray = dataClose + 14;
    const valueClose = xml.indexOf('</value>', afterArray);
    if (valueClose === -1) throw new Error('Unterminated <value> (array)');
    return { result: items, nextPos: valueClose + 8 };
  }
  if (xml.slice(i, i + 8) === '<struct>') {
    let pos = i + 8;
    const obj = {};
    while (pos < xml.length && /\s/.test(xml[pos])) pos++;
    while (xml.slice(pos, pos + 8) === '<member>') {
      pos += 8;
      while (pos < xml.length && /\s/.test(xml[pos])) pos++;
      if (xml.slice(pos, pos + 6) !== '<name>') throw new Error('Expected <name> in <member>');
      const nameEnd = xml.indexOf('</name>', pos + 6);
      if (nameEnd === -1) throw new Error('Unterminated <name>');
      const name = xmlDecode(xml.slice(pos + 6, nameEnd));
      pos = nameEnd + 7;
      while (pos < xml.length && /\s/.test(xml[pos])) pos++;
      if (xml.slice(pos, pos + 7) !== '<value>') throw new Error('Expected <value> after <name> in <member>');
      const inner = parseValueAt(xml, pos + 7, depth + 1);
      obj[name] = inner.result;
      pos = inner.nextPos;
      while (pos < xml.length && /\s/.test(xml[pos])) pos++;
      if (xml.slice(pos, pos + 9) === '</member>') {
        pos += 9;
      } else {
        break;
      }
      while (pos < xml.length && /\s/.test(xml[pos])) pos++;
    }
    if (xml.slice(pos, pos + 9) === '</struct>') {
      const valueClose = xml.indexOf('</value>', pos + 9);
      if (valueClose === -1) throw new Error('Unterminated <value> (struct)');
      return { result: obj, nextPos: valueClose + 8 };
    }
    throw new Error('Unterminated <struct>');
  }
  const endValue = xml.indexOf('</value>', i);
  if (endValue === -1) throw new Error('Unterminated <value>');
  return { result: xmlDecode(xml.slice(i, endValue).trim()), nextPos: endValue + 8 };
}

function parseXmlRpcResponse(xml) {
  const valueStart = xml.indexOf('<params>');
  if (valueStart === -1) {
    const faultStart = xml.indexOf('<fault>');
    if (faultStart !== -1) {
      const v = parseValueAt(xml, xml.indexOf('<value>', faultStart) + 7);
      throw new Error('XML-RPC fault: ' + JSON.stringify(v.result));
    }
    throw new Error('Invalid XML-RPC response: no <params>');
  }
  const innerValueStart = xml.indexOf('<value>', valueStart) + 7;
  return parseValueAt(xml, innerValueStart).result;
}

// ─── Transport (the caller's Fetcher; same contract as the engine fpost) ──

async function xmlRpcCall(fetcher, ctx, methodName, params, log) {
  return withRateLimit(async () => {
    const body = buildXmlRpcCall(methodName, params);
    const r = await fetcher.fetchWithTimeout(ctx, new URL(OPENSUBS_XMLRPC_URL), {
      timeout: FETCH_TIMEOUT_MS,
      headers: {
        'Content-Type': 'text/xml',
        'User-Agent': USER_AGENT,
        'Accept': 'text/xml',
      },
      method: 'POST',
      data: body,
    });
    if (r.status !== 200) throw new Error(`XML-RPC HTTP ${r.status}`);
    const text = typeof r.data === 'string' ? r.data : Buffer.from(r.data || '').toString('utf8');
    if (/Just a moment/i.test(text)) throw new Error('XML-RPC challenged (CF)');
    return parseXmlRpcResponse(text);
  }).catch((e) => {
    // 401/406 on any call = the anonymous token went stale — drop it so the
    // next call re-logins (the retired layer's recovery, kept).
    const msg = String(e?.message || '');
    if (msg.includes('401') || msg.includes('406')) { _sessionToken = null; }
    if (log) log(`osub ${methodName} fail: ${msg}`);
    throw e;
  });
}

async function getSessionToken(fetcher, ctx, log) {
  if (_sessionToken && Date.now() - _sessionTokenTs < TOKEN_TTL) return _sessionToken;
  const result = await xmlRpcCall(fetcher, ctx, 'LogIn', ['', '', 'en', USER_AGENT], log);
  const token = result?.token;
  if (!token) throw new Error('XML-RPC LogIn did not return a token');
  _sessionToken = token;
  _sessionTokenTs = Date.now();
  return token;
}

// ─── Search: one all-languages call (Task 178 doctrine — the per-language
// storm could not settle inside the resolve window). q.langSet is this
// addon's 2-letter selection set; the caller pre-computes the ISO 639-2/B
// request codes + the 3→2 reverse map (q.osubLangs / q.osubReverse).

const searchCache = new Map(); // fp → { ts, candidates }
const searchInflight = new Map();

function cacheGet(fp) {
  const hit = searchCache.get(fp);
  if (!hit) return null;
  const ttl = hit.candidates.length ? SEARCH_TTL : SEARCH_TTL_EMPTY;
  if (Date.now() - hit.ts > ttl) { searchCache.delete(fp); return null; }
  return hit;
}
function cacheSet(fp, candidates) {
  if (searchCache.size >= SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value;
    searchCache.delete(oldest);
  }
  searchCache.set(fp, { ts: Date.now(), candidates });
}

async function searchOpenSubtitles(fetcher, ctx, q, log) {
  const imdbNum = String(q.imdbId || '').replace(/^tt/i, '');
  const wanted = Array.isArray(q.osubLangs) ? q.osubLangs.filter(Boolean) : [];
  if (!/^\d+$/.test(imdbNum) || !wanted.length) return [];
  // Ad-wall circuit: while suppressed the layer answers NOTHING (honest
  // empty) — dead tracks must never reach the picker.
  if (Date.now() < _adwalledUntil) {
    log(`osub: anonymous downloads ad-walled — layer suppressed for another ${Math.ceil((_adwalledUntil - Date.now()) / 60000)}min`);
    return [];
  }
  const fp = `os:${imdbNum}:${q.type || 'movie'}:${q.season || 0}:${q.episode || 0}:${wanted.join(',')}`;
  const cached = cacheGet(fp);
  if (cached) return cached.candidates;
  if (searchInflight.has(fp)) {
    try { return await searchInflight.get(fp); } catch { return []; }
  }

  const job = (async () => {
    try {
      const token = await getSessionToken(fetcher, ctx, log);
      const r = await xmlRpcCall(fetcher, ctx, 'SearchSubtitles', [
        token,
        [{ imdbid: imdbNum, sublanguageid: wanted.join(',') }],
        { limit: 200 },
      ], log);
      const data = Array.isArray(r?.data) ? r.data : [];
      const rev = q.osubReverse || {};
      const out = [];
      const seen = new Set();
      for (const item of data) {
        if (!item || !item.IDSubtitleFile) continue;
        const lang3 = String(item.SubLanguageID || '').toLowerCase();
        const code = rev[lang3] || null;
        if (!code || !q.langSet.has(code)) continue;
        const idFile = String(item.IDSubtitleFile);
        const dedupeKey = `${code}|${idFile}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const rating = parseFloat(item.SubRating || '0');
        const downloads = parseInt(item.SubDownloadsCnt || '0', 10);
        const matchedBy = String(item.MatchedBy || '').toLowerCase();
        out.push({
          provider: 'opensubtitles',
          langCode: code,
          langName: item.LanguageName || code,
          release: String(item.MovieReleaseName || ''),
          fps: parseFloat(item.MovieFPS || '0') || undefined,
          hi: String(item.SubHearingImpaired || '0') === '1',
          machineTranslated: String(item.SubAutoTranslation || '0') === '1',
          foreignOnly: String(item.SubForeignPartsOnly || '0') === '1',
          trusted: String(item.SubFromTrusted || '0') === '1',
          rating: Number.isFinite(rating) && rating > 0 ? rating : undefined,
          downloads: Number.isFinite(downloads) && downloads > 0 ? downloads : undefined,
          // SubBad = reported-broken — the retired layer auto-rejected these
          // and the field still rides every row; drop before ranking.
          ...(String(item.SubBad || '0') === '1' ? { _bad: true } : {}),
          releaseMatch: matchedBy === 'moviehash' || matchedBy === 'moviereleasename',
          ref: { p: 'osub', u: idFile, l: code },
        });
      }
      const clean = out.filter((c) => !c._bad);
      // Canary: download the top candidate once per search. An ad payload
      // suppresses the whole layer (see circuit note above) — honest empty.
      if (clean.length) {
        try {
          const canary = await downloadOpenSubtitles(fetcher, ctx, clean[0].ref.u, log);
          if (isAdPayload(canary)) {
            _adwalledUntil = Date.now() + ADWALL_SUPPRESS_MS;
            log(`osub: canary download returned the anonymous VIP ad — layer suppressed ${Math.round(ADWALL_SUPPRESS_MS / 60000)}min`);
            cacheSet(fp, []);
            return [];
          }
        } catch (e) {
          if (e?.code === 'OSUB_ADWALL') {
            // The download already armed the circuit — suppress THIS search.
            log(`osub: canary hit the anonymous ad-wall — layer suppressed ${Math.round(ADWALL_SUPPRESS_MS / 60000)}min`);
            cacheSet(fp, []);
            return [];
          }
          log(`osub: canary download failed (${e?.message || e}) — shipping ranked candidates; dead-file probes cover the tail`);
        }
      }
      cacheSet(fp, clean);
      if (!clean.length) log(`osub: 0 candidates for selected languages (${data.length} rows)`);
      return clean;
    } catch (e) {
      log(`osub search fail: ${e?.message || e}`);
      cacheSet(fp, []);
      return [];
    } finally {
      // inflight entry removed by the outer awaiter below
    }
  })();

  searchInflight.set(fp, job);
  try {
    return await job;
  } finally {
    searchInflight.delete(fp);
  }
}

// ─── Download (materialization): DownloadSubtitles → base64 → gunzip ─────

const { gunzipSync } = require('node:zlib');
const dlCache = new Map(); // idFile → { ts, text, size }
const DL_TTL = 6 * 60 * 60 * 1000;
const DL_CACHE_MAX = 400;
// r19 audit fix: the cache stores DECOMPRESSED SRT text — 400 entries with
// no byte budget is the exact class Task 253 measured at ~1GB on the 512MB
// tier (subSanitize's file cache got a 64MB budget there; this module was
// missed). Same budget + byte-aware eviction now.
const DL_CACHE_BYTES = 64 * 1024 * 1024;
let dlCacheBytes = 0;
const dlInflight = new Map();

async function downloadOpenSubtitles(fetcher, ctx, idFile, log) {
  const key = String(idFile || '');
  if (!/^\d+$/.test(key)) throw new Error('bad IDSubtitleFile');
  const hit = dlCache.get(key);
  if (hit && Date.now() - hit.ts < DL_TTL) return hit.text;
  if (dlInflight.has(key)) return dlInflight.get(key);

  const job = (async () => {
    try {
      const token = await getSessionToken(fetcher, ctx, log);
      const r = await xmlRpcCall(fetcher, ctx, 'DownloadSubtitles', [token, [key]], log);
      const b64 = r?.data?.[0]?.data;
      if (typeof b64 !== 'string' || !b64.length) throw new Error('DownloadSubtitles returned no data');
      const raw = Buffer.from(b64, 'base64');
      let text;
      if (raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
        // r19 audit fix: bounded decompression (the same 8MB ceiling the
        // engine's downloadBytes carries) — a bomb must throw, not OOM.
        text = gunzipSync(raw, { maxOutputLength: 8 * 1024 * 1024 }).toString('utf8');
      } else {
        text = raw.toString('utf8');
      }
      // Ad-wall guard (measured class): a payload that IS the VIP ad —
      // arm the circuit so the searcher stops shipping dead candidates.
      if (isAdPayload(text)) {
        _adwalledUntil = Date.now() + ADWALL_SUPPRESS_MS;
        const err = new Error('anonymous download ad-walled (VIP promo payload)');
        err.code = 'OSUB_ADWALL';
        throw err;
      }
      // r19: byte-aware admission + eviction (oldest first, budget 64MB).
      const size = Buffer.byteLength(text, 'utf8');
      if (size <= DL_CACHE_BYTES) {
        dlCache.set(key, { ts: Date.now(), text, size });
        dlCacheBytes += size;
        while (dlCache.size > DL_CACHE_MAX || dlCacheBytes > DL_CACHE_BYTES) {
          const oldest = dlCache.keys().next().value;
          if (oldest === undefined) break;
          dlCacheBytes -= dlCache.get(oldest).size || 0;
          dlCache.delete(oldest);
        }
      }
      return text;
    } finally {
      // removed by the outer awaiter
    }
  })();
  dlInflight.set(key, job);
  try {
    return await job;
  } finally {
    dlInflight.delete(key);
  }
}

// The OpenSubtitles ad-line classes the repo's own parseSrt filters
// (addon.js: 'OpenSubtitles.org', 'OpenSubtitles.com', 'osdb.link',
// 'Advertise your') — applied at cue level in the materializer.
const OS_AD_RE = /opensubtitles\.(org|com)|osdb\.link|advertise your/i;

// ─── Anonymous download ad-wall circuit (measured LIVE 2026-10-17) ────────
// OpenSubtitles now serves anonymous (non-VIP) accounts a 102-byte
// "Become OpenSubtitles.org VIP Member … osdb.link/vip" file INSTEAD of the
// real subtitle on EVERY download path (XML-RPC DownloadSubtitles AND the
// src-api SubDownloadLink URLs — both measured). Metadata still looks normal,
// so without a canary the engine would ship dead tracks (the exact r17.1
// dead-file class). Circuit: one canary download of the top candidate per
// search; an ad payload suppresses the WHOLE layer for 30 minutes (the other
// three keyless layers keep covering), and the suppression auto-expires so
// the layer revives the moment OS lifts the wall.
const ADWALL_SUPPRESS_MS = 30 * 60 * 1000;
let _adwalledUntil = 0;
function isAdPayload(text) {
  if (typeof text !== 'string') return false;
  return text.length < 512 && OS_AD_RE.test(text);
}

module.exports = {
  searchOpenSubtitles,
  downloadOpenSubtitles,
  OS_AD_RE,
  USER_AGENT,
  // Test hook: the 30min ad-wall suppression is process-global; the unit
  // suite must clear it between the adwall test and the real-file test.
  _resetAdwallForTest() { _adwalledUntil = 0; },
  _internals: { parseXmlRpcResponse, buildXmlRpcCall, getSessionToken, xmlRpcCall },
};
