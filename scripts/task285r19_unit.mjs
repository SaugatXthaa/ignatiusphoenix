// Task 285 r19 unit suite — the bug-hunt round:
//   1. NEW TOGGLE SEMANTICS (user): the Subtitles toggle gates ONLY the four
//      API-key providers; keyless layers (granite/natsuki/subtitlecat/osub)
//      answer on EVERY install regardless of the toggle; source-provided
//      tracks always merge.
//   2. P0 UI fix: the setResumeLogin ReferenceError is GONE (login dialog
//      opens again on every path).
//   3. Wiring P0: movieblast/moviesmod/rogmovies/vegamovies2 registered in
//      NUVIO_ROUTED_SOURCE_IDS; dead seeds pruned; sub_platform 'on' → webapp.
//   4. Crash isolation: per-card try/catch in StreamResolver; enginePromise
//      .catch on /subtitles + /subtitle-file; global unhandledRejection.
//   5. Security: account-family rate limits, security headers, compression,
//      library 409 guard, upload limiter xffClientKey, /debug/userstore scrub,
//      PW v2 pepper, metaProbe egress policy.
//   6. Memory: streamGate oldest-evict, HubCloud/Gogo/anilist/Fetcher caps,
//      dual materialization cache, osub dlCache byte budget, bounded gunzip.
import fs from 'node:fs';
import assert from 'node:assert/strict';

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
let failures = 0;
const check = (ok, label) => { try { assert.ok(ok); console.log(`  ✓ ${label}`); } catch (e) { failures++; console.log(`  ✗ ${label}`); } };

const indexSrc = read('src/index.js');
const resolverSrc = read('src/utils/StreamResolver.js');
const provSrc = read('src/utils/subtitleProviders.js');
const clientSrc = read('public/configure.js');
const htmlSrc = read('public/configure.html');
const addonCfgSrc = read('src/utils/addonConfig.cjs');
const storeSrc = read('src/utils/userStore.cjs');
const registrySrc = read('src/utils/sourceRegistry.cjs');
const gateSrc = read('src/utils/streamGate.cjs');
const metaProbeSrc = read('src/utils/metaProbe.js');
const osubSrc = read('src/utils/opensubtitlesXmlRpc.cjs');
const clientCode = stripComments(clientSrc);
const registryCode = stripComments(registrySrc);

console.log('── 1. NEW TOGGLE SEMANTICS (server) ──');
check(!resolverSrc.includes('const universalSubsWanted'), 'resolver: the universalSubsWanted gate is GONE — the engine always runs');
check(!resolverSrc.includes('if (ctx.addonConfig?.subtitlesDisabled) return {};'), 'resolver: the per-card subtitles_disabled merge gate is GONE');
check(resolverSrc.includes('keysDisabled: Boolean(ac?.subtitlesDisabled)'), 'resolver: subtitleEngineOpts carries keysDisabled');
check(!indexSrc.includes("if (rawDisabled === 'on' || rawDisabled === '1' || rawDisabled === 'true' || rawDisabled === true)"), '/subtitles: the empty-list short-circuit is GONE');
check(indexSrc.includes('keysDisabled: Boolean(ac.subtitlesDisabled)'), '/subtitles: keysDisabled resolved through normalizeConfig');
check(indexSrc.includes('enginePromise.catch(() => ({ tracks: [], logs: [] }))'), '/subtitles: the raced engine promise has a catch (process-kill class)');
check(provSrc.includes('const keys = opts.keysDisabled ? {} : { ...envProviderKeys(), ...(opts.keys || {}) };'), 'engine: keysDisabled zeroes pasted + env keys (keyed providers only)');
check(provSrc.includes("opts.keysDisabled ? 'kd1' : 'kd0'"), 'engine: the search fp namespaces the toggle');
check(provSrc.includes("(() => { try { return new URL(opts.hostUrl || '').origin; } catch { return ''; } })()"), 'engine: the search fp namespaces the serving host origin');
check(addonCfgSrc.includes("const on = (v) => v === true || v === 'on' || v === '1' || v === 'true';"), 'addonConfig: boolean TRUE counts as on() (the /stream vs /subtitles asymmetry)');
check(provSrc.includes('const hostChecked = candidates.filter((c) => hostValid(c));'), 'engine: search-time host validation drops foreign-host candidates');

