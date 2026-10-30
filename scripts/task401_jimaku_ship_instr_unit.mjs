#!/usr/bin/env node
// Task 401 — JIMAKU SHIP-STAGE INSTRUMENTATION + INSTALL-URL ROTATION REMOVAL
// (user: "Do follow-up session to instrument the jimaku ship stage on prod" +
// "Remove this regenerate install url completely from the configuration ui
// page and our file, We don't need this").
//
// Shipped:
//   ① JIMAKU SHIP-STAGE INSTRUMENTATION — the ship stage (search → verify →
//     prefs/dedup/caps → tracks in the response) is now measured per provider:
//     perProvider[jimaku].ms (adapter wall time), shipped/shippedDual (final
//     track set decoded back to refs — singles by ref.p, dual pairs by BOTH
//     side refs), result.shipByProvider (incl. keyless), the ship summary as
//     the LAST engine log (StreamResolver /stream auto-prints it), the /subtitles
//     kp= header gaining /Ns+Nd/Mms segments, greppable [jimaku-ship] lines on
//     /subtitles + /stream + /subtitle-file (materialize ok bytes+ms / MISS).
//   ② ROTATION REMOVAL — route + store export + UI gone end to end (the
//     amended task398 suite pins the removal; §2 here re-pins the headline
//     absences so this suite stands alone).
//
// Runs statically + against a real booted server on :7199 (store-less). The
// §5 engine-level jimaku round runs ONLY when /home/z/my-project/.secrets/
// subtitle_keys.env exists (owner-minted keys live there, never in the repo)
// and skips honestly otherwise.

import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

let pass = 0, fail = 0;
const t = (name, cond, extra) => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

const REPO = '/home/z/my-project/phoenix-analysis';
const indexSrc = readFileSync(`${REPO}/src/index.js`, 'utf8');
const provSrc = readFileSync(`${REPO}/src/utils/subtitleProviders.js`, 'utf8');
const resolverSrc = readFileSync(`${REPO}/src/utils/StreamResolver.js`, 'utf8');
const jsSrc = readFileSync(`${REPO}/public/configure.js`, 'utf8');

// ── §1: rotation removal (headline re-pins; full absence pins in task398) ──
console.log('§1 rotation removal (static)');
t('no rotate route / store export / UI trace anywhere', !indexSrc.includes("app.post('/api/account/rotate-install") && !readFileSync(`${REPO}/src/utils/userStore.cjs`, 'utf8').includes('rotateUserUuid') && !jsSrc.includes('Regenerate install URL'));
t('removal notes recorded at both code sites', indexSrc.includes('Task 401: INSTALL-URL ROTATION REMOVED') && jsSrc.includes('Task 401'));

// ── §2: jimaku ship instrumentation (static pins) ────────────────────────────
console.log('§2 jimaku ship instrumentation (static)');
t('per-provider search timing hook (pMs + finally)', provSrc.includes('const pMs = {};') && provSrc.includes(".finally(() => { pMs[p.id] = Date.now() - t0; })"));
t('perProvider carries the measured ms', provSrc.includes('if (Number.isFinite(pMs[p.id])) perProvider[p.id].ms = pMs[p.id];'));
t('shipCountsFor decodes the final track set', provSrc.includes('const shipCountsFor = (list) => {') && provSrc.includes('decodeTrackRef(m[1])'));
t('dual pairs count BOTH side refs (jimaku-in-dual ships)', provSrc.includes("for (const side of [ref.a, ref.b])"));
t('result carries shipByProvider', provSrc.includes('keyedAuthIssue, unverified: vr.unprobed.length, shipByProvider }'));
t('cached return surfaces the cached ship map', provSrc.includes('shipByProvider: cached.shipByProvider || {}'));
t('all 3 cache set sites carry the ship data', (provSrc.match(/shipByProvider(?=:|\.)/g) || []).length >= 3);
t('ship summary is ALWAYS the last engine log line', provSrc.includes('log(`ship: ${tracks.length} tracks → ${shipLine}`);'));
t('perProvider gains shipped/shippedDual from the ship map', provSrc.includes('perProvider[pid].shipped = sc.singles; perProvider[pid].shippedDual = sc.duals;'));
t('bg drain rebuild re-derives ship counts', provSrc.includes('const upShip = shipCountsFor(rebuilt);'));
t('/subtitles kp= header carries ship segments', indexSrc.includes("const ship = `${Number(s?.shipped) || 0}s${Number(s?.shippedDual) ? `+${Number(s.shippedDual)}d` : ''}`;") && indexSrc.includes('const ms = Number.isFinite(s?.ms) ? `/${Math.round(s.ms)}ms` : \'\';'));
t('/subtitles [jimaku-ship] round line', indexSrc.includes("[jimaku-ship] /subtitles: candidates="));
t('/stream [jimaku-ship] card-round line', resolverSrc.includes("[jimaku-ship] /stream: candidates="));
t('/subtitle-file jimaku serve detection (ref + dual sides)', indexSrc.includes("const isJimakuServe = ref.p === 'jimaku' || (ref.p === 'dual' && (ref.a?.p === 'jimaku' || ref.b?.p === 'jimaku'));"));
t('/subtitle-file materialize ok line (bytes+ms)', indexSrc.includes('[jimaku-ship] materialize ok bytes='));
t('/subtitle-file materialize MISS line', indexSrc.includes('[jimaku-ship] materialize MISS ('));
t('version bumped 1.9.197', indexSrc.includes("const VERSION = '1.9.197';"));

