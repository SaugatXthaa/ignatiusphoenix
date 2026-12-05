// Task 474 REPRODUCTION — why do AI provider chips show "Error" on open until
// the manual Test API key press? Simulates the EXACT login burst the configure
// UI fires (hydration-triggered auto-tests: 2x test-translation, 4x test-keys,
// 2x tr-models, 1x test-keyless) then IMMEDIATELY re-fires it (a page
// reload/re-login within a minute — the owner's real 12:34/12:39/12:41 flow).
// Measures HTTP status + verdict per request. READ-ONLY against production
// except the throwaway probe account it creates and deletes.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = BASE;
// Task 660 SECURITY SCRUB: the owner's Gemini / OpenRouter / Wyzie keys were
// hardcoded here and leaked to a public repo — both providers flagged and
// revoked them (GCP service-account key deleted, OpenRouter key disabled).
// Keys now resolve from the environment ONLY; set these to re-run live:
const GEM_KEY = process.env.REPRO_GEMINI_API_KEY || '';
const OR_KEY = process.env.REPRO_OPENROUTER_API_KEY || '';
const WYZIE_KEY = process.env.REPRO_WYZIE_API_KEY || '';

const jar = { uuid: null, pw: 'Task474-repro-' + Math.random().toString(36).slice(2, 10) };

async function api(path, body) {
  const t0 = Date.now();
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(45000),
  }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: String(e) }) }));
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, ms: Date.now() - t0, j };
}

// ① probe account in the owner's exact shape (4 sub keys + gemini+openrouter multi)
const S1 = {
  subsource_api_key: 'sk_dummy_repro', subdl_api_key: 'sd_dummy_repro',
  wyzie_api_key: WYZIE_KEY, jimaku_api_key: 'jm_dummy_repro',
  sub_langs_primary: 'en', sub_langs_secondary: 'ne', sub_dual: 'on',
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_openrouter_api_key: OR_KEY, tr_multi: 'on', tr_providers: 'openrouter,subtitlecat',
  tr_target_langs: 'ne',
};
const created = await api('/api/config/save', { password: jar.pw, config: S1 });
jar.uuid = created.j?.userUUID || created.j?.uuid || null;
console.log(`account: ${created.status} uuid=${jar.uuid ? 'yes' : 'NO ' + JSON.stringify(created.j).slice(0, 120)}`);
if (!jar.uuid) process.exit(1);

// ② the login burst — exactly what the browser fires 800-900ms after hydration
async function loginBurst(tag) {
  console.log(`\n=== ${tag}: the hydration burst (parallel, as the UI fires it) ===`);
  const jobs = [
    ['tr-test gemini      ', '/api/subtitles/test-translation', { provider: 'gemini', key: GEM_KEY, model: '' }],
    ['tr-test openrouter  ', '/api/subtitles/test-translation', { provider: 'openrouter', key: OR_KEY, model: '' }],
    ['sub-test subsource  ', '/api/subtitles/test-keys', { subsource: 'sk_dummy_repro' }],
    ['sub-test subdl      ', '/api/subtitles/test-keys', { subdl: 'sd_dummy_repro' }],
    ['sub-test wyzie      ', '/api/subtitles/test-keys', { wyzie: WYZIE_KEY }],
    ['sub-test jimaku     ', '/api/subtitles/test-keys', { jimaku: 'jm_dummy_repro' }],
    ['tr-models gemini    ', '/api/subtitles/tr-models', { provider: 'gemini', key: GEM_KEY }],
    ['tr-models openrouter', '/api/subtitles/tr-models', { provider: 'openrouter', key: OR_KEY }],
    ['keyless             ', '/api/subtitles/test-keyless', {}],
  ];
  const out = await Promise.all(jobs.map(async ([name, p, b]) => {
    const r = await api(p, b);
    const verdict = r.j?.result ? (r.j.result.valid ? 'VALID' : `invalid(${r.j.result.verdictClass || r.j.result.message?.slice(0, 40) || '?'})`)
      : r.j?.results ? Object.values(r.j.results).map((x) => x.valid ? 'VALID' : 'inval').join(',')
      : r.j?.models ? `models=${r.j.models.length}`
      : JSON.stringify(r.j).slice(0, 80);
    console.log(`  ${name}: HTTP ${r.status} ${r.ms}ms ${r.status === 200 ? '' : '<<< NON-200'} ${String(verdict).slice(0, 90)}`);
    return { name, status: r.status };
  }));
  return out;
}

const b1 = await loginBurst('LOAD #1 (fresh login)');
const b2 = await loginBurst('LOAD #2 (reload within the same minute)');
const b3 = await loginBurst('LOAD #3 (another quick reload)');

const n200 = (b) => b.filter((x) => x.status === 200).length;
console.log(`\nSUMMARY: burst1 ${n200(b1)}/9 OK · burst2 ${n200(b2)}/9 OK · burst3 ${n200(b3)}/9 OK`);
console.log('verdict: ' + (n200(b2) < 9 || n200(b3) < 9 ? 'REPRODUCED — reloads within a minute get non-200 (429) -> chips read Error' : 'no 429 reproduced — Error must come from something else'));

// ③ cleanup probe account
const del = await fetch(`${BASE}/api/config/delete`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
  body: JSON.stringify({ userUUID: jar.uuid, password: jar.pw }),
  signal: AbortSignal.timeout(30000),
}).catch((e) => ({ status: 0, json: async () => ({ error: String(e) }) }));
console.log(`cleanup: /api/config/delete HTTP ${del.status}`);
