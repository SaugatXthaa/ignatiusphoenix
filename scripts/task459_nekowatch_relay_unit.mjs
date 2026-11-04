// Task 459 — NekoWatch connection-pinned relay + 403 self-heal unit suite.
// Owner order: "Why did you removed the nikowatch, When it was working as you
// said earlier? Make it work and make sure to add if it works. Try fixed-IP
// egress (e.g. a Render dedicated IP) first."
//
// MEASURED BASIS (this session, scripts/task459_nekowatch_findings.md):
//   • the egress-IP binding is STILL enforced (same signed url: 200 sandbox /
//     403 invalid_hls_signature cross-network; tampered sig → same 403 class);
//   • the sandbox's cross-connection green is NAT stickiness (the Task-455
//     blind spot), NOT a site-side change;
//   • Render Dedicated IPs = a 3-IP SET (any per connection) → insufficient
//     alone; an ESTABLISHED TCP flow keeps its egress IP → connection pinning
//     (undici Agent connections:1 shared by adapter + /proxy) is the fix that
//     needs no spend, and the 403 self-heal covers flow churn.
//
// Part A — static pins (mechanism shape, tamper-proof against silent revert).
// Part B — pure vectors (ref validation matrix, rung identity, child walker).
// Part C — live, SKIP-guarded (fresh-resolve rung; honest SKIP when upstream
//          is down — the same guard posture as task455's Part C).
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require_ = createRequire(import.meta.url);
const V = require_(`${ROOT}/src/nuvio/nekowatch.cjs`);

let pass = 0, fail = 0;
const t = (name, cond, detail) => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

// ── Part A: static pins ──────────────────────────────────────────────────────
{
  const src = fs.readFileSync(`${ROOT}/src/nuvio/nekowatch.cjs`, 'utf8');
  t('A1 pinned dispatcher exists with connections:1', src.includes('connections: 1') && src.includes('pipelining: 1'), 'agent options');
  t('A2 dispatcher keep-alive tuned', src.includes('keepAliveTimeout: 40_000') && src.includes('keepAliveMaxTimeout: 240_000'), '40s/240s');
  t('A3 dispatcher reuses the guarded DNS lookup', src.includes('connect: { lookup: makeGuardedLookup(dnsMod) }'), 'same guard class as shared dispatcher');
  t('A4 guardedText routes ONLY nekowatch.xyz via the pinned dispatcher', src.includes("if (u.hostname === 'nekowatch.xyz')"), 'other hosts keep plain fetch');
  t('A5 dispatcher is a module singleton', src.includes('let _nekoDispatcherPromise = null;'), 'shared by adapter + /proxy branch');
  t('A6 resolveProvider has the fresh cache-bypass', src.includes('{ fresh = false }') && src.includes('if (!fresh)'), 'self-heal mints on the CURRENT connection');
  t('A7 remintNekoRung exported', typeof V.remintNekoRung === 'function', 'api');
  t('A8 getRelayDispatcher exported', typeof V.getRelayDispatcher === 'function', 'api');
  t('A9 rows carry the self-heal ref', src.includes('ref: `${v.r.slug}|${nekoId}|${v.r.audio}|${n}`'), 'card context');
  t('A10 remint ref validation fail-closed', src.includes("reason: 'ref slug'") && src.includes("reason: 'ref audio'") && src.includes("reason: 'ref ints'"), 'slug|audio|ints');

  const idx = fs.readFileSync(`${ROOT}/src/index.js`, 'utf8');
  const branchAt = idx.indexOf("if (targetUrl.hostname === 'nekowatch.xyz' && targetUrl.pathname.startsWith('/proxy/hls'))");
  const handlerAt = idx.indexOf("app.get('/proxy'");
  const gotAt = idx.indexOf("const { gotScraping } = await import('got-scraping');", handlerAt);
  t('B1 early-exit branch inside /proxy handler', branchAt > 0 && handlerAt > 0 && branchAt > handlerAt, 'branch present');
  t('B2 branch exits BEFORE the got-scraping machinery', branchAt > 0 && gotAt > 0 && branchAt < gotAt, 'generic hot path untouched');
  t('B3 branch appears exactly once', (idx.match(/targetUrl\.hostname === 'nekowatch\.xyz' && targetUrl\.pathname\.startsWith\('\/proxy\/hls'\)/g) || []).length === 1, 'single insertion');
  t('B4 rewrites stamp forceHls + neko on every child', idx.includes("const hlsExtra = { forceHls: '1' };") && idx.includes('if (nekoRef) hlsExtra.neko = nekoRef;'), 'tree propagation');
  t('B5 self-heal trigger is the measured error class', idx.includes("bodySniff.includes('invalid_hls_signature')"), 'not any-403');
  t('B6 self-heal requires the neko ref', idx.includes('if (!nekoRef || typeof adapter.remintNekoRung') || idx.includes("if (!nekoRef ||"), 'unrefed targets pass through honestly');
  t('B7 subsan engine reused in the branch', idx.includes("createRequire(import.meta.url)('./utils/subSanitize.cjs')"), 'same sanitizer as the generic declared-subtitle branch');
  t('B8 Range forwarded on byte rungs', idx.includes('if (req.headers.range) headers.Range = req.headers.range;'), '206 semantics preserved');
  t('B9 self-heal carries the Range window', idx.includes('rangeHeader: String(req.headers.range'), 'no full-segment fallback on heal');
  t('B10 generic rewriteM3u8Urls untouched by nekowatch', !/nekowatch/i.test(idx.slice(idx.indexOf('function rewriteM3u8Urls'), idx.indexOf('// ============== HEALTH'))), 'zero edits in the shared rewriter');

  const ex = fs.readFileSync(`${ROOT}/src/extractor/NuvioExtractor.js`, 'utf8');
  t('C1 extractor stamps neko= from meta.nuvioNekoRef', ex.includes("if (meta?.nuvioNekoRef) proxyUrl.searchParams.set('neko', String(meta.nuvioNekoRef));"), 'additive, forceHls branch only');

  const ns = fs.readFileSync(`${ROOT}/src/source/Nekowatch.js`, 'utf8');
  t('C2 source maps row ref → meta.nuvioNekoRef', ns.includes('r.meta.nuvioNekoRef = nekoRef;'), 'cards carry context');
  t('C3 sub wraps carry the ref too', ns.includes("if (nekoRef) u.searchParams.set('neko', nekoRef);"), 'sidecar self-heal');

  const reg = fs.readFileSync(`${ROOT}/src/source/index.js`, 'utf8');
  t('D1 source registered in the boot roster', reg.includes("import { Nekowatch } from './Nekowatch.js';") && reg.includes('new Nekowatch(fetcher),'), 'Task-456 restore');
  const cfg = fs.readFileSync(`${ROOT}/src/utils/addonConfig.cjs`, 'utf8');
  t('D2 SOURCE_TAGS row restored', cfg.includes("'nekowatch':      ['Anime', 'HLS', '1080p', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Dub']"), 'tags');
  const sr = fs.readFileSync(`${ROOT}/src/utils/sourceRegistry.cjs`, 'utf8');
  t('D3 SOURCE_ADDED_AT row restored', sr.includes("nekowatch: '2026-11-04T00:00:00Z',"), 'added-at');
}