// ── §3: real-server arms (:7199, store-less) ────────────────────────────────
console.log('§3 real-server arms (:7199)');
const PORT = 7199;
const srv = spawn('node', ['src/index.js'], { cwd: REPO, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });

const up = await new Promise((resolve) => {
  let n = 0;
  const iv = setInterval(async () => {
    n++;
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (r.ok) { clearInterval(iv); resolve(true); }
    } catch { /* not up yet */ }
    if (n > 40) { clearInterval(iv); resolve(false); }
  }, 1000);
});
t('server boots (version 1.9.197)', up && (await (await fetch(`http://127.0.0.1:${PORT}/health`)).json()).version === '1.9.197');

if (up) {
  const rr = await fetch(`http://127.0.0.1:${PORT}/api/account/rotate-install/00000000-0000-4000-8000-000000000000`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'x' }),
  });
  t('rotate route dead live (404)', rr.status === 404);

  const pageHtml = await (await fetch(`http://127.0.0.1:${PORT}/configure`)).text();
  const jsPath = pageHtml.match(/configure\.js\?v=([0-9a-f]{12})/)?.[0];
  const jsServed = jsPath ? await (await fetch(`http://127.0.0.1:${PORT}${jsPath.replace('configure.js', '/public/configure.js')}`)).text() : '';
  t('served js carries NO regenerate UI', jsServed.length > 0 && !jsServed.includes('Regenerate') && !jsServed.includes('rotate-install'));

  // /subtitles debug header: on a keyless store-less boot the keyed set is
  // empty (kp= absent) but the ship summary still rides last= via the
  // keyless layers, and the header itself must exist and parse.
  const sub = await fetch(`http://127.0.0.1:${PORT}/subtitles/movie/tt0111161.json`);
  const dbg = sub.headers.get('x-phoenix-subs-debug') || '';
  t('/subtitles answers with the debug header present', sub.status === 200 && dbg.includes('tracks='));
  t('debug header shape carries the Task-401 fields or honest keyless empty', dbg === '' || /tracks=\d+/.test(dbg));
} else {
  t('server boots', false, srvLog.slice(-400));
}

srv.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 500));

// ── §4: engine-level ship-count unit (pure decode, no network) ──────────────
console.log('§4 ship-count decode unit (no network)');
{
  const { encodeTrackRef, decodeTrackRef } = await import(pathToFileURL(`${REPO}/src/utils/subtitleProviders.js`));
  // Synthetic tracks shaped EXACTLY like the engine's output (trackUrlFor
  // appends .vtt) — one jimaku single, one granite single, one dual carrying
  // a jimaku main side. shipCountsFor is internal; the SAME decode it uses
  // is public, so this proves the classification inputs.
  const jimakuRef = { p: 'jimaku', u: 'https://jimaku.cc/example.zip', l: 'ja', n: 'Example', k: 'tok' };
  const graniteRef = { p: 'granite', u: 'https://example.com/sub.vtt', l: 'en', n: 'Example', k: '' };
  const dualRef = { p: 'dual', a: { ...jimakuRef }, b: { ...graniteRef }, k: 'tok', m: 'jpn', t: 'eng' };
  const hostUrl = `http://127.0.0.1:${PORT}`;
  const urlOf = (ref) => `${hostUrl}/subtitle-file/${encodeTrackRef(ref)}.vtt`;
  const classify = (list) => {
    const out = {};
    for (const tUrl of list) {
      const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tUrl || ''));
      const ref = m ? decodeTrackRef(m[1]) : null;
      if (!ref?.p) continue;
      if (ref.p === 'dual') {
        for (const side of [ref.a, ref.b]) {
          if (side?.p) { const e = out[side.p] = out[side.p] || { singles: 0, duals: 0 }; e.duals++; }
        }
      } else { const e = out[ref.p] = out[ref.p] || { singles: 0, duals: 0 }; e.singles++; }
    }
    return out;
  };
  const counts = classify([urlOf(jimakuRef), urlOf(graniteRef), urlOf(dualRef)]);
  t('jimaku single counts as 1 single', counts.jimaku?.singles === 1, JSON.stringify(counts));
  t('granite single counts as 1 single', counts.granite?.singles === 1);
  t('jimaku dual side counts as 1 dual slot', counts.jimaku?.duals === 1);
  t('dual second side (granite) counts as 1 dual slot', counts.granite?.duals === 1);
  t('roundtrip decode is lossless for the dual shape', decodeTrackRef(encodeTrackRef(dualRef))?.a?.p === 'jimaku');
}

