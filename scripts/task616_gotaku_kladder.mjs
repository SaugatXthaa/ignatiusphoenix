// Task 616: k-ladder verification for gotaku (dynamic discovery design).
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

(async () => {
  for (const k of [8, 9, 10, 11, 12, 13]) {
    try {
      const r = await fetch(`https://gotaku.to/api/v1/auth/me?k=${k}`, { headers: { 'User-Agent': UA, Referer: 'https://gotaku.to/' }, signal: AbortSignal.timeout(10000) });
      const body = await r.text().catch(() => '');
      console.log(`auth/me k=${k}: HTTP ${r.status} len=${body.length}`);
    } catch (e) { console.log(`k=${k}: ERROR ${e.message}`); }
  }
  // confirm the episodes endpoint with k=11 (the SPA's own call)
  const r = await fetch('https://gotaku.to/api/v1/titles/vbhgad/episodes?k=11', { headers: { 'User-Agent': UA, Referer: 'https://gotaku.to/' }, signal: AbortSignal.timeout(15000) });
  const body = await r.text();
  console.log('episodes k=11:', r.status, 'len:', body.length, 'sealed?', !body.includes('['));
})();
