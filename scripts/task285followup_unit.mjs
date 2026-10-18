// Task 285-followup unit suite (user 2026-10-15):
//   1. subtitle capability tokens — k is HMAC(sid), never the sid, stable
//      per install, resolves vault keys via tok→sid, legacy raw-sid refs
//      still materialize.
//   2. card subtitle labels — every card entry ships a human `label` (never
//      http-prefixed) + ISO-ish `lang`; the img_5161 picker-blob class is
//      structurally impossible on new cards.
//   3. sweep pool mechanics — ANIME_PROBES rotation rebuilt with measured
//      deliveries; probeSource honors the per-call timeoutMs cap.
import {
  installTokenForSid, rememberSubKeys, resolveKeysForRef,
  encodeTrackRef, decodeTrackRef,
} from '../src/utils/subtitleProviders.js';
import { mergeCardSubs } from '../src/utils/StreamResolver.js';
import { probeSource, summarizeHistory } from '../src/utils/SourceMonitor.js';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
};

console.log('── 1. install capability tokens ──');
const sid = 'ua75ec923302e4c7e9342c6db5c18cd1c';
const tok = installTokenForSid(sid);
check('token is 32 chars of [A-Za-z0-9]', /^[A-Za-z0-9]{32}$/.test(tok), tok);
check('token is NOT the sid (non-reversible shape)', tok !== sid && !tok.startsWith('u'));
check('token deterministic (stable across calls)', installTokenForSid(sid) === tok);
check('different sid → different token', installTokenForSid('another-install') !== tok);
check('empty sid → empty token', installTokenForSid('') === '');
check('no base64url -/_ chars (URL-safe in filename)', !/[-_]/.test(tok));
// tok→sid resolution: seed vault + token map, resolve via ref with tok k.
rememberSubKeys(sid, { subsource_api_key: 'K1' });
const tokKeys = resolveKeysForRef({ p: 'subsource', sid: '10252404', l: 'en', k: tok }, () => null);
check('tok ref resolves vault keys via tok→sid map', tokKeys?.subsource_api_key === 'K1', JSON.stringify(tokKeys));
// legacy ref still works: k = raw sid
const legacyKeys = resolveKeysForRef({ p: 'subsource', sid: '10252404', l: 'en', k: sid }, () => null);
check('legacy raw-sid ref still resolves keys (cached cards survive)', legacyKeys?.subsource_api_key === 'K1');
// store fallback path
const storeKeys = resolveKeysForRef({ p: 'subsource', k: installTokenForSid('store-install') }, (k) => (k === installTokenForSid('store-install') ? {} : null));
check('store miss → empty keys object (honest)', storeKeys && Object.keys(storeKeys).length === 0);
rememberSubKeys('store-install', { subdl_api_key: 'K2' });
const storeKeys2 = resolveKeysForRef({ p: 'subdl', k: installTokenForSid('store-install') }, () => null);
check('vault hit for second install', storeKeys2?.subdl_api_key === 'K2');

console.log('── 2. card subtitle labels (img_5161 blob fix) ──');
const ctx = {};
// provider tracks (engine shape): lang=code, label=human text
const provider = [
  { id: 'phoenix-1', url: 'https://addon/subtitle-file/AAA.vtt', lang: 'en', langName: 'English', label: 'English · 720p web (SubSource)', dual: false },
  { id: 'phoenix-2', url: 'https://addon/subtitle-file/BBB.vtt', lang: 'en+tr', langName: 'English + Turkish', label: 'Dual (ENG+TUR) - English + Turkish', dual: true },
];
const own = [
  { url: 'https://addon/proxy?u=cc.vtt', label: 'English [CC]', lang: 'en', default: true },
  { url: 'https://addon/proxy?u=dd.vtt' }, // no label/lang at all (worst case)
  // anime-source free-text lang (measured on prod: "Chinese - Hong-Kong")
  { url: 'https://addon/proxy?u=ee.vtt', id: 'hk-1', lang: 'Chinese - Hong-Kong' },
];
const merged = mergeCardSubs(own, provider, ctx);
check('all 5 entries shipped', merged.length === 5, `got ${merged.length}`);
const p1 = merged.find((t) => t.url.includes('AAA'));
const p2 = merged.find((t) => t.url.includes('BBB'));
const o1 = merged.find((t) => t.url.includes('cc.vtt'));
const o2 = merged.find((t) => t.url.includes('dd.vtt'));
const o3 = merged.find((t) => t.url.includes('ee.vtt'));
check('provider single: label = human text', p1?.label === 'English · 720p web (SubSource)', JSON.stringify(p1));
check('provider single: lang = code', p1?.lang === 'en');
check('provider dual: label = repo format', p2?.label === 'Dual (ENG+TUR) - English + Turkish');
check('provider dual: lang = pair code', p2?.lang === 'en+tr');
check('own track: label preserved, extra fields kept (default:true)', o1?.label === 'English [CC]' && o1?.default === true, JSON.stringify(o1));
check('worst-case own track: no http ever in label', o2 && (!o2.label || !/^https?:/i.test(o2.label)) && (!o2.lang || !/^https?:/i.test(o2.lang)), JSON.stringify(o2));
check('free-text lang track: label derived from lang text', o3?.label === 'Chinese - Hong-Kong' && o3?.lang === 'Chinese - Hong-Kong', JSON.stringify(o3));
check('no entry label is a URL (blob class impossible)', merged.every((t) => !t.label || !/^https?:/i.test(t.label)));
check('every entry has a url string', merged.every((t) => typeof t.url === 'string' && t.url));
// dedupe: same url twice → one
const dup = mergeCardSubs([], [...provider, provider[0]], ctx);
check('dedupe by lang|url still holds', dup.length === 2, `got ${dup.length}`);
// 48 cap
const flood = Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, url: `https://addon/s${i}.vtt`, lang: 'en', langName: 'English', label: `E${i}` }));
check('48 cap intact', mergeCardSubs([], flood, ctx).length === 48);