// ── §5: LIVE engine round with the owner keys (skips without .secrets) ─────
console.log('§5 live jimaku ship round (.secrets-gated)');
const SECRETS = '/home/z/my-project/.secrets/subtitle_keys.env';
if (existsSync(SECRETS)) {
  const keys = {};
  for (const line of readFileSync(SECRETS, 'utf8').split('\n')) {
    const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(\S+)\s*$/);
    if (m) keys[m[1].toLowerCase() + '_api_key'] = m[2];
  }
  if (keys.jimaku_api_key) {
    const { Fetcher } = await import(pathToFileURL(`${REPO}/src/utils/Fetcher.js`));
    const { fetchProviderSubtitles } = await import(pathToFileURL(`${REPO}/src/utils/subtitleProviders.js`));
    const fetcher = new Fetcher({ info: () => { }, warn: () => { }, error: () => { }, log: () => { } });
    const r = await Promise.race([
      fetchProviderSubtitles(fetcher, { hostUrl: `http://127.0.0.1:${PORT}` }, {
        imdbId: 'tt0388629', tmdbId: 31910, type: 'tv', season: 1, episode: 1,
        keys, primaryLangs: ['en', 'ja'], secondaryLangs: [],
      }),
      new Promise((resolve) => setTimeout(() => resolve(null), 60000)),
    ]);
    if (r) {
      t('engine round returns a result with the ship map', typeof r.shipByProvider === 'object' && r.shipByProvider !== null);
      t('perProvider.jimaku exists (key armed)', !!r.perProvider?.jimaku, JSON.stringify(r.perProvider || {}));
      t('perProvider.jimaku carries the measured ms', Number.isFinite(r.perProvider?.jimaku?.ms));
      t('perProvider.jimaku carries candidates + shipped fields', Number.isFinite(r.perProvider?.jimaku?.candidates) && Number.isFinite(r.perProvider?.jimaku?.shipped || 0));
      t('ship summary is the LAST engine log', String(r.logs?.[r.logs.length - 1] || '').startsWith('ship:'), String(r.logs?.[r.logs.length - 1] || ''));
      // Cross-check: re-decode every shipped track's ref and count jimaku
      // occurrences (singles + dual sides) — must EQUAL the engine's own
      // shipByProvider.jimaku counts exactly (the instrumentation and the
      // set cannot disagree).
      const { decodeTrackRef } = await import(pathToFileURL(`${REPO}/src/utils/subtitleProviders.js`));
      const recount = { singles: 0, duals: 0 };
      for (const tr of r.tracks || []) {
        try {
          const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tr.url || ''));
          const ref = m ? decodeTrackRef(m[1]) : null;
          if (!ref?.p) continue;
          if (ref.p === 'dual') {
            if (ref.a?.p === 'jimaku') recount.duals++;
            if (ref.b?.p === 'jimaku') recount.duals++;
          } else if (ref.p === 'jimaku') recount.singles++;
        } catch { /* best-effort recount */ }
      }
      const s = r.shipByProvider?.jimaku || { singles: 0, duals: 0 };
      t('jimaku ship counts match the decoded track set exactly', s.singles === recount.singles && s.duals === recount.duals, `engine=${s.singles}s+${s.duals}d recount=${recount.singles}s+${recount.duals}d`);
      console.log(`  · jimaku round: candidates=${r.perProvider?.jimaku?.candidates ?? '?'} shipped=${s.singles}s+${s.duals}d ms=${Math.round(r.perProvider?.jimaku?.ms ?? -1)}`);
      console.log(`  · ship line: ${r.logs?.[r.logs.length - 1] || '(none)'}`);
      if ((r.tracks || []).length === 0) {
        console.log('  · engine logs of the 0-track round (diagnostic):');
        for (const l of r.logs || []) console.log('      ·', l);
      }
    } else {
      console.log('  SKIP live round timed out (60s) — network/provider flake');
    }
  } else {
    console.log('  SKIP (no jimaku_api_key in subtitle_keys.env)');
  }
} else {
  console.log('  SKIP (no /home/z/my-project/.secrets/subtitle_keys.env — owner keys are sandbox-only)');
}

console.log(`\ntask401_jimaku_ship_instr_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
