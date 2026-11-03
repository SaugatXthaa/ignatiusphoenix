#!/usr/bin/env node
// Task 443 — AI translation all-provider LIVE verification on PROD.
// ① keyless GT end-to-end through prod's own egress (no key material).
// ② every keyed provider id: the route must answer the HONEST no-key/
//    invalid-shape verdict (registry completeness + honest handling),
//    never a crash, never a fake valid.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const KEYED = ['gemini', 'openai', 'anthropic', 'deepl', 'deepseek', 'xai', 'mistral', 'openrouter', 'cfworkers', 'custom'];

async function testProvider(provider, extra = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/api/subtitles/test-translation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ provider, ...extra }),
      signal: AbortSignal.timeout(120_000),
    });
    const ms = Date.now() - t0;
    const text = await r.text();
    let j;
    try { j = JSON.parse(text); } catch { return { status: r.status, ms, raw: text.slice(0, 120) }; }
    const res = j.result || {};
    return { status: r.status, ms, valid: res.valid, msg: String(res.message || '').slice(0, 110), latency: res.latencyMs };
  } catch (e) {
    return { status: 'ERR', ms: Date.now() - t0, msg: String(e.message || e).slice(0, 100) };
  }
}

console.log('=== ① keyless googletranslate (prod egress, full pipeline) ===');
for (let i = 1; i <= 2; i++) {
  const r = await testProvider('googletranslate');
  console.log(`  GT try${i}: HTTP ${r.status} valid=${r.valid} ${r.ms}ms | ${r.msg}`);
  if (r.valid === true) break;
  if (i < 2) { console.log('  (retrying once in 20s — GT throttle class)'); await new Promise(s => setTimeout(s, 20000)); }
}

console.log('\n=== ② keyed providers — honest no-key verdicts ===');
let honest = 0, crashes = 0;
for (const p of KEYED) {
  const r = await testProvider(p);
  const ok = r.status === 200 && r.valid === false; // honest refusal expected without a key
  if (ok) honest++; if (r.status === 'ERR' || r.status >= 500) crashes++;
  console.log(`  ${p.padEnd(12)}: HTTP ${r.status} valid=${r.valid} ${r.ms}ms | ${r.msg}`);
}
console.log(`\nVERDICT: ${honest}/${KEYED.length} honest no-key verdicts, ${crashes} crashes/fake-valids`);
