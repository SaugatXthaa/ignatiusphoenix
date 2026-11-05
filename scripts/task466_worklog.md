## 2026-11-05 (continuation session)
- HEAD was 4587f3e (Task 466, 1.9.257) committed but UNPUSHED; origin/main at 02115d1 (Task 465, 1.9.256).
- Floor re-run on HEAD: task466 28/0, task426 193/0, task451 63/0 (local :7331), task408 52/0, task448_gotaku 59/0, battery 24/24. ALL GREEN.
- Pushed 02115d1..4587f3e -> Render deploys 1.9.257. Next: prod verification S7 (owner keys, all providers/models/languages + keyless layers).

## Task 467 (1.9.258) — S2 root cause fixed: config-sourced tr keys were invisible
- normalizeConfig keyed trKeys by FULL config-key name (tr_openrouter_api_key); engine + vault + store + env rungs key by PROVIDER ID → picker gate chain=[] → zero Make entries, provider "error/busy" while /api/subtitles/test-translation (own id-keyed cfg) passed with the SAME key. Fixed: tr_<id>_api_key → trKeys[<id>].
- Local e2e (scripts/task467_local_e2e.mjs, owner keys): make=2 [de,fr] "Make German (AI) — from English (tsdb)" (pre-fix repro 0); control 0; test-keys wyzie valid:true 600ms; test-translation openrouter nemotron-3.5-lightning:free valid:true "Hallo Welt." 7.2s.
- Stale pin re-aimed: task426 asserted keys.tr_gemini_api_key (the broken keying) → now keys.gemini.
- Floor: task466 28/0, task426 193/0, task448_gotaku 59/0 (A35→1.9.258), task451 63/0 (pin→1.9.258), task408 52/0.
- Pushed 4587f3e..38f7f5d. NEXT: prod verification S7 after Render deploys 1.9.258.

## Task 467 S7 — PRODUCTION VERIFICATION (1.9.258 live, owner keys, user path)
- wyzie: /api/subtitles/test-keys → valid:true "Key accepted by Wyzie" verdictClass=valid 906ms. S1 CLOSED.
- openrouter: real German job FIRST (128,040 B VTT, "Mr. Dufresne, beschreiben Sie... die Auseinandersetzung", 27 de-hits) through tr_model_openrouter=nemotron-3.5-lightning:free; LATER probes → HTTP 429 free-models-per-day (honest quota class, post-auth → key VALID, daily free tier consumed by the real jobs). S2/S3 CLOSED.
- gemini: AQ.-shaped key works via x-goog-api-key (NOT Bearer — 401); sandbox egress = 400 "User location is not supported" (geo), Render egress = REAL French job completed (~2.5 min, 126,550 B, "Monsieur Dufresne, décrivez...", 19 fr-hits). Fast test lane 8s cap shows honest capacity class on a cold gemini call — display is honest. S3 CLOSED.
- tr-models: 200, 400 models through the owner key. Model picks rode BOTH job classes (nemotron pick → German job; no pick → gemini default → French job). S6 CLOSED.
- Make minting on prod: make=2 (de,fr) "from English (subsource)" with config-sourced keys; control without key = 0. Job path: pending cue → finished translation. S7 CORE CLOSED.
- keyless: 7/7 layers green on prod (tsdb 100/497ms, scs 6/994ms, osv3 37/494ms, granite 5/994ms, natsuki 90/791ms, subtitlecat up, osub 0c). S5 CLOSED.
- Translation cache note: xlat job key = (source track, target) — provider/model are NOT part of the key; a cached (en tsdb/subsource → de) translation is reused regardless of provider. Re-verified with fresh target (fr) for the gemini run.
- Scripts: task467_local_e2e.mjs, task467_prod_verify.mjs, task467_prod_retry.mjs, task467_gemini_job_e2e.mjs, task467_gemini_fr_poll.mjs, task467_451_runner.mjs.

