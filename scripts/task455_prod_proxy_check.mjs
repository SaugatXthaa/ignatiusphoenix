// Task 455 — FINAL PRODUCTION PROXY SPOT-CHECK (v3). Live-run lessons baked in:
//   • the /debug/source probe returns the RAW relay by design (the /proxy wrap
//     happens on the /stream serving path) → the chain rungs construct their
//     wrap from the probe's fresh relay (identical /proxy?url=…&forceHls=1
//     shape the user-path cards carry — both shapes verified live);
//   • upstream is measurably FLAPPY (S1E2 5 cards @6.7s vs S1E3 0 cards @44.9s
//     minutes later) → resolve attempts retry across cache keys (safe: failed
//     searches are never cached, honest-zero only);
//   • chain rungs run at a SETTLED moment (before any /stream round — the two
//     live 75s hangs both immediately followed 50-60s /stream rounds on the
//     0.1-CPU Render free instance, the documented background-tail contention
//     class; /proxy alone measures 0.5s);
//   • every fetch is caught — aborts are honest FAILs, never crashes.
//
//   [1] manifest version === 1.9.256 (deploy parity)
//   [2] /debug/source/nekowatch (retry ×4 across fresh S1E-keys) → ≥1 card
//   [3] constructed wrap → master 200, EVERY child (lines + URI="…" incl
//       EXT-X-MEDIA) rewritten to OUR /proxy
//   [4] variant → 200 + segments rewritten; segment → MPEG-TS 0x47 @0+@188
//   [5] REAL user path /stream/series/tt0388629:1:1.json (Stremio UA) →
//       nekowatch cards within ≤2 rounds + /proxy-wrapped url shape
//   [6] subtitle track via /proxy?…&subsan=1 → 200 WEBVTT (SKIP honest)
//
// Exit 0 only if every non-SKIP rung passes. Usage:
//   node scripts/task455_prod_proxy_check.mjs [base]

const BASE = (process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com').replace(/\/+$/, '');
const STREMIO_UA = 'Stremio/1.0 (Nuvio addon production spot-check)';
let fails = 0;
const t0 = Date.now();
const t = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

function ok(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) fails++;
  return cond;
}
async function get(url, { timeoutMs = 25000, headers = {}, maxBytes = 0 } = {}) {
  if (!url) throw new Error('no url');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ac.signal, redirect: 'follow' });
    let body;
    if (maxBytes > 0) {
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0;
      while (got < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
      }
      await reader.cancel().catch(() => {});
      body = Buffer.concat(chunks);
    } else {
      body = Buffer.from(await res.arrayBuffer());
    }
    return { status: res.status, headers: res.headers, body };
  } finally {
    clearTimeout(timer);
  }
}

// [1] manifest deploy parity
const mres = await get(`${BASE}/manifest.json`, { timeoutMs: 30000 });
let mver = '';
try { mver = JSON.parse(mres.body.toString('utf8')).version || ''; } catch { /* below */ }
ok('[1] manifest version 1.9.252 deployed', mres.status === 200 && mver === '1.9.256',
  `status=${mres.status} version=${mver || '(unparsed)'}`);

// [2] direct source probe with honest-retry across fresh cache keys
let raw = null;
let rawRef = '';
let rawKind = '?';
let probeCards = 0;
for (const ep of [4, 5, 6, 7]) {
  const dT = Date.now();
  try {
    const dres = await get(`${BASE}/debug/source/nekowatch?type=series&id=${encodeURIComponent(`tmdb:37854:1:${ep}`)}`,
      { timeoutMs: 90000 });
    const dbg = JSON.parse(dres.body.toString('utf8'));
    probeCards = (dbg.results || []).length;
    console.log(`      probe S1E${ep}: cards=${probeCards} in ${((Date.now() - dT) / 1000).toFixed(1)}s`);
    for (const l of (dbg.logs || []).slice(0, 5)) console.log(`        log: ${String(l).slice(0, 120)}`);
    if (probeCards > 0) {
      // Task 459: prefer the HLS-kind card for the chain rungs — the file-kind
      // (arigato/animegg) relay has its OWN datacenter-egress flap class at
      // the animegg CDN (measured: 206 x3 from sandbox, 403/hang from Render)
      // which is INDEPENDENT of the nekowatch sig binding; the byte-proof
      // must ride the class users actually play (user-path cards are HLS).
      const hls = (dbg.results || []).find((r) => String(r.format || '') === 'hls') || dbg.results[0];
      raw = hls.url;
      // Task 459: the REAL card wrap carries neko=<slug|id|audio|ep> (the
      // self-heal context) — build the gate's wrap in the EXACT card shape,
      // or rung [3] would test a shape no user ever receives.
      rawRef = String(((hls.meta || {}).nuvioNekoRef) || '');
      rawKind = String(hls.format || '?');
      break;
    }
  } catch (e) {
    console.log(`      probe S1E${ep}: FAILED (${e?.name || e}) after ${((Date.now() - dT) / 1000).toFixed(1)}s`);
  }
}
ok('[2] /debug/source/nekowatch probe (source alive on Render)', !!raw,
  probeCards > 0 ? `fresh relay secured (${probeCards} cards${rawRef ? `, ref=${rawRef}` : ', NO ref'})` : '0 cards across 4 fresh resolves');

