// Task 468 PRODUCTION verification — owner keys, live 1.9.259.
// ① openrouter catalog labeled + text-only; ② gemini fast verdict (thinking
// off — expect a fast VALID, not the old 8s capacity); ③ subtitlecat keyless;
// ④ openrouter verdict class (quota honest); ⑤ rare-language Make mint (ne,dz).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const OR_KEY = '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';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OH = { 'content-type': 'application/json', origin: BASE };
async function jpost(path, body, t = 90000) {
  const r = await fetch(BASE + path, { method: 'POST', headers: OH, body: JSON.stringify(body), signal: AbortSignal.timeout(t) }).catch((e) => null);
  if (!r) return { fetchFail: true };
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

// ① openrouter catalog — labels + text-only
const tm = await jpost('/api/subtitles/tr-models', { provider: 'openrouter', key: OR_KEY }, 40000);
const rows = tm.body?.models || [];
const bad = rows.filter((m) => String(m.id).startsWith('~') || /sora|image|video|tts|whisper|stable-diffusion|flux/i.test(String(m.id)));
console.log(`1 openrouter-catalog : ${rows.length} rows violations=${bad.length} defaultFirst=${rows[0]?.id === 'openai/gpt-6-luna'} sample="${rows[0]?.id} → ${rows[0]?.label}" | "${rows[1]?.id} → ${rows[1]?.label}"`);

// ② gemini fast verdict (THE fix: thinking off)
const t2 = Date.now();
const gem = await jpost('/api/subtitles/test-translation', { provider: 'gemini', key: GEM_KEY }, 40000);
console.log(`2 gemini-fast-verdict: ${JSON.stringify(gem.body?.result || gem).slice(0, 200)} wall=${Math.round(Date.now() - t2)}ms`);

// ③ subtitlecat keyless verdict
const sc = await jpost('/api/subtitles/test-translation', { provider: 'subtitlecat' }, 40000);
console.log(`3 subtitlecat-verdict: ${JSON.stringify(sc.body?.result || sc).slice(0, 200)}`);

// ④ openrouter verdict class (quota consumed earlier = honest quota chip)
const orr = await jpost('/api/subtitles/test-translation', { provider: 'openrouter', key: OR_KEY, model: 'nvidia/nemotron-3.5-lightning:free' }, 40000);
console.log(`4 openrouter-verdict : ${JSON.stringify(orr.body?.result || orr).slice(0, 200)}`);

// ⑤ rare-language Make mint (ne + dz targets, gemini provider)
const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_target_langs: 'ne,dz', sub_langs_primary: 'en', sub_langs_secondary: 'ne,dz',
});
const r5 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b5 = await r5.json().catch(() => ({ subtitles: [] }));
const makes = (b5.subtitles || []).filter((t) => /^(Make|Learn) /.test(t.label || ''));
console.log(`5 rare-lang-mint    : tracks=${(b5.subtitles || []).length} make=${makes.length} [${makes.map((m) => m.label).join(' | ')}]`);
console.log('REFS: ' + makes.map((m) => `${m.lang}|${m.url}`).join(' ;; '));
