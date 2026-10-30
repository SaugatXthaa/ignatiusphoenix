#!/usr/bin/env node
// Task 220 — stellar.gdn engine harness: load WASM engine in Node and
// resolve a stream via /api/r (encrypted POST).
'use strict';
const fs = require('fs');
const path = require('path');

const ENGINE_DIR = '/tmp/stellar_re';
const BACKEND = 'https://api.stellar.gdn';

(async () => {
  // Load wasm-bindgen glue (it sets globalThis.wasm_bindgen)
  const glue = fs.readFileSync(path.join(ENGINE_DIR, 'engine.js'), 'utf8');
  // sandbox-eval the glue (it's an IIFE assigning globalThis.wasm_bindgen)
  new Function(glue)();

  const bindgen = globalThis.wasm_bindgen;
  if (!bindgen) throw new Error('wasm_bindgen missing');
  const wasmBytes = fs.readFileSync(path.join(ENGINE_DIR, 'engine.wasm'));
  await bindgen({ module_or_path: wasmBytes });
  console.log('[engine] WASM initialised; exports:', typeof bindgen.encrypt_request_payload, typeof bindgen.init_session, typeof bindgen.set_time_offset);

  // time offset — browser passed `d || r` where r = health TTL remaining (ms) or
  // local-time drift; try 0 first, then server-date drift.
  bindgen.set_time_offset(0);
  bindgen.init_session();
  console.log('[engine] session initialised');

  const payload = {
    mediaType: 'movie',
    id: '27205',
  };
  const body = bindgen.encrypt_request_payload(JSON.stringify(payload));
  console.log('[engine] payload encrypted, bytes:', body.length, 'head:', Buffer.from(body.slice(0, 16)).toString('hex'));

  const r = await fetch(BACKEND + '/api/r', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: Buffer.from(body),
    signal: AbortSignal.timeout(20000),
  });
  console.log('[api] /api/r status:', r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  console.log('[api] response bytes:', buf.length, 'head:', buf.slice(0, 32).toString('latin1').replace(/[^\x20-\x7e]/g, '.'));
  if (r.ok) {
    try {
      const txt = bindgen.decrypt_response_payload_bytes(new Uint8Array(buf));
      console.log('[api] decrypted:', String(txt).slice(0, 600));
    } catch (e) {
      console.error('[api] decrypt failed:', e?.message || e);
      console.log('[api] raw text:', buf.toString('utf8').slice(0, 300));
    }
  } else {
    console.log('[api] raw:', buf.toString('utf8').slice(0, 300));
  }
})().catch(e => { console.error('FATAL:', e?.message || e); process.exit(1); });