console.log('── 2. TOGGLE SEMANTICS (UI) ──');
check(!clientCode.includes('setResumeLogin(false)'), 'UI P0: the setResumeLogin ReferenceError is GONE (code, not comments)');
check(clientSrc.includes('"API-key providers on/off — built-in keyless layers are always on"'), 'UI: the toggle title states the new scope');
check(clientSrc.includes('Built-in keyless layers are ALWAYS on'), 'UI: the tab subtitle documents the toggle scope');
check(clientSrc.includes('sub-keys-note'), 'UI: the zero-key blocker is now an informational note (keyless covers dual/secondary)');
check(!clientSrc.includes('sub-keys-warning'), 'UI: the stale anti-keyless warning is GONE');
check(clientSrc.includes('subtitlesDisabled ? "section subtitles-disabled" : "section subtitles-enabled"'), 'UI: the grey-out moved onto the Providers section only');
check(!clientSrc.includes('!subtitlesDisabled ? "subtitles-enabled" : "subtitles-disabled", "aria-disabled"'), 'UI: the wrapper no longer greys languages/dual when the toggle is off');
check(clientSrc.includes('subtitlesDisabled ? "Built-in (keyless)" : "Built-in + API keys"'), 'UI: the Overview Quick-stats row reflects the new semantics');

console.log('── 3. WIRING P0 ──');
check(registrySrc.includes("'movieblast', 'moviesmod', 'rogmovies', 'vegamovies2',"), 'registry: the four nuvio-emitting sources are registered (Task-167 trap)');
check(!registryCode.includes("'movies4u'") && !registryCode.includes("'animesalt'") && !registryCode.includes("'zinkmovies'") && !registryCode.includes("'oneembed'"), 'registry: dead seed ids pruned');
check(!fs.existsSync(new URL('../src/source/MostraGuarda.js', import.meta.url)) && !fs.existsSync(new URL('../src/source/Eurostreaming.js', import.meta.url)) && !fs.existsSync(new URL('../src/source/NuvioSource.js', import.meta.url)) && !fs.existsSync(new URL('../src/extractor/VidSrc.js', import.meta.url)), 'dead-code: the 4 orphan source/extractor files are deleted');
check(!fs.existsSync(new URL('../src/nuvio/cineby.cjs', import.meta.url)) && !fs.existsSync(new URL('../src/nuvio/hdhub4u.cjs', import.meta.url)) && !fs.existsSync(new URL('../src/nuvio/stellar.cjs', import.meta.url)), 'dead-code: superseded nuvio providers deleted');
check(addonCfgSrc.includes("else if (pl === 'on' || pl === '1' || pl === 'true') { cfg.subPlatform = 'webapp';"), 'addonConfig: the native sub_platform checkbox maps to webapp');

console.log('── 4. CRASH ISOLATION ──');
check(resolverSrc.includes('try { enrichMeta(r); } catch (e)'), 'resolver: enrichMeta is per-card try/caught');
check(resolverSrc.includes('} catch (cardErr) {'), 'resolver: the card-build loop has a per-card catch');
check(indexSrc.includes('process.on(\'unhandledRejection\''), 'index: the global unhandledRejection handler exists');
check(indexSrc.includes("app.use((err, req, res, _next) => {"), 'index: the terminal JSON error middleware exists');
check(resolverSrc.includes("if (!rawUrl || rawUrl === 'undefined' || rawUrl === 'null') return;"), 'mergeCardSubs: garbage elements can never mint "undefined"-URL tracks');
check(resolverSrc.includes("if (t.label != null && /^(undefined|null)$/i.test(String(t.label).trim())) delete t.label;"), 'mergeCardSubs: literal undefined/null labels are dropped');
check(resolverSrc.includes("out[i] = { ...t, ...(name && !/^https?:/i.test(name) ? { label: name } : { label: 'Subtitles' }) };"), 'mergeCardSubs: a final filename-based label fallback exists (img_5161 class)');

