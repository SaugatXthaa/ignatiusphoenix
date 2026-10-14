// Task 270 prod E2E against https://ignatiusphoenix.onrender.com.
// Verifies: v1.9.17 manifest, no opensubtitles key anywhere, served JS
// carries the new provider table/urls, test-keys live verdicts with the
// user's four real keys, provider mix + Jimaku ladder on the live route,
// sync-store persistence round-trip, s-form subtitles serve.
const BASE = process.env.BASE || 'https://ignatiusphoenix.onrender.com';
const KEYS = {
  subsource: 'sk_b88ab8364b74bb18b61ea0fa1dcbe0d74ae193ffaa9d88939becccfdc08e7f89',
  subdl: '9FGtT1tQMroz87mUBip1HxuvWIm18EpZ',
  wyzie: 'wyzie-91alxzq7czo78qr86vqpcdbtw2ui4g3w',
  jimaku: 'AAAAAAAARJkuAS4aX7sn-xgD9Kja2a2QKIMw296OgYIdwrmSfloYVoNtdw',
};
let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log(`PASS ${name}${extra ? ` :: ${extra}` : ''}`); } else { fail++; fails.push(name); console.error(`FAIL ${name}${extra ? ` :: ${extra}` : ''}`); } };

// 1) manifest
{
  const m = await (await fetch(`${BASE}/manifest.json`)).json();
  ok(m.version === '1.9.17', 'manifest 1.9.17', m.version);
  const cfgKeys = (m.config || []).map((c) => c.key);
  ok(!cfgKeys.includes('opensubtitles_api_key'), 'manifest has NO opensubtitles_api_key');
  for (const k of ['subsource_api_key', 'subdl_api_key', 'wyzie_api_key', 'jimaku_api_key']) ok(cfgKeys.includes(k), `manifest registers ${k}`);
  const wy = (m.config || []).find((c) => c.key === 'wyzie_api_key');
  ok(wy?.title?.includes('sub.wyzie.io'), 'wyzie manifest title points at sub.wyzie.io', wy?.title);
}
// 2) served configure assets
{
  const html = await (await fetch(`${BASE}/configure`)).text();
  const v = /configure\.js\?v=(\d+)/.exec(html)?.[1];
  ok(v === '204', 'configure serves js v=204', `v=${v}`);
  const js = await (await fetch(`${BASE}/public/configure.js?v=${v}`)).text();
  ok(!js.includes('opensubtitles_api_key') && !js.includes('"opensubtitles"'), 'served JS carries NO opensubtitles');
  ok(js.includes('keyUrl: "https://subsource.net/"') && js.includes('keyUrl: "https://subdl.com/"') && js.includes('keyUrl: "https://sub.wyzie.io/"') && js.includes('keyUrl: "https://jimaku.cc/"'), 'served JS Get key URLs are the exact four targets');
  ok(/impexExcludeApiKeys, setImpexExcludeApiKeys\] = useState\(false\)/.test(js), 'served JS export default = INCLUDE API keys');
  ok((js.match(/SUB_PROVIDERS_UI = \[[\s\S]*?\]/) || [''])[0].split('configKey').length - 1 === 4, 'served JS provider table has exactly 4 entries');
}
// 3) test-keys with the four real keys
{
  const r = await fetch(`${BASE}/api/subtitles/test-keys`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: JSON.stringify(KEYS),
  });
  const j = await r.json();
  const res = j?.results || {};
  ok(Object.keys(res).length === 4, 'prod test-keys covers exactly 4 providers', Object.keys(res).join(','));
  for (const p of ['subsource', 'subdl', 'wyzie', 'jimaku']) ok(res[p]?.valid === true, `prod test-keys: ${p} VALID`, res[p]?.message);
}
// 4) live /subtitles rounds
{
  const q = `subsource_api_key=${encodeURIComponent(KEYS.subsource)}&subdl_api_key=${encodeURIComponent(KEYS.subdl)}&wyzie_api_key=${encodeURIComponent(KEYS.wyzie)}&jimaku_api_key=${encodeURIComponent(KEYS.jimaku)}`;
  const j = await (await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}&sub_langs_primary=en`)).json();
  const subs = Array.isArray(j?.subtitles) ? j.subtitles : [];
  const refs = subs.map((s) => { try { return JSON.parse(Buffer.from(String(s.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''), 'base64url').toString('utf8')); } catch { return null; } }).filter(Boolean);
  const provs = new Set(refs.map((r) => r.p));
  ok(subs.length > 0 && provs.size >= 1, 'prod Inception round returns tracks', `${subs.length} tracks: ${[...provs].join(',')}`);
  ok(![...provs].includes('opensubtitles'), 'prod round has no opensubtitles tag');
  ok(refs.every((r) => !JSON.stringify(r).includes(KEYS.subdl)), 'prod refs carry no subdl key');
  // Jimaku ladder on prod (Frieren — no tmdb on Jimaku)
  const jf = await (await fetch(`${BASE}/subtitles/series/tmdb:209867:1:1.json?jimaku_api_key=${encodeURIComponent(KEYS.jimaku)}&sub_langs_primary=ja,en`)).json();
  const sf = Array.isArray(jf?.subtitles) ? jf.subtitles : [];
  const rf = sf.map((s) => { try { return JSON.parse(Buffer.from(String(s.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''), 'base64url').toString('utf8')); } catch { return null; } }).filter(Boolean);
  const jm = rf.filter((r) => r.p === 'jimaku');
  ok(jm.length > 0, 'prod Frieren jimaku ladder works', `${jm.length} jimaku refs; langs ${[...new Set(rf.map((r) => r.l))].join(',') || 'none'}`);
  if (jm[0]) {
    const u = sf.find((s) => String(s.url).includes(Buffer.from(JSON.stringify(jm[0]), 'utf8').toString('base64url').slice(0, 40)))?.url;
    if (u) {
      const fr = await fetch(u);
      const txt = await fr.text();
      ok(fr.status === 200 && /WEBVTT/.test(txt) && txt.length > 200, 'prod jimaku track materializes to WebVTT', `${fr.status}, ${txt.length}B`);
    }
  }
}
// 5) persistence on prod store
{
  const sid = 'task270prod' + Date.now().toString(36);
  const cfg = { source_cinewave: 'on', subsource_api_key: KEYS.subsource, subdl_api_key: KEYS.subdl, wyzie_api_key: KEYS.wyzie, jimaku_api_key: KEYS.jimaku, sub_langs_primary: 'en,ja' };
  const pr = await fetch(`${BASE}/api/config/${sid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
  ok(pr.status === 200 || pr.status === 204, 'prod store POST accepts', `HTTP ${pr.status}`);
  const gj = await (await fetch(`${BASE}/api/config/${sid}`)).json();
  const got = gj?.config || gj || {};
  ok(got.subsource_api_key === KEYS.subsource && got.jimaku_api_key === KEYS.jimaku, 'prod store round-trips keys EXACTLY');
  const sj = await (await fetch(`${BASE}/s${sid}/subtitles/movie/tt0111161.json`)).json();
  ok(Array.isArray(sj?.subtitles) && sj.subtitles.length > 0, 'prod s-form subtitles serve from persisted keys', `${sj?.subtitles?.length} tracks`);
}
// 6) core sanity: stream round + a delivering source
{
  const j = await (await fetch(`${BASE}/stream/movie/tt0111161.json?${''}source_cinewave=on`)).json();
  ok(Array.isArray(j?.streams) && j.streams.length > 0, 'prod /stream core sanity', `${j?.streams?.length} cards`);
}

console.log(`\nTASK270 PROD: ${pass} pass / ${fail} fail${fails.length ? ` :: ${fails.join(' | ')}` : ''}`);
process.exit(fail ? 1 : 0);