## Task 468/469 (1.9.259 + 1.9.260) — model picker cleanup + fast tests + rare languages + SubtitleCat keyless
- 468 (2be2a16): listProviderModels → {id,label} text-only catalogs (TR_MODEL_CUT_RE + OpenRouter output_modality gate + ~alias drop; Gemini displayName labels; humanizeModelLabel with brand map 'OpenAI — GPT 6 Luna'); tr-models route merges curated-first (mergeTrModelRows); subtitlecat keyless TR provider rides the measured free-GT walk (their own translate.js dials translate_a/single client=gtx line-by-line); UI labeled options + subtitlecat card.
- 469 (b1e2e7c): gemini fast-test root cause closed — 3.8-flash THINKS (Gemini 3, cannot disable; 8.2s timeout ×3 on prod) while gemini-3.1-flash-lite = valid 570ms → registry default switched to lite (owner's own screenshot pick), curated [lite, 3.8-flash, 3-flash-preview], TR_TEST_TIMEOUT_MS 8000→15000.
- PROD VERIFIED (1.9.260 live, owner key): openrouter catalog 377 rows 0 violations labeled curated-first; gemini fast verdict valid 2398ms (was 8s timeout ×3); subtitlecat keyless valid "Hallo Welt." 1385ms; openrouter 429 quota class honest; NEPALI job 1671 cues 1659 Devanagari 6/6 ts-align "श्रीमान् Dufresne, वर्णन गर्नुहोस्..." = REAL dialogue; DZONGKHA job 1671 cues 1645 Tibetan-script 6/6 align "མི་སི་ཊར་ Dufresne..." = REAL; served configure.js carries subtitlecat card + humanizer + lite default.
- FLOOR: task426 199/0 (+6 Task-468 vectors), task466 30/0 (+2 filter vectors + humanizer), gotaku 59/0, task451 63/0, task408 52/0, battery 24/24.

## Task 469 records (continuation session #2) — INDEPENDENT re-verification of 468/469 (fresh sandbox, trust-nothing)
- Sandbox recycled to pre-466 HEAD (0422304/Task 453, 1.9.243); production manifest = 1.9.260. Synced: stash noise (package-lock), ff-only to origin/main 90a68ab. Zero conflicts, zero destruction.
- INDEPENDENT PRODUCTION MATRIX (1.9.260 live, owner keys, no trust in prior claims):
  - T1 catalogs: openrouter 374 rows labeled=374 violations=0 top "openai/gpt-6-luna → OpenAI — GPT 6 Luna"; gemini 23 rows violations=0 previewLabeled=1 top "gemini-3.1-flash-lite → Gemini 3.1 Flash Lite". No ~/image/video/tts rows survive.
  - T2 verdicts: gemini DEFAULT = valid 'Hallo Welt.' 493ms (owner's own pick, contradiction closed); gemini-3.8-flash override = honest fast capacity (Google's own 503 'high demand', 2.1-3.7s — NOTE: 469's '~10-14s valid' claim for 3.8-flash did NOT reproduce this hour, Google is 503ing it right now; verdict stays honest, lite default carries the fast path); openrouter nemotron:free = 429 free-models-per-day (honest quota, daily free consumed by real jobs); subtitlecat keyless = valid 1267ms.
  - T3 rare languages FULL-FILE, REAL-dialOgue proof: NEPALI 1671 cues / 47,645 Devanagari chars / monotonic timestamps / 'श्रीमान् Dufresne, वर्णन गर्नुहोस्...' (courtroom line); DZONGKHA 1671 cues / 67,870 Tibetan chars / monotonic / 'སྐུ་ཞབས་ Dufresne ལགས་...'. Job lane ~3-4min per full file (fresh grind after deploy restart — translation cache is memory-resident, cleared on redeploy).
  - T4 keyless cold-cache FULL-FILE: subtitlecat-only mint (zero keys) → Sinhala (si, never-translated → cold by construction) FINISHED 435s: 1671 cues / 46,116 Sinhala chars / monotonic / 'Mr. Dufresne, විස්තර කරන්න...'. Keyless mint make=2 for ne+dz also proven (serves cache or grinds).
  - UI surface: served configure.js 753KB carries subtitlecat card + humanizer + lite default + labeled options (4/4 markers).
- FLOOR (this session): task466 30/0, task426 199/0, task448_gotaku 59/0, task408 52/0, battery 24/24. NO VERSION BUMP, no product changes.
- Scripts: task469_independent_verify.mjs (5-point matrix), task469_diag.mjs (pending-stub shape + bounded poll), task469_poll.mjs (dz/keyless completion + C retests), task469_si_keyless.mjs (cold-cache keyless full-file + UI markers).
- Operational notes for future sessions: (a) pending stub = 'AI translation in progress (<lang>). Wait a minute or two...' — match THAT string when polling tracks; (b) cache key (source,target) is memory-only → after any deploy, fresh jobs grind full price; (c) gemini-3.8-flash is a THINKING model — fast-lane verdicts on it will stay honest-capacity by design, the lite default is the fast path.