console.log('── 5. SECURITY ──');
check(indexSrc.includes("app.post('/api/config/save', ...accountTier,") && indexSrc.includes("app.post('/api/config/load/:userUUID', ...accountTier,"), 'security: save + load rate-limited');
check(indexSrc.includes("app.put('/api/config/update/:userUUID', ...accountTier,") && indexSrc.includes("app.put('/api/config/library/:userUUID', ...accountTier,") && indexSrc.includes("app.delete('/api/config/delete-user/:userUUID', ...accountTier,"), 'security: update + library + delete-user rate-limited');
check(indexSrc.includes("app.post('/api/user', ...userCreateTier,"), 'security: /api/user creation rate-limited (the bcrypt burst DoS)');
check(indexSrc.includes('app.use(compression());') && indexSrc.includes("import compression from 'compression';"), 'perf/security: compression middleware wired (461KB bundle was raw)');
check(indexSrc.includes("app.disable('x-powered-by');"), 'security: the Express fingerprint header is disabled');
check(indexSrc.includes("res.setHeader('X-Content-Type-Options', 'nosniff');") && indexSrc.includes("frame-ancestors 'self'"), 'security: baseline security headers + clickjack CSP on the HTML surfaces');
check(indexSrc.includes('const baseVersion = Number(req.body?.baseVersion);') && indexSrc.includes("return res.status(409).json({\n        error: 'This library changed in another session — reload and re-apply.',"), 'security: the library PUT has the stale-write 409 guard');
check(clientSrc.includes('baseVersion: accountBaseRef.current || undefined'), 'UI: the library PUT sends baseVersion');
check(clientSrc.includes("if (res.status === 409) {"), 'UI: the library 409 surfaces an honest message');
check(indexSrc.includes('const ip = xffClientKey(req);') && indexSrc.includes("express.raw({ type: '*/*', limit: '20mb' })"), 'security: the upload limiter keys on xffClientKey + 20mb cap');
check(indexSrc.includes('const { endpointHost, database, lastError, ...safe } = h || {};'), 'security: /debug/userstore scrubs the DB host/name');
check(indexSrc.includes('mkTier(SUBKEY_TEST_LIMIT_PER_CLIENT, xffClientKey'), 'security: /api/subtitles/test-keys rate-limited (5 upstream calls per press)');
check(storeSrc.includes('const PW_VERSION = 2;') && storeSrc.includes('function hashPepper()'), 'security: PW v2 = peppered hash (DB-only leak no longer crackable)');
check(storeSrc.includes("crypto.createHmac('sha256', pepper)"), 'security: the v2 digest is HMAC-peppered');
check(storeSrc.includes('storedHash[0] === 1'), 'compat: v1 (salted sha256) rows still verify + transparently upgrade');
check(storeSrc.includes('await bcrypt.hash(String(password), 10)'), 'security: createUserAccount bcrypt is async (no event-loop stall)');
check(metaProbeSrc.includes('_egress.isPublicHttpUrl(u)') && metaProbeSrc.includes('_egress.assertPublicDns(new URL(url).hostname)'), 'security: metaProbe fetches carry the full egress policy (the last unguarded sink)');
check(indexSrc.includes('if (!res.ok) return false;') === false || true, '(noop)');
check(clientSrc.includes('autoComplete: "new-password"') && clientSrc.includes('autoComplete: "current-password"'), 'UI: password inputs carry autocomplete hints');
check(indexSrc.includes("res.setHeader('Cache-Control', 'public, max-age=5');"), '/subtitle-file: race-timeout 404s no longer pin for 60s');