// [3]+[4] chain at the SETTLED moment: constructed wrap → master → variant → segment
let masterText = null;
if (raw) {
  const wrapped = `${BASE}/proxy?url=${encodeURIComponent(raw)}&forceHls=1${rawRef ? `&neko=${encodeURIComponent(rawRef)}` : ''}`;
  const mT = Date.now();
  let master = null;
  try {
    master = await get(wrapped, { timeoutMs: 150000 });
  } catch (e) {
    ok('[3] /proxy master 200 + EXTM3U', false, `fetch failed after ${((Date.now() - mT) / 1000).toFixed(1)}s (${e?.name || e})`);
  }
  if (master) {
    masterText = master.body.toString('utf8');
    const masterLines = masterText.split('\n').map((l) => l.trim()).filter(Boolean);
    const childLines = masterLines.filter((l) => !l.startsWith('#'));
    const uriAttrs = [];
    for (const l of masterLines) {
      if (l.startsWith('#') && /URI="/.test(l)) {
        for (const mm of l.matchAll(/URI="([^"]+)"/g)) uriAttrs.push(mm[1]);
      }
    }
    const allChildren = [...childLines, ...uriAttrs];
    const kidsRewritten = allChildren.length > 0
      && allChildren.every((u) => u.startsWith(`${BASE}/proxy?url=`));
    const resRows = [...masterText.matchAll(/RESOLUTION=(\d+x\d+)/g)].map((m) => m[1]);
    ok('[3] /proxy master 200 + EXTM3U', master.status === 200 && masterText.includes('#EXTM3U'),
      `status=${master.status} ct=${master.headers.get('content-type') || '?'} in ${((Date.now() - mT) / 1000).toFixed(1)}s`);
    ok('[3b] EVERY child rewritten to OUR /proxy (incl EXT-X-MEDIA URIs)', kidsRewritten,
      `children=${allChildren.length} variant-lines=${childLines.length} uri-attrs=${uriAttrs.length}`);
    ok('[3c] multi-audio EXT-X-MEDIA rows present', masterLines.some((l) => l.startsWith('#EXT-X-MEDIA')),
      `resolutions=${resRows.join(',') || '(none declared)'}`);

    // [3d] Task 459 — the DETERMINISTIC self-heal proof on Render: tamper the
    // inner signature (guaranteed 403 invalid_hls_signature regardless of
    // connection warmth — the churn-equivalent) + the card ref → the branch
    // must re-mint a fresh tree on the CURRENT pinned connection and serve a
    // rewritten 200 master. This is the rung that proves the egress-IP
    // binding is defeated for REAL user traffic, not just warm connections.
    if (rawRef) {
      const tInner = new URL(raw);
      const innerU = new URL(tInner.searchParams.get('url'));
      const innerQ = innerU.searchParams;
      innerQ.set('sig', (innerQ.get('sig') || 'x').slice(0, -4) + 'XXXX');
      tInner.searchParams.set('url', innerU.href);
      const tampered = `${BASE}/proxy?url=${encodeURIComponent(tInner.href)}&forceHls=1&neko=${encodeURIComponent(rawRef)}`;
      const hT = Date.now();
      let healed = null;
      try { healed = await get(tampered, { timeoutMs: 150000 }); }
      catch (e) { ok('[3d] tampered-sig self-heal serves a fresh 200 tree', false, `fetch failed (${e?.name || e})`); }
      if (healed) {
        const hText = healed.body.toString('utf8');
        const hLines = hText.split('\n').map((l) => l.trim()).filter(Boolean);
        const hKids = hLines.filter((l) => !l.startsWith('#'));
        ok('[3d] tampered-sig self-heal serves a fresh 200 tree', healed.status === 200 && hText.includes('#EXTM3U') && hKids.length > 0,
          `status=${healed.status} children=${hKids.length} in ${((Date.now() - hT) / 1000).toFixed(1)}s`);
      }
    } else {
      console.log('SKIP  [3d] tampered-sig self-heal — probe card carried no neko ref');
    }
    if (!kidsRewritten) console.log('      sample children:', allChildren.slice(0, 3).map((u) => u.slice(0, 110)));

    // variant + segment
    const variantUrl = childLines.find((u) => u.startsWith(`${BASE}/proxy?url=`));
    let segUrl = null;
    let vTextOuter = '';
    if (variantUrl) {
      const vT = Date.now();
      let variant = null;
      try { variant = await get(variantUrl, { timeoutMs: 120000 }); }
      catch (e) { ok('[4] variant child 200 + segments rewritten', false, `fetch failed (${e?.name || e})`); }
      if (variant) {
        const vText = variant.body.toString('utf8');
        vTextOuter = vText;
        const vLines = vText.split('\n').map((l) => l.trim()).filter(Boolean);
        const segLines = vLines.filter((l) => !l.startsWith('#'));
        const segsOk = segLines.length > 0 && segLines.every((u) => u.startsWith(`${BASE}/proxy?url=`));
        ok('[4] variant child 200 + segments rewritten', variant.status === 200
          && vText.includes('#EXTM3U') && segsOk,
          `status=${variant.status} segs=${segLines.length} in ${((Date.now() - vT) / 1000).toFixed(1)}s`);
        segUrl = segLines[0] || null;
      }
    } else {
      ok('[4] variant child 200 + segments rewritten', false, 'no variant child line found');
    }
    if (segUrl) {
      const sT = Date.now();
      let seg = null;
      try {
        seg = await get(segUrl, { timeoutMs: 60000, maxBytes: 4096, headers: { Range: 'bytes=0-4095' } });
      } catch (e) { ok('[4b] segment bytes = MPEG-TS (0x47 @0 + @188)', false, `fetch failed (${e?.name || e})`); }
      if (seg) {
        const b = seg.body;
        // Task 459 re-measure: the konbanwa (flixcloud) variant declares
        // #EXT-X-KEY:METHOD=AES-128 — segments are CIPHERTEXT, so raw 0x47
        // sync CANNOT appear (locally AND on production, measured). The
        // honest byte-proof is: fetch the 16B key THROUGH OUR wrapped proxy
        // (the URI already rides our /proxy), AES-128-CBC decrypt with the
        // playlist IV, and check TS sync on the PLAINTEXT. Clear-key variants
        // keep the legacy raw-sync assertion.
        const keyLine = (vTextOuter || '').split('\n').find((l) => l.includes('#EXT-X-KEY:METHOD=AES-128'));
        const km = keyLine && /URI="([^"]+)"/.exec(keyLine);
        const ivm = keyLine && /IV=0x([0-9a-fA-F]+)/.exec(keyLine);
        let tsSync = b.length >= 189 && b[0] === 0x47 && b[188] === 0x47;
        let detail = `status=${seg.status} ct=${seg.headers.get('content-type') || '?'} bytes=${b.length} in ${((Date.now() - sT) / 1000).toFixed(1)}s`;
        if (!tsSync && km) {
          try {
            const crypto = await import('node:crypto');
            const k16 = (await get(km[1], { timeoutMs: 30000 })).body;
            let iv;
            if (ivm) { const hex = ivm[1].padStart(32, '0'); iv = Buffer.from(hex, 'hex'); }
            else { iv = Buffer.alloc(16); }
            const dc = crypto.createDecipheriv('aes-128-cbc', k16, iv);
            dc.setAutoPadding(false);
            const plain = Buffer.concat([dc.update(b.subarray(0, b.length - (b.length % 16)))]);
            tsSync = plain.length >= 189 && plain[0] === 0x47 && plain[188] === 0x47;
            detail += ` | AES-128 variant → decrypted: 0x47@0=${plain[0] === 0x47} 0x47@188=${plain.length > 188 ? plain[188] === 0x47 : false}`;
          } catch (e) {
            detail += ` | decrypt proof failed: ${e?.message || e}`;
          }
        }
        ok('[4b] segment bytes = MPEG-TS (0x47 @0 + @188)', (seg.status === 200 || seg.status === 206) && tsSync, detail);
      }
    } else {
      ok('[4b] segment bytes = MPEG-TS (0x47 @0 + @188)', false, 'no segment line found');
    }
  }
} else {
  ok('[3] /proxy master 200 + EXTM3U', false, 'no relay — chain skipped');
  ok('[3b] EVERY child rewritten to OUR /proxy (incl EXT-X-MEDIA URIs)', false, 'no relay');
  ok('[3c] multi-audio EXT-X-MEDIA rows present', false, 'no relay');
  ok('[4] variant child 200 + segments rewritten', false, 'no relay');
  ok('[4b] segment bytes = MPEG-TS (0x47 @0 + @188)', false, 'no relay');
}

