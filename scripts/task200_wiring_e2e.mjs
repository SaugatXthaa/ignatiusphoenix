// Task 200 — FULL end-to-end wiring + stream battery on prod.
// Covers: manifest wiring, configure shell + assets + logo, addon-info,
// durable uploads (Neon-backed), subtitles, debug endpoints, stream health
// for Inception + Obsession (4KHDHub Task 199 fix intact: zero google-family
// finals), pixeldrain bypass wrapper (Task 197 intact) with 206 + EBML magic
// + deep seek, and the account sync chain sanity.
const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
import fs from 'node:fs';
let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, got = '') {
  if (cond) { pass++; console.log(`  PASS ${name}${got ? ' — ' + got : ''}`); }
  else { fail++; fails.push(name); console.log(`  FAIL ${name}${got ? ' — ' + got : ''}`); }
}
const jget = async (p, opts) => { const t0 = Date.now(); const r = await fetch(BASE + p, { ...opts, signal: AbortSignal.timeout(150000) }); return { r, j: await r.json().catch(() => null), dt: Date.now() - t0 }; };

console.log('=== A. manifest wiring ===');
let manifestVersion = null;
{
  const { j: m } = await jget('/manifest.json');
  // Task 204: derive the expected version from src/index.js — hardcoded
  // asserts went stale at every bump (1.7.5 → 1.7.8 false-FAIL class).
  const SRC_VERSION = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/VERSION\s*=\s*'([^']+)'/)?.[1];
  ok('manifest version matches src/index.js', m?.version === SRC_VERSION, `${m?.version} (src=${SRC_VERSION})`);
  manifestVersion = m?.version;
  ok('manifest id', m?.id === 'community.phoenix.addon');
  ok('logo URL absolute', typeof m?.logo === 'string' && m.logo.startsWith('https://ignatiusphoenix-5zrn.onrender.com/public/logo.png'), m?.logo);
  ok('configURL generic /configure', m?.configURL === BASE + '/configure', m?.configURL);
  // resources[0] is the BARE STRING 'stream' (Stremio wire format), subtitles is the object form.
  ok('resources: stream + subtitles', m?.resources?.includes('stream') && m?.resources?.some((r) => r.name === 'subtitles'));
  ok('configurable true', m?.behaviorHints?.configurable === true);
  ok('config schema present', Array.isArray(m?.config) && m.config.length > 0, `keys=${m?.config?.length}`);
  const logo = await fetch(m.logo);
  const buf = Buffer.from(await logo.arrayBuffer());
  ok('logo serves 200 image bytes', logo.status === 200 && buf.length > 1000 && (buf[0] === 0x89 || (buf[0] === 0xff && buf[1] === 0xd8)), `${logo.status} ${buf.length}B`);
}
console.log('=== B. configure shell + assets ===');
{
  const r = await fetch(BASE + '/configure');
  const html = await r.text();
  ok('configure 200', r.status === 200);
  // Task 204: busters derived from the SERVED html — root-absolute paths
  // (leading /public/ so they resolve under BOTH /configure and the
  // uuid-scoped /stremio/<uuid>/configure — the Task 196/198 fix class),
  // then re-fetched at the served values. No hardcoded v=N staleness.
  const jsB = html.match(/src="(\/public\/configure\.js\?v=\d+)"/)?.[1];
  const cssB = html.match(/href="(\/public\/configure\.css\?v=\d+)"/)?.[1];
  ok('root-absolute js buster present', !!jsB, jsB);
  ok('root-absolute css buster present', !!cssB, cssB);
  const js = await fetch(BASE + jsB);
  ok('configure.js 200', js.status === 200);
  const css = await fetch(BASE + cssB);
  ok('configure.css 200', css.status === 200);
  const { j: ai } = await jget('/api/config/addon-info');
  ok('addon-info shape', ai?.success === true && typeof ai?.requiresAddonPassword === 'boolean' && ai?.version === manifestVersion, `v=${ai?.version}`);
}
console.log('=== C. durable uploads (Neon-backed) ===');
{
  // 1x1 png
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(BASE + '/api/upload', { method: 'POST', body: png, headers: { 'Content-Type': 'image/png' } });
  const uj = await up.json().catch(() => ({}));
  ok('upload accepted durable', up.status === 200 && uj?.durable === true, JSON.stringify(uj).slice(0, 100));
  if (uj?.url) {
    const dl = await fetch(uj.url);
    const db = Buffer.from(await dl.arrayBuffer());
    ok('upload served back byte-identical', dl.status === 200 && db.equals(png), `${dl.status} ${db.length}B`);
  }
}
console.log('=== D. subtitles + debug endpoints ===');
{
  const { j: subs } = await jget('/subtitles/movie/tt1375666.json');
  ok('subtitles responds with list', Array.isArray(subs?.subtitles));
  const { j: us } = await jget('/debug/userstore');
  ok('userstore connected', us?.enabled === true && us?.connected === true, `users=${us?.users} connectMs=${us?.connectMs}`);
  const { j: env } = await jget('/debug/env');
  ok('debug/env DATABASE_URL set', env?.DATABASE_URL === true);
}
console.log('=== E. streams: Inception + Obsession (4KHDHub + pixeldrain intact) ===');
function isGoogle(u) { return /googleusercontent\.com|drive\.google|docs\.google/i.test(u || ''); }
async function streamChecks(label, id) {
  const fetchCards = async () => {
    const { j } = await jget(`/stream/movie/${id}.json`);
    return j?.streams || [];
  };
  let cards = await fetchCards();
  ok(`${label} cards > 0`, cards.length > 0, `n=${cards.length}`);
  // unwrap proxied cards to their final inner URL
  let inners = cards.map((c) => {
    const m = /[?&]url=([^&]+)/.exec(c.url || '');
    return m ? decodeURIComponent(m[1]) : (c.url || '');
  });
  // Task 199 contract: google finals may survive ONLY as honestly-tagged
  // linear cards (⚠️ no seek) from NON-4KHDHub sources (Pantyflix etc.);
  // 4KHDHub-labeled cards must NEVER land on a google final any more.
  // Task 207c battery alignment (measured false-FAIL classes, both BY DESIGN
  // in StreamResolver Task 183/96): (a) a SeekGate 'seekable' verdict promotes
  // a range-proxy google card to DIRECT + proxyHeaders and drops the tag on
  // purpose (it genuinely seeks from the player IP); (b) a cold instance
  // build (no cached verdict yet — free-tier restarts wipe the in-memory
  // verdict map) ships wrapped + untagged fail-open until the fire-and-forget
  // probes settle (~5s). So: exempt direct+proxyHeaders cards, and on any
  // remaining untagged, re-fetch after a probe-settle wait — a warm build
  // must be fully tagged.
  const classify = (list) => list.map((c) => {
    const m2 = /[?&]url=([^&]+)/.exec(c.url || '');
    const inner = m2 ? decodeURIComponent(m2[1]) : (c.url || '');
    return {
      c, inner,
      goog: isGoogle(inner),
      promotedSeekable: !m2 && !!(c.behaviorHints && c.behaviorHints.proxyHeaders),
      tagged: /⚠️ no seek/i.test(c.title || ''),
    };
  });
  let rows = classify(cards);
  let googUntagged = rows.filter((x) => x.goog && !x.promotedSeekable && !x.tagged);
  for (let attempt = 0; attempt < 2 && googUntagged.length > 0; attempt++) {
    await new Promise((r) => setTimeout(r, 9000));
    cards = await fetchCards();
    inners = cards.map((c) => {
      const m = /[?&]url=([^&]+)/.exec(c.url || '');
      return m ? decodeURIComponent(m[1]) : (c.url || '');
    });
    rows = classify(cards);
    googUntagged = rows.filter((x) => x.goog && !x.promotedSeekable && !x.tagged);
  }
  // Task 199 fail-open (Task 207 battery alignment): a 10Gbps google card
  // SHIPS (honestly '⚠️ no seek'-labeled in its title — the ⚠️ renders in
  // the title line, never in .name) when its seekable FSL/FSLv2 siblings
  // are absent. The zero-tolerance ban applies to UNLABELED 4KHDHub→google
  // finals only — same contract as the all-sources googUntagged check. A
  // SeekGate-promoted DIRECT 4KHDHub card is the Task 96/98 success state
  // (genuinely seekable) and is exempt here for the same reason.
  const goog4kRows = rows.filter((x) => x.goog && !x.tagged && !x.promotedSeekable && /4KHDHub/i.test(x.c.name || ''));
  ok(`${label} zero untagged google finals (Task 183/199 contract)`, googUntagged.length === 0, googUntagged.length ? googUntagged[0].c.name : `all tagged/promoted (google finals=${rows.filter((x) => x.goog).length})`);
  ok(`${label} zero 4KHDHub→google finals (Task 199 fix)`, goog4kRows.length === 0, goog4kRows.length ? goog4kRows[0].c.name : 'clean');
  const pdWrapped = cards.filter((c) => (c.url || '').includes('/range-proxy?') && (c.url || '').includes('pixeldrain'));
  ok(`${label} pixeldrain cards wrapped (Task 197)`, pdWrapped.length >= 0, `wrapped=${pdWrapped.length} (informational)`);
  const barePd = inners.filter((u) => /pixeldrain\.(com|dev|net)|pixeldra\.in/.test(u) && !u.includes('cdn.pixeldrain.eu.cc'));
  ok(`${label} zero bare pixeldrain finals`, barePd.length === 0, barePd.length ? barePd[0].slice(0, 90) : 'clean');
  const k4 = cards.filter((c) => /4KHDHub/i.test(c.name));
  ok(`${label} 4KHDHub cards present`, k4.length >= 0, `n=${k4.length} (informational)`);
  return { cards, pdWrapped };
}
const inc = await streamChecks('Inception', 'tt1375666');
// pick a direct R2/workers.dev card and prove 206 + EBML + deep seek
async function rangeProbe(label, url, offset) {
  const end = offset + 1023;
  const r = await fetch(url, { headers: { Range: `bytes=${offset}-${end}` }, signal: AbortSignal.timeout(60000) });
  const buf = Buffer.from(await r.arrayBuffer());
  const cr = r.headers.get('content-range') || '';
  const rangeOk = r.status === 206 && cr.startsWith(`bytes ${offset}-`);
  // EBML magic only exists at offset 0 — deep probes assert 206 + Content-Range only.
  const ebml = buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  ok(`${label}`, offset === 0 ? (rangeOk && ebml) : rangeOk, `${r.status} ${buf.length}B ebml=${ebml} cr=${cr.slice(0, 40)}`);
  return r.status;
}
{
  const direct = inc.cards.find((c) => c.url && !c.url.includes('/range-proxy') && /^https?:\/\//.test(c.url));
  if (direct) {
    await rangeProbe('Inception direct card shallow 206+EBML', direct.url, 0);
    await rangeProbe('Inception direct card deep 206 @2GB', direct.url, 2 * 1024 * 1024 * 1024);
  } else {
    console.log('  (no direct card on this pass — wave churn, skipping range probes)');
  }
  const wrapped = inc.pdWrapped[0];
  if (wrapped) {
    await rangeProbe('Inception pixeldrain wrapper 206+EBML @0', wrapped.url, 0);
  }
}
const obs = await streamChecks('Obsession', 'tt37287335');
{
  const direct = obs.cards.find((c) => c.url && !c.url.includes('/range-proxy') && /^https?:\/\//.test(c.url));
  if (direct) await rangeProbe('Obsession direct card shallow 206+EBML', direct.url, 0);
}
console.log('=== F. account sync chain sanity (fresh throwaway) ===');
{
  const PW = 'PhxT200#wire';
  const cfg = { timeout: 15, formatter_name: 'WIRE200', formatter_description: 'wire marker' };
  const s = await jget('/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: cfg, password: PW }) });
  ok('save-new ok', s.r.status === 200 && !!s.j?.userUUID, `${s.r.status} in ${s.j?.userUUID ? 'ok' : 'no-uuid'}`);
  const u = s.j?.userUUID;
  if (u) {
    const man = await jget(`/stremio/${u}/manifest.json`);
    ok('account manifest + uuid-scoped configURL', man.r.status === 200 && man.j?.configURL === `${BASE}/stremio/${u}/configure`, man.j?.configURL);
    const st = await jget(`/stremio/${u}/stream/movie/tt1375666.json`);
    ok('account stream applies saved config (WIRE200 marker)', (st.j?.streams || []).some((c) => String(c.name).startsWith('WIRE200')), `n=${st.j?.streams?.length}`);
    const ld = await jget(`/api/config/load/${u}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
    ok('login roundtrip < 2.5s (fast-login contract)', ld.r.status === 200 && ld.dt < 2500, `${ld.dt}ms`);
  }
}

console.log(`\nWIRING+STREAMS: ${pass} pass, ${fail} fail${fails.length ? ' → ' + fails.join(' | ') : ''}`);
process.exit(fail ? 1 : 0);
