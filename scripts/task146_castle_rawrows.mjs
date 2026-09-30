#!/usr/bin/env node
// Task 146: dump raw castle search rows for Infinity Castle keyword
const castleUrl = new URL('../src/nuvio/castle.cjs', import.meta.url).href;
const mod = await import(castleUrl);

// reach the internals: use the module's own functions via a tiny shim —
// searchByKeyword isn't exported; call getStreams is too opaque. Instead
// replicate the two calls using exported crypto helpers.
const { getSecurityKey, castleDecrypt, deriveKeyIv } = mod;
process.env.CASTLE_DEBUG = '1';

// Minimal re-implementation of the two API calls using the module's helpers.
const CASTLE_BASE = 'https://api.hlowb.com';
const HEADERS = {
  'User-Agent': 'okhttp/4.9.3', Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.9', Connection: 'Keep-Alive', Referer: CASTLE_BASE,
};
async function decryptCall(path, opts = {}) {
  const sec = await getSecurityKey();
  const res = await fetch(CASTLE_BASE + path, { headers: opts.json ? { ...HEADERS, 'Content-Type': 'application/json' } : HEADERS, method: opts.method || 'GET', body: opts.body });
  const text = (await res.text()).trim();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = { data: text }; }
  if (parsed && typeof parsed.data === 'string' && parsed.data.length > 40) {
    // could be cipher
    try { return JSON.parse(castleDecrypt(parsed.data, deriveKeyIv(sec.key))); } catch { return parsed; }
  }
  return parsed;
}
const qs = new URLSearchParams({ channel: 'IndiaA', clientType: '1', keyword: 'Demon Slayer: Kimetsu no Yaiba Infinity Castle', lang: 'en-US', mode: '1', packageName: 'com.external.castle', page: '1', size: '30' });
const rows = (await decryptCall(`/film-api/v1.1.0/movie/searchByKeyword?${qs}`))?.data?.rows || [];
console.log('rows:', rows.length);
for (const r of rows.slice(0, 12)) {
  console.log(JSON.stringify({ id: r.id, title: r.title || r.name, redirectId: r.redirectId, keys: Object.keys(r).slice(0, 18) }));
}