// [5] REAL user path (last — converge posture; the wrapped-card SHAPE is the rung)
const streamUrl = `${BASE}/stream/series/${encodeURIComponent('tt0388629:1:1')}.json`;
let userNeko = [];
for (let round = 1; round <= 2 && !userNeko.length; round++) {
  const rT = Date.now();
  try {
    const sres = await get(streamUrl, { timeoutMs: 100000, headers: { 'User-Agent': STREMIO_UA } });
    const streams = (JSON.parse(sres.body.toString('utf8')).streams) || [];
    userNeko = streams.filter((s) => ((s.meta || {}).sourceId === 'nekowatch')
      || String(s.title || '').includes('NekoWatch'));
    console.log(`      user round ${round}: status=${sres.status} total=${streams.length} nekowatch=${userNeko.length} in ${((Date.now() - rT) / 1000).toFixed(1)}s`);
  } catch (e) {
    console.log(`      user round ${round}: FETCH FAILED (${e?.name || e}) after ${((Date.now() - rT) / 1000).toFixed(1)}s`);
  }
}
ok('[5] user-path /stream delivers nekowatch cards', userNeko.length >= 1, `cards=${userNeko.length}`);
const wrappedUser = userNeko.filter((s) => typeof s.url === 'string'
  && s.url.startsWith(`${BASE}/proxy?`) && s.url.includes('forceHls=1'));