console.log('── 2b. token-decode fallback (img_5162 r3 — url-only subtitle-file tracks) ──');
// Real ref payloads, encoded exactly as the engine ships them.
const singleRef = encodeTrackRef({ p: 'subsource', sid: '10252404504', l: 'en', k: 'tok' });
const dualRef = encodeTrackRef({ p: 'dual', a: { p: 'subsource', l: 'en' }, b: { p: 'subsource', l: 'es' }, m: 'eng', t: 'spa' });
const tokenMerged = mergeCardSubs([
  { url: `https://addon/subtitle-file/${singleRef}.vtt` },          // url-only single
  { url: `https://addon/subtitle-file/${dualRef}.vtt` },            // url-only dual
  { url: 'https://cdn.example.org/subs/movie.en.srt' },             // foreign url-only (unchanged shape)
  { url: `https://addon/subtitle-file/not-a-valid-ref.vtt` },       // undecodable token (fail-open)
], [], ctx);
const tSingle = tokenMerged[0];
const tDual = tokenMerged[1];
const tForeign = tokenMerged[2];
const tBad = tokenMerged[3];
check('url-only single: lang decoded from ref payload', tSingle?.lang === 'en', JSON.stringify(tSingle));
check('url-only single: label = canonical language name', tSingle?.label === 'English', JSON.stringify(tSingle));
check('url-only dual: lang = pair code', tDual?.lang === 'en+es', JSON.stringify(tDual));
check('url-only dual: label = Dual (English + Spanish)', tDual?.label === 'Dual (English + Spanish)', JSON.stringify(tDual));
check('foreign url-only track: filename-derived label (later-task behavior — labels help players; never a URL, no crash)', tForeign && tForeign.label === 'movie en' && !tForeign.lang && !/^https?:/i.test(tForeign.label), JSON.stringify(tForeign));
check('undecodable token: fail-open (no crash; filename-derived label, never a URL)', tBad && tBad.label === 'not a valid ref' && !/^https?:/i.test(tBad.label), JSON.stringify(tBad));
check('no token-derived label is a URL', tokenMerged.every((t) => !t.label || !/^https?:/i.test(t.label)));
// metadata-bearing tracks must keep their own label (token decode never overrides)
const metaMerged = mergeCardSubs([{ url: `https://addon/subtitle-file/${singleRef}.vtt`, label: 'English · 720p (SubSource)', lang: 'en' }], [], ctx);
check('metadata tracks keep their label (decode is fallback only)', metaMerged[0]?.label === 'English · 720p (SubSource)', JSON.stringify(metaMerged[0]));

console.log('── 3. monitor probes & pool config ──');
// probeSource with a fake source that hangs → the per-call timeout cap
const hangSource = {
  id: 'hang', label: 'Hang',
  handleInternal: () => new Promise(() => {}),
};
const t0 = Date.now();
const ok = await probeSource(hangSource, { raw: 'tt1375666', label: 'Inception', type: 'movie' }, { timeoutMs: 800 });
const dt = Date.now() - t0;
check('probeSource honors custom timeoutMs (hang → down at ~800ms)', ok === false && dt >= 700 && dt < 1600, `${dt}ms`);
// fast-success probe records up + streams
const goodSource = { id: 'good', label: 'Good', handleInternal: async () => [{ url: 'x' }, { url: 'y' }] };
const ok2 = await probeSource(goodSource, { raw: 'tt1375666', label: 'Inception', type: 'movie' }, { timeoutMs: 2000 });
check('probeSource success → true', ok2 === true);
// summarizeHistory sanity (used by /api/status payload)
const s = summarizeHistory([{ v: 'up', at: 'a' }, { v: 'down', at: 'b' }, { v: 'up', at: 'c' }]);
check('summarizeHistory uptime 66.7 / flips 2', s.uptimePct === 66.7 && s.flips === 2, JSON.stringify(s));

console.log(`\ntask285followup_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
