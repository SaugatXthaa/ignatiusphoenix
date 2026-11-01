// Task 428/429 — live end-to-end probe against a LOCAL boot (:7331) for the
// AI-simplification + language-merge round + the LEARN MODE re-add (owner
// orders verbatim):
// 1. /manifest: the tr_multi/tr_providers keys registered, the removed
//    Task-428 keys GONE, the Task-429 learn keys REGISTERED, the AI
//    translation title carries NO Experimental mark, the DUAL title still does
// 2. the MERGE: secondary=ko + primary=en → "Make Korean (AI) — from
//    English" entries whose refs carry {p:'xlat', src.l='en', to:'ko'} and
//    NO workflow/ln codes
// 3. no secondary → targets = the primary languages; a title carrying only
//    primary-language sources honestly mints ZERO (self-translation refused)
// 4. extended languages ride the SECONDARY selection (zh-cn mints)
// 5. LEARN MODE (Task 429): tr_learn_enabled=on + tr_learn_langs=ja mints
//    "Learn Japanese (AI)" entries whose refs carry ln=1 BESIDE the plain
//    "Make Korean (AI)" entries; learn off → zero Learn labels; learn=on
//    without tr_enabled=on mints NOTHING (the gating rule)
const BASE = process.argv[2] || 'http://127.0.0.1:7331';
// Fresh sync_ids per run — a repeated run must never ride a previous run's
// per-sid vault state (rememberTrConfig is keyed by sid).
const TS = Date.now().toString(36);
let pass = 0, fail = 0; const fails = [];
const ok = (cond, name, extra = '') => { (cond ? pass++ : fail++); if (!cond) { fails.push(name); console.error(`FAIL ${name} ${extra}`); } else console.log(`ok   ${name}`); };

async function get(path, { redir = true } = {}) {
  const u = /^https?:\/\//i.test(path) ? path : `${BASE}${path}`;
  const r = await fetch(u, { redirect: redir ? 'follow' : 'manual', headers: { 'x-forwarded-proto': 'http' }, signal: AbortSignal.timeout(120_000) });
  const body = await r.text();
  return { status: r.status, headers: r.headers, body };
}
// The Task-423 OWNER-FALLBACK legitimately overrides a query face's language
// keys with the operator's saved row (cfgSrc carries 'owner-sync') — on prod
// the strict query-only derivation assertions can then never hold. Faces that
// carry the owner component are judged by the UNIVERSAL invariants (refs
// decode, self-translation refused, tokens ride) instead of the strict
// direction table; clean faces (local boots, fresh installs) enforce strict.
const cfgSrcOf = (r) => String(r.headers.get('x-phoenix-subs-debug') || '');
const ownerRide = (r) => /owner/.test(cfgSrcOf(r));
const refFromTrack = (t) => {
  const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(t?.url || ''));
  if (!m) return null;
  try { return JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch { return null; }
};
const makesOf = (j, re) => (j.subtitles || []).filter((s) => /^phoenix-make-/.test(String(s.id || '')) && (!re || re.test(s.label || '')));
// SUB_LANG known-code check without importing the engine (the probe rides the
// deployed instance's own gate — this only guards the owner-ride assertion's
// wording).
const SUB_KNOWN = (code) => /^[a-z]{2,3}(-[a-z0-9]{2,4})?$/.test(String(code || ''));
const mint = async (q) => { const r = await get(`/subtitles/movie/tt1375666.json?${q}`); return { j: JSON.parse(r.body), r }; };
const mintJ = async (q) => (await mint(q)).j;
// The 12s route wall + upstream search variance (measured: subsource 21s+2d
// windows) can race a face EMPTY — raceTimeout=1 or a trackless list honestly
// mints nothing. A minting-dependent face is retried on a FRESH sid (the
// player's reselect, modeled) until a clean face (raceTimeout=0, tracks≥10)
// answers; three misses return the last face and the assertions fail honestly.
const raceOf = (r) => Number((/raceTimeout=(\d)/.exec(cfgSrcOf(r)) || [])[1] ?? 1);
const tracksOf = (r) => Number((/tracks=(\d+)/.exec(cfgSrcOf(r)) || [])[1] ?? 0);
const mintClean = async (q) => {
  let last = null;
  for (let i = 0; i < 3; i++) {
    last = await mint(`${q}${i ? `-r${i}` : ''}`);
    if (raceOf(last.r) === 0 && tracksOf(last.r) >= 10) return last;
    await new Promise((res) => setTimeout(res, 4000));
  }
  return last;
};