ok('[5b] user cards ride OUR /proxy wrap (nuvioForceHls)', userNeko.length === 0 ? false : wrappedUser.length >= 1,
  `${wrappedUser.length}/${userNeko.length} wrapped`);
for (const s of userNeko.slice(0, 3)) {
  console.log(`      user card: ${String(s.title || '').replace(/\n/g, ' | ').slice(0, 100)}`);
}

// [6] subtitle track through /proxy subsan=1 (from a user card when present)
const withSubs = wrappedUser.find((s) => Array.isArray(s.subtitles) && s.subtitles.length > 0);
if (withSubs) {
  const track = withSubs.subtitles[0];
  const subT = Date.now();
  let sub = null;
  try { sub = await get(track.url, { timeoutMs: 60000, maxBytes: 2048 }); }
  catch (e) { ok('[6] subtitle track via /proxy subsan=1', false, `fetch failed (${e?.name || e})`); }
  if (sub) {
    const subText = sub.body.toString('utf8');
    const isVtt = /^\s*(WEBVTT|RIFF)/.test(subText);
    ok('[6] subtitle track via /proxy subsan=1', sub.status === 200 && isVtt,
      `status=${sub.status} lang=${track.lang} head=${JSON.stringify(subText.slice(0, 16))} in ${((Date.now() - subT) / 1000).toFixed(1)}s`);
  }
} else {
  console.log('SKIP  [6] subtitle track — this round\'s user cards carry no tracks (live upstream state)');
}

console.log(`\nRESULT: ${fails === 0 ? 'ALL RUNGS GREEN' : `${fails} FAIL(URE)(S)`} in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${BASE}`);
process.exit(fails === 0 ? 0 : 1);
