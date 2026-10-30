// src/utils/vidsrcWasmDecryptWorker.cjs
// Task 338 (security audit run-11, confirmed-medium vidsrc-pair unpinned
// in-process wasm): the vidsrc.me/IMDBPlay decryptor compiled UPSTREAM wasm
// bytes IN-PROCESS. Run-11's fixture proved a 45-byte import-free hostile
// module blocks the event loop PERMANENTLY (SIGKILL-class uninterruptible
// execution) — the pre-existing 5MB/magic gates do not bound COMPILE time.
// This worker entry runs the exact decrypt contract (exports alloc/memory/
// decrypt; nonce||ct, plaintext at ptr+12) in an ISOLATED thread the parent
// hard-terminates on timeout — a hostile compile can only burn its own
// thread, never the addon server's event loop.
'use strict';

const { parentPort } = require('worker_threads');

parentPort.on('message', (msg) => {
  (async () => {
    const wasmModule = await WebAssembly.compile(msg.wasm);
    const inst = await WebAssembly.instantiate(wasmModule, {});
    const ex = inst.exports;
    if (typeof ex.alloc !== 'function' || typeof ex.decrypt !== 'function' || !ex.memory) {
      throw new Error('decrypt contract missing (alloc/memory/decrypt)');
    }
    const enc = Buffer.from(msg.encB64, 'base64');
    const ptr = ex.alloc(enc.length);
    new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
    const outLen = ex.decrypt(ptr, enc.length);
    const text = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ptr + 12, outLen));
    parentPort.postMessage({ ok: true, text });
  })().catch((e) => {
    try { parentPort.postMessage({ ok: false, err: String((e && e.message) || e).slice(0, 160) }); } catch { }
  });
});