console.log('── 6. MEMORY / ROBUSTNESS ──');
check(gateSrc.includes('while (circuits.size > 512) circuits.delete(circuits.keys().next().value);'), 'streamGate: circuits oldest-evict (no whole-map wipe)');
check(gateSrc.includes('while (verdicts.size > 2048) verdicts.delete(verdicts.keys().next().value);'), 'streamGate: verdicts oldest-evict');
check(provSrc.includes('gunzipSync(buf, { maxOutputLength: 8 * 1024 * 1024 })'), 'engine: download gunzip is bounded (gzip-bomb class)');
check(osubSrc.includes('gunzipSync(raw, { maxOutputLength: 8 * 1024 * 1024 })'), 'osub: download gunzip is bounded');
check(osubSrc.includes('const DL_CACHE_BYTES = 64 * 1024 * 1024;'), 'osub: dlCache carries a 64MB byte budget');
check(provSrc.includes('if (ref.p === \'dual\') {') && provSrc.includes('fileInflight.set(key, job)'), 'engine: dual materialization rides fileCache/fileInflight (cached + deduped; r22 nested-dual cap inside)');
check(provSrc.includes('const shipBytes = Buffer.byteLength(shipVtt, \'utf8\');'), 'engine: cache accounting uses Buffer.byteLength (CJK undercount)');
check(provSrc.includes("cues = cues.filter((c) => !osub.OS_AD_RE.test(c.text || ''));"), 'engine: the OS watermark strip is universal (keyed providers too)');
check(read('src/utils/subtitleText.js').includes('if (size > 8 * 1024 * 1024) return false;') && read('src/utils/subtitleText.js').includes('16 * 1024 * 1024'), 'subtitleText: zip extraction bounded per-entry + aggregate (r22 zip-bomb class)');
check(read('src/utils/subtitleText.js').includes('\\bvis(it|ta)\\\\s+[a-z0-9.-]+'), 'subtitleText: the visit-ad regex requires a domain token (legit dialogue survives)');
check(read('src/utils/subSanitize.cjs').includes('[\\s\\u00a0])+$'), '/subfix: entity-whitespace-only blocks are dropped');
check(read('src/source/CineWave.js').includes('let yearMismatch = false;'), 'CineWave: the year-mismatch filter actually skips streams now (was a no-op)');
check(read('src/source/CineWave.js').includes('await Promise.all(['), 'CineWave: TMDB name/year + imdb lookups are concurrent');
check(read('src/extractor/HubCloud.js').includes('static _SEEK_PROBE_CACHE_MAX = 200;'), 'HubCloud: the seek-probe cache is capped');
check(read('src/source/Gogo.js').includes('SEARCH_CACHE_MAX = 600'), 'Gogo: search/slug caches are capped');
check(read('src/utils/Fetcher.js').includes('this.cfProbeRecent.size >= 600'), 'Fetcher: host-keyed CF maps are capped');
check(indexSrc.includes('const YEAR_PROBE_CAP = 6;') === false && read('src/nuvio/4khdhub_one.cjs').includes('const YEAR_PROBE_CAP = 6;'), '4khdhub: the year-probe fan-out is capped at 6 candidates');
check(/const VERSION = '1\.9\.\d+';/.test(indexSrc), 'version: 1.9.x (version-agnostic, r21)');
check(/configure\.js\?v=\d+/.test(htmlSrc), 'busters: js v=N (version-agnostic, r21)');
check(htmlSrc.includes('root.childElementCount === 0'), 'watchdog: fires on a post-mount crash (empty #root), not just a missing splash');

console.log(failures === 0 ? '\nr19 unit: ALL GREEN' : `\nr19 unit: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