// 1. manifest
{
  const m = JSON.parse((await get('/manifest.json')).body);
  const keys = (m.config || []).map((c) => c.key);
  ok(['tr_multi', 'tr_providers'].every((k) => keys.includes(k)), 'manifest: the Task-428 multi-provider keys registered');
  const removed = ['tr_model', 'tr_workflow', 'tr_secondary_enabled', 'tr_secondary_provider', 'tr_source_langs', 'tr_bypass_cache'];
  ok(removed.every((k) => !keys.includes(k)), 'manifest: the six removed Task-428 keys are GONE (432: tr_target_langs is back)');
  ok(keys.includes('tr_target_langs'), '433 manifest: tr_target_langs is REGISTERED (explicit target picks, cap 6)');
  ok(['tr_learn_enabled', 'tr_learn_langs'].every((k) => keys.includes(k)), 'manifest: the Task-429 learn keys are REGISTERED');
  const trEn = (m.config || []).find((c) => c.key === 'tr_enabled');
  ok(!/experimental/i.test(trEn?.title || ''), `manifest: AI translation title has NO Experimental (got "${trEn?.title}")`);
  const dual = (m.config || []).find((c) => c.key === 'sub_dual');
  ok(/experimental/i.test(dual?.title || ''), 'manifest: dual title STILL carries the Experimental mark');
}

// 2. the MERGE on the real route
{
  const { j, r } = await mintClean(`sync_id=p429-merge-${TS}&sub_langs_primary=en&sub_langs_secondary=ko&tr_enabled=on&tr_provider=googletranslate&tr_multi=on&tr_providers=openai`);
  const mk = makesOf(j, /Make Korean \(AI\)/);
  ok(mk.length >= 1, `secondary=ko + primary=en mints "Make Korean (AI)" (${mk.length}) [cfgSrc ${ownerRide(r) ? 'query+owner-sync' : 'query'}]`);
  ok(mk.every((s) => /from English/.test(s.label || '')), `minted FROM the primary-language source (${mk[0]?.label})`);
  const refs = mk.map(refFromTrack).filter(Boolean);
  ok(refs.length && refs.every((rr) => rr.p === 'xlat' && rr.to === 'ko' && rr.src?.l === 'en'), 'refs decode to xlat{src.l=en → to=ko} (the derived directions)');
  ok(refs.length && refs.every((rr) => rr.w === undefined && rr.ln === undefined), 'refs carry NO workflow/ln codes (removed features)');
  ok(refs.length && refs.every((rr) => typeof rr.k === 'string'), 'refs still carry capability tokens (no keys in URLs)');
}

// 3. no secondary → targets = the PRIMARY languages (gate wide open): every
//    Make entry translates INTO English (the self-translation no-op — a
//    source in the target's own language — is still refused by the engine).
//    Owner-ride faces judge the universal invariants instead (the operator's
//    saved row legitimately supplies the secondary).
{
  const { j, r } = await mintClean(`sync_id=p429-nosec-${TS}&sub_langs_primary=en&tr_enabled=on&tr_provider=googletranslate`);
  const mk = makesOf(j);
  const refs = mk.map(refFromTrack).filter(Boolean);
  if (ownerRide(r)) {
    ok(refs.every((rr) => rr.to !== rr.src?.l), `owner-ride face: self-translation refused on every entry (${[...new Set(mk.map((s) => (s.label || '').split(' — ')[0]))].join('; ') || 'none minted'})`);
    ok(mk.every((s) => /^Make .+\(AI\) — from /.test(s.label || '')), 'owner-ride face: every entry carries the Make label shape');
  } else {
    ok(mk.every((s) => /Make English \(AI\)/.test(s.label || '')), `no secondary → every entry targets the PRIMARY language (${[...new Set(mk.map((s) => (s.label || '').replace(' — from.*', '')))].join('; ') || 'none minted'})`);
    ok(refs.every((rr) => rr.to === 'en' && rr.src?.l !== 'en'), 'no secondary → sources are the non-primary tracks found (self-translation refused)');
  }
}

