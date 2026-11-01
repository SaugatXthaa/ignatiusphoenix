// Task 430 prod E2E — a full Make Korean (AI) track on PRODUCTION: mint the
// entry on the real route, ride the loading-then-reselect lifecycle to the
// DONE state (up to ~5 min of reselect patience), and verify the finished VTT
// is a real translation (substantial cues + Hangul). The judge for "the 429
// is fixed" at full-track scale (the provider test proves one round-trip;
// this proves the whole job lands).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const TS = Date.now().toString(36);

const get = async (path) => {
  const u = /^https?:\/\//i.test(path) ? path : `${BASE}${path}`;
  const r = await fetch(u, { headers: { 'x-forwarded-proto': 'http' }, signal: AbortSignal.timeout(120_000) });
  return { status: r.status, body: await r.text(), headers: r.headers };
};

const q = `sync_id=p430e2e-${TS}&sub_langs_primary=en&sub_langs_secondary=ko&tr_enabled=on&tr_provider=googletranslate&ts=${Date.now()}`;
const mint = await get(`/subtitles/movie/tt1375666.json?${q}`);
const j = JSON.parse(mint.body);
const mk = (j.subtitles || []).filter((s) => /^phoenix-make-/.test(String(s.id || '')) && /Make Korean \(AI\)/.test(s.label || ''));
console.log(`minted Make Korean (AI) entries: ${mk.length} [${mint.headers.get('x-phoenix-subs-debug') || ''}]`);
if (!mk.length) process.exit(1);

const url = mk[0].url;
const f1 = await get(String(url));
console.log(`first fetch: ${f1.status}, ${(f1.body.match(/--> /g) || []).length} cues, loading=${/RESELECT/i.test(f1.body)}`);
let done = null;
for (let i = 0; i < 60 && !done; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  const f = await get(String(url));
  if (f.status === 200 && !/RESELECT|reselect/i.test(f.body)) {
    if (/translation failed/i.test(f.body)) { console.log(`FAILED CUE: ${f.body.slice(0, 300)}`); process.exit(1); }
    done = f;
  } else if (i % 6 === 0) console.log(`  …still pending after ${(i + 1) * 5}s`);
}
if (!done) { console.log('job never landed within patience'); process.exit(1); }
const cues = (done.body.match(/--> /g) || []).length;
const hangul = (done.body.match(/[가-힯]/g) || []).length;
console.log(`DONE: ${done.status}, ${cues} cues, ${done.body.length}B, ${hangul} Hangul chars`);
console.log(cues > 100 && hangul > 500 ? 'E2E VERDICT: REAL TRANSLATION LANDED — the 429 class is fixed at full-track scale' : 'E2E VERDICT: suspicious content — inspect manually');
process.exit(cues > 100 && hangul > 500 ? 0 : 1);
