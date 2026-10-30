#!/usr/bin/env node
// Task 220 — stellar full protocol test: movie + tv + quality list + m3u8 magic bytes.
'use strict';
const fs = require('fs');
const path = require('path');

const ENGINE_DIR = '/tmp/stellar_re';
const BACKEND = 'https://api.stellar.gdn';

async function resolve(bindgen, payload) {
  const body = Buffer.from(bindgen.encrypt_request_payload(JSON.stringify(payload)));
  const r = await fetch(BACKEND + '/api/r', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body,
    signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    return { status: r.status, err: t.slice(0, 200) };
  }
  const buf = new Uint8Array(await r.arrayBuffer());
  const txt = bindgen.decrypt_response_payload_bytes(buf);
  return { status: 200, data: JSON.parse(txt) };
}

(async () => {
  const glue = fs.readFileSync(path.join(ENGINE_DIR, 'engine.js'), 'utf8');
  new Function(glue)();
  const bindgen = globalThis.wasm_bindgen;
  await bindgen({ module_or_path: fs.readFileSync(path.join(ENGINE_DIR, 'engine.wasm')) });
  bindgen.set_time_offset(0);
  bindgen.init_session();

  // MOVIE
  const m = await resolve(bindgen, { mediaType: 'movie', id: '27205' });
  console.log('=== MOVIE Inception ===');
  console.log('qualities:', (m.data.qualities || []).map(q => q.quality).join(','));
  console.log('source:', m.data.source, 'format:', m.data.format, 'quality:', m.data.quality);
  console.log('subtitles:', (m.data.subtitles || []).length);
  const m4k = (m.data.qualities || []).find(q => q.quality === '4k') || {};
  const testUrl = m4k.url || m.data.url;
  if (testUrl) {
    const pr = await fetch(testUrl, { headers: { Referer: 'https://stellar.gdn/', Origin: 'https://stellar.gdn' }, signal: AbortSignal.timeout(20000) });
    const head = (await pr.text()).slice(0, 200);
    console.log('m3u8 fetch:', pr.status, 'magic:', JSON.stringify(head.slice(0, 60)));
    if (pr.ok) {
      const res = [...head.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map(x => x[2]);
      console.log('master resolutions:', res.join(', ') || '(media playlist)');
    }
  }

  // TV
  const t = await resolve(bindgen, { mediaType: 'tv', id: '1396', season: 1, episode: 1 });
  console.log('\n=== TV Breaking Bad S1E1 ===');
  console.log(JSON.stringify(t).slice(0, 260));
  if (t.status === 200 && t.data) {
    console.log('qualities:', (t.data.qualities || []).map(q => q.quality).join(','));
    console.log('source:', t.data.source, 'format:', t.data.format);
    const tu = t.data.url;
    if (tu) {
      const pr = await fetch(tu, { headers: { Referer: 'https://stellar.gdn/', Origin: 'https://stellar.gdn' }, signal: AbortSignal.timeout(20000) });
      const head = (await pr.text()).slice(0, 300);
      console.log('m3u8 fetch:', pr.status, 'magic:', JSON.stringify(head.slice(0, 40)));
      console.log('subs in master:', (head.match(/SUBTITLES|EXT-X-MEDIA/g) || []).length);
    }
  }

  // ANIME (anime uses tv route too) — Frieren
  const a = await resolve(bindgen, { mediaType: 'tv', id: '209867', season: 1, episode: 1 });
  console.log('\n=== TV Frieren S1E1 ===');
  console.log(JSON.stringify(a).slice(0, 220));
  if (a.status === 200 && a.data) console.log('qualities:', (a.data.qualities || []).map(q => q.quality).join(','));

  // DOWNLOAD endpoint probe (files route)
  for (const shape of [{ mediaType: 'movie', id: '27205' }, { mediaType: 'movie', id: '27205', mode: 'download' }]) {
    const d = await resolve2(bindgen, shape);
    console.log('\n=== /api/download', JSON.stringify(shape), '===');
    console.log(JSON.stringify(d).slice(0, 220));
  }
})().catch(e => { console.error('FATAL:', e?.message || e); process.exit(1); });

async function resolve2(bindgen, payload) {
  const body = Buffer.from(bindgen.encrypt_request_payload(JSON.stringify(payload)));
  const r = await fetch(BACKEND + '/api/download', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body, signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) return { status: r.status, err: (await r.text().catch(() => '')).slice(0, 150) };
  const buf = new Uint8Array(await r.arrayBuffer());
  try { return { status: 200, data: JSON.parse(bindgen.decrypt_response_payload_bytes(buf)) }; }
  catch (e) { return { status: 200, err: 'decrypt: ' + (e?.message || e) }; }
}