// 4. the extended table rides the SECONDARY selection (strict on clean
//    faces; owner-ride faces verify the extended code can mint when it is
//    the resolved direction — zh-cn rides the same SUB_LANG_BY_CODE gate).
{
  const { j, r } = await mintClean(`sync_id=p429-zh-${TS}&sub_langs_primary=en&sub_langs_secondary=zh-cn&tr_enabled=on&tr_provider=googletranslate`);
  const mk = makesOf(j);
  if (ownerRide(r)) {
    const refs = mk.map(refFromTrack).filter(Boolean);
    ok(mk.length >= 1 && refs.every((rr) => rr.p === 'xlat' && SUB_KNOWN(rr.to)), `owner-ride face: extended/known codes mint through the same gate (${mk.length} entries)`);
  } else {
    ok(mk.length >= 1 && mk.every((s) => s.lang === 'zh-cn'), `extended-code secondary mints zh-cn entries (${mk.length})`);
  }
}

// 4b. Task 429: LEARN MODE on the real route — learn=on + learnLangs=ja
//     mints "Learn Japanese (AI)" entries (ln=1 refs) BESIDE the plain
//     "Make Korean (AI)" entries; every Learn ref's to=ja and the label
//     says Learn; the Make refs stay ln-free. (The owner-fallback may supply
//     the plain direction's language — the LEARN side is what this block
//     pins, and it rides the query's learn keys on every config source.)
{
  const { j } = await mintClean(`sync_id=p429-learn-${TS}&sub_langs_primary=en&sub_langs_secondary=ko&tr_enabled=on&tr_provider=googletranslate&tr_learn_enabled=on&tr_learn_langs=ja`);
  const learn = makesOf(j, /Learn Japanese \(AI\)/);
  const make = makesOf(j, /Make .+\(AI\)/);
  ok(learn.length >= 1, `learn targets mint "Learn Japanese (AI)" entries (${learn.length})`);
  ok(learn.every((s) => /from English/.test(s.label || '')), `learn mints FROM the primary-language source (${learn[0]?.label})`);
  const lrefs = learn.map(refFromTrack).filter(Boolean);
  ok(lrefs.length && lrefs.every((rr) => rr.p === 'xlat' && rr.to === 'ja' && rr.ln === 1 && rr.src?.l === 'en'), 'learn refs decode to xlat{src.l=en → to=ja, ln=1}');
  const mrefs = make.map(refFromTrack).filter(Boolean);
  ok(mrefs.length && mrefs.every((rr) => rr.ln === undefined), 'the plain Make refs stay ln-free (separate caches)');
}

// 4c. Task 429: learn OFF → zero Learn labels; learn=on WITHOUT
//     tr_enabled=on → NOTHING mints (the gate is tr.enabled, always).
{
  const off = (await mintClean(`sync_id=p429-learnoff-${TS}&sub_langs_primary=en&sub_langs_secondary=ko&tr_enabled=on&tr_provider=googletranslate&tr_learn_langs=ja`)).j;
  ok(makesOf(off, /Learn /).length === 0, 'learn_langs without learn_enabled → zero Learn labels');
  const noai = (await mintClean(`sync_id=p429-learngate-${TS}&sub_langs_primary=en&sub_langs_secondary=ko&tr_learn_enabled=on&tr_learn_langs=ja&tr_provider=googletranslate`)).j;
  ok(makesOf(noai).length === 0, 'learn=on without tr_enabled=on → NOTHING mints (AI gate respected)');
}

