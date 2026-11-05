// Focused retries for the 3 non-green prod checks.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const OR_KEY = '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';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OH = { 'content-type': 'application/json', origin: BASE };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function jpost(path, body, t = 90000) {
  const r = await fetch(BASE + path, { method: 'POST', headers: OH, body: JSON.stringify(body), signal: AbortSignal.timeout(t) }).catch((e) => null);
  if (!r) return { fetchFail: true };
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

// openrouter ×2 (first prod run flaked on JSON parse)
for (let i = 1; i <= 2; i++) {
  const orr = await jpost('/api/subtitles/test-translation', { provider: 'openrouter', key: OR_KEY, model: 'nvidia/nemotron-3.5-lightning:free' });
  console.log(`R1 openrouter #${i}:`, JSON.stringify(orr.body?.result || orr).slice(0, 200));
  await sleep(3000);
}
// gemini ×1 (Task 466 recorded 429 RPD-after-auth = honest quota; 8s cap may time out cold)
const gem = await jpost('/api/subtitles/test-translation', { provider: 'gemini', key: GEM_KEY }, 40000);
console.log('R2 gemini:', JSON.stringify(gem.body?.result || gem).slice(0, 200));
// keyless with status + longer window
const kl = await jpost('/api/subtitles/test-keyless', {}, 150000);
console.log('R3 keyless status:', kl.status, 'body:', JSON.stringify(kl.body).slice(0, 500));