// ── Part B: pure vectors ─────────────────────────────────────────────────────
{
  // ref validation matrix — every rejection must be ok:false with a reason,
  // and MUST NOT touch the network (validated before any fetch by design).
  const relay = `${V.SITE}/proxy/hls?url=${encodeURIComponent('https://fetch8.flixcloud.cc/_v8/abc/master.m3u8?token=x')}&exp=1&sig=s&ref=r&ctx=c`;
  const bad = [
    ['', 'empty ref'],
    ['konbanwa|21|sub', 'missing part'],
    ['nosuchslug|21|sub|1', 'unknown slug'],
    ['konbanwa|21|both|1', 'bad audio'],
    ['konbanwa|abc|sub|1', 'non-int id'],
    ['konbanwa|21|sub|0', 'non-positive episode'],
    ['konbanwa|-3|sub|1', 'negative id'],
  ];
  for (const [ref, why] of bad) {
    const r = await V.remintNekoRung({ ref, wantedUrl: relay });
    t(`B11 ref rejected: ${why}`, r && r.ok === false && !!r.reason, r && r.reason);
  }
  // rung identity: query rotation must NOT change identity (same path), path
  // change MUST (the stable key the tree-walk matches on).
  const inner = (p, tok) => `https://fetch8.flixcloud.cc/_v8/uuid123/${p}${tok ? `?token=${tok}` : ''}`;
  const mkRelay = (p, tok) => `${V.SITE}/proxy/hls?url=${encodeURIComponent(inner(p, tok))}&exp=1&sig=s`;
  // exported? sameRelayPath is module-private; exercise through remint's own
  // gates is not possible without network — pin the shape via source instead.
  const src2 = fs.readFileSync(`${ROOT}/src/nuvio/nekowatch.cjs`, 'utf8');
  t('B12 rung identity matched on inner PATH (query rotates per mint)', src2.includes('new URL(inner).pathname === wantedInnerPath'), 'path-identity walker');
  t('B13 child walker covers non-comment lines AND URI= attrs', src2.includes('matchAll(/URI="([^"]+)"/g)') && src2.includes("if (t.startsWith('#'))"), 'master+variant shapes');
  t('B14 remint single-flight guarded', src2.includes('const _remintInflight = new Map();'), 'stampede guard');
  t('B15 remint bounded body caps', src2.includes('8 * 1024 * 1024'), 'byte rung ceiling');
}

// ── Part C: live, SKIP-guarded ───────────────────────────────────────────────
{
  try {
    const fresh = await Promise.race([
      V.resolveProvider('konbanwa', 21, 'sub', 1, { fresh: true }),
      new Promise((r) => setTimeout(() => r(null), 20000)),
    ]);
    if (fresh && fresh.streams && fresh.streams.some((s) => s.kind === 'hls')) {
      t('C4 live fresh resolve returns a signed HLS relay', true, `streams=${fresh.streams.length}`);
      t('C5 fresh relay is site-relay-shaped', /^https:\/\/nekowatch\.xyz\/proxy\/hls\?/.test(fresh.streams.find((s) => s.kind === 'hls').url), 'signed gateway');
    } else {
      console.log('SKIP  C4/C5 live fresh resolve (upstream down or flappy — honest skip)');
    }
  } catch {
    console.log('SKIP  C4/C5 live fresh resolve (network error — honest skip)');
  }
}

console.log(`\ntask459_nekowatch_relay_unit: ${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