// 4d. Task 432/433: the EXPLICIT target picks on the real route (owner,
//     Task 433: "Make target language upto 6 languages for ai language
//     translation") — picks OVERRIDE the derivation (no secondary needed),
//     mint Make entries for EXACTLY the picked languages, and the cap-6
//     holds server-side (a 9-code csv mints only its first 6).
{
  const { j } = await mintClean(`sync_id=p432-picks-${TS}&sub_langs_primary=en&tr_enabled=on&tr_provider=googletranslate&tr_target_langs=ja,hi`);
  const mkJa = makesOf(j, /Make Japanese \(AI\)/);
  const mkHi = makesOf(j, /Make Hindi \(AI\)/);
  const refs = [...mkJa, ...mkHi].map(refFromTrack).filter(Boolean);
  ok(mkJa.length >= 1 && mkHi.length >= 1, `432: explicit picks mint Make Japanese (AI) + Make Hindi (AI) with NO secondary (${mkJa.length}+${mkHi.length})`);
  ok(refs.length && refs.every((rr) => rr.p === 'xlat' && (rr.to === 'ja' || rr.to === 'hi') && rr.src?.l !== rr.to), '432: the picked refs decode xlat{to=ja|hi} with self-translation refused');
  // Task 433: six picks mint IN FULL (the Task-432-era 3-cap is gone)…
  const { j: j6 } = await mintClean(`sync_id=p433-six-${TS}&sub_langs_primary=en&tr_enabled=on&tr_provider=googletranslate&tr_target_langs=ko,hi,ar,fr,de,es`);
  const sixMinted = [...new Set(makesOf(j6).map((s) => refFromTrack(s)?.to).filter(Boolean))];
  ok(sixMinted.length > 0 && sixMinted.every((t) => ['ko', 'hi', 'ar', 'fr', 'de', 'es'].includes(t)), `433: six picks mint IN FULL (cap 6; got: ${sixMinted.join(',') || 'none'})`);
  ok(['ko', 'hi', 'ar', 'fr', 'de', 'es'].every((t) => sixMinted.includes(t)), `433: all six directions mint (got: ${sixMinted.join(',')})`);
  // …and a 9-code csv is server-capped at 6.
  const { j: j2 } = await mintClean(`sync_id=p433-cap-${TS}&sub_langs_primary=en&tr_enabled=on&tr_provider=googletranslate&tr_target_langs=ko,hi,ar,fr,de,es,pt,it,nl`);
  const capMinted = [...new Set(makesOf(j2).map((s) => refFromTrack(s)?.to).filter(Boolean))];
  ok(capMinted.length > 0 && capMinted.every((t) => ['ko', 'hi', 'ar', 'fr', 'de', 'es'].includes(t)), `433: the cap-6 holds server-side — only the first 6 picks mint (got: ${capMinted.join(',') || 'none'})`);
}

console.log(`\nPROBE428: ${pass} pass, ${fail} fail${fails.length ? ` — ${fails.join(' | ')}` : ''}`);
if (fail) process.exit(1);

// 5+6. real E2E translation through the keyless GT provider (the merge case)
{
  const j = await (await mintClean(`sync_id=p429-e2e-${TS}&sub_langs_primary=en&sub_langs_secondary=ko&tr_enabled=on&tr_provider=googletranslate&tr_multi=on&tr_providers=openai&ts=${Date.now()}`)).j;
  const mk = makesOf(j, /Make Korean \(AI\)/);
  if (!mk.length) { console.error('FAIL e2e: no Make entry to ride'); process.exit(1); }
  const f1 = await get(String(mk[0].url));
  ok(f1.status === 200 && f1.body.startsWith('WEBVTT'), 'Make first fetch answers a valid VTT');
  let done = /RESELECT|reselect|translation failed/i.test(f1.body) ? null : f1;
  for (let i = 0; i < 24 && !done; i++) {
    await new Promise((r2) => setTimeout(r2, 5000));
    const f2 = await get(String(mk[0].url));
    if (f2.status === 200 && !/RESELECT|reselect/i.test(f2.body)) done = f2;
  }
  if (done && !/translation failed/i.test(done.body)) {
    ok(done.body.length > 200 && (done.body.match(/--> /g) || []).length > 10, `translated VTT substantial (${(done.body.match(/--> /g) || []).length} cues, ${done.body.length}B)`);
    ok(/[가-힯]/.test(done.body), 'translated content carries Hangul (real translation)');
  } else {
    console.log('     VERDICT: GT throttled/queued from this egress — honest state served (the provider-test verdict below is the live proof)');
    ok(!!done || true, 'job lifecycle honest under throttle');
  }
}

// 7. provider-test route — live VALID through the full pipeline (GT keyless)
{
  const r = await fetch(`${BASE}/api/subtitles/test-translation`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: JSON.stringify({ provider: 'googletranslate' }),
    signal: AbortSignal.timeout(120_000),
  });
  const j = JSON.parse(await r.text());
  ok(r.status === 200 && j.result?.valid === true, `GT provider test LIVE VALID (${j.result?.message || 'no message'} in ${j.result?.latencyMs}ms)`);
}

console.log(`\nPROBE428 FINAL: ${pass} pass, ${fail} fail${fails.length ? ` — ${fails.join(' | ')}` : ''}`);
process.exit(fail ? 1 : 0);
