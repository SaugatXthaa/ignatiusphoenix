#!/usr/bin/env node
/**
 * Task 186 part 2 — StreamHG (wishonly) revival health check on prod.
 * 1. manifest version (deploy tracking: expect 1.4.26 after Task 186 lands)
 * 2. Dark Knight tt0468569 merged stream → StreamHG-labeled cards (Task 181 pattern)
 * 3. playability probe of any StreamHG card found (its /proxy URL)
 * 4. if zero cards: upstream tarpit check — movix embed → wishonly /e/ page liveness
 */
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const manifest = await (await fetch(`${BASE}/manifest.json`)).json();
console.log('manifest version:', manifest.version, '(deploy tracking: Task 186 = 1.4.26)');

// --- StreamHG card hunt on Dark Knight (2 polls, 8s apart — free-tier cold ramp) ---
let wishCard = null;
let lastCount = 0;
for (let i = 0; i < 2 && !wishCard; i++) {
  const dk = await (await fetch(`${BASE}/stream/movie/tt0468569.json`)).json();
  const streams = dk.streams || [];
  lastCount = streams.length;
  wishCard = streams.find((s) => /streamhg/i.test(s.name || s.title || ''));
  console.log(`[poll ${i + 1}] DK streams=${streams.length} streamhg=${wishCard ? 'YES' : 'no'}`);
  if (!wishCard) await new Promise((r) => setTimeout(r, 8000));
}

if (wishCard) {
  console.log('StreamHG card FOUND:', JSON.stringify({ name: wishCard.name, title: (wishCard.title || '').slice(0, 90) }));
  console.log('card url:', String(wishCard.url).slice(0, 110));
  try {
    const res = await fetch(wishCard.url, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-64' },
      signal: AbortSignal.timeout(45000),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const head = buf.subarray(0, 7).toString('ascii');
    console.log(`probe: status=${res.status} ct=${res.headers.get('content-type')} head=${JSON.stringify(head)}`);
    console.log('VERDICT:', res.status === 200 && /#EXTM3U/.test(head) ? 'PLAYABLE (HLS master)' : res.status === 206 ? 'PLAYABLE (206)' : 'CHECK MANUALLY');
  } catch (e) {
    console.log('probe FAILED:', String(e?.message || e).slice(0, 80));
  }
} else {
  console.log('No StreamHG card on prod merged (total streams this poll:', lastCount + ') — checking upstream tarpit state...');
  // upstream check: is wishonly.site still serving player pages?
  try {
    const res = await fetch('https://wishonly.site/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    console.log('wishonly.site / status:', res.status, res.headers.get('content-type'));
  } catch (e) {
    console.log('wishonly.site / FAILED:', String(e?.message || e).slice(0, 80));
  }
  try {
    const res2 = await fetch('https://streamhg.to/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
    console.log('streamhg.to / status:', res2.status);
  } catch (e) {
    console.log('streamhg.to / FAILED:', String(e?.message || e).slice(0, 80));
  }
}
