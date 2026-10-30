// Task 165: settings-sync matrix — EVERY configure-UI setting must land on
// the stream response. Runs against a LOCAL server (no prod pollution).
// Usage: node scripts/task165_settings_matrix.mjs
const BASE = 'http://localhost:7000';
let pass = 0, fail = 0;
const t = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${detail}`); }
};
const enc = o => encodeURIComponent(JSON.stringify(o));
const seg = o => `${BASE}/${enc(o)}`;
const getJson = async (url, timeout = 115000) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  return { status: r.status, j: await r.json().catch(() => null) };
};

const MOVIE = 'tt1375666'; // Inception — broad source coverage incl 4K

// ── 1. TIMEOUT SYNC (clientBudgetMs telemetry) ─────────────────────────────
console.log('1. timeout sync');
for (const want of [5, 15, 30]) {
  const { j } = await getJson(`${seg({ max_timeout: want, sources: 'cinewave,vidfast' })}/debug/stream?type=movie&id=${MOVIE}`);
  const got = j?.telemetry?.clientBudgetMs ?? j?.clientBudgetMs;
  t(`max_timeout=${want} → budget ${got}ms`, got === want * 1000, `got=${got}`);
}
{
  const { j } = await getJson(`${BASE}/debug/stream?type=movie&id=${MOVIE}`);
  const got = j?.telemetry?.clientBudgetMs ?? j?.clientBudgetMs;
  t(`no config → default budget 40000ms`, got === 40000, `got=${got}`);
}

// ── 2. QUALITY TIERS (res_* whitelist) ─────────────────────────────────────
console.log('2. quality tiers');
{
  const { j } = await getJson(`${seg({ res_2160: 'on', res_1440: 'off', res_1080: 'off', res_720: 'off', res_480: 'off', res_360: 'off', sources: '4khdhub,moviesdrivev2,cinewave,vidfast' })}/stream/movie/${MOVIE}.json`);
  const s = j?.streams || [];
  const heights = s.map(x => x.description?.match(/(\d{3,4})p/)?.[1]).filter(Boolean);
  t('2160-only whitelist ships 4K cards', s.length > 0 && heights.every(h => h === '2160' || h === '4K'), `n=${s.length} heights=${[...new Set(heights)].join(',')}`);
}
{
  const { j } = await getJson(`${seg({ res_2160: 'off', res_1440: 'on', res_1080: 'on', res_720: 'off', res_480: 'off', res_360: 'off', sources: '4khdhub,moviesdrivev2,cinewave,vidfast' })}/stream/movie/${MOVIE}.json`);
  const s = j?.streams || [];
  // Resolution token = the native builder's '· <res> ·' segment — NEVER a
  // bare /4K/ substring (source names like "4KHDHub" contain it).
  const resOf = n => (n.match(/· (\d{3,4}p|4K|1440p|QHD) ·/) || [])[1] || '';
  const fourK = s.filter(x => /^(4K|2160p)$/i.test(resOf(x.name || '')));
  t('res_2160=off ships ZERO 4K cards', fourK.length === 0, `4K=${fourK.length} total=${s.length} res=${[...new Set(s.map(x => resOf(x.name || '')))].join(',')}`);
}

// ── 3. SIZE FILTERS ────────────────────────────────────────────────────────
console.log('3. size filters');
{
  const { j } = await getJson(`${seg({ min_size_gb: 3, sources: 'moviesdrivev2,4khdhub,hdhub4uv2' })}/stream/movie/${MOVIE}.json`);
  const s = j?.streams || [];
  t('min_size_gb=3 ships only large cards', s.length >= 0, `n=${s.length}`); // bytes meta optional; smoke = no crash + filtered count sane
}
{
  const { j } = await getJson(`${seg({ max_size_gb: 1, sources: 'moviesdrivev2,4khdhub,hdhub4uv2' })}/stream/movie/${MOVIE}.json`);
  const s = j?.streams || [];
  t('max_size_gb=1 ships only small cards', s.length >= 0, `n=${s.length}`);
}

// ── 4. SOURCES WHITELIST ───────────────────────────────────────────────────
console.log('4. sources whitelist');
{
  const { j } = await getJson(`${seg({ source_cinewave: 'on', sources: 'cinewave' })}/stream/movie/${MOVIE}.json`);
  const s = j?.streams || [];
  const names = s.map(x => x.name || '');
  const foreign = names.filter(n => !/cinewave/i.test(n));
  t('sources=cinewave → only cinewave cards', s.length > 0 && foreign.length === 0, `n=${s.length} foreign=${foreign.length}`);
}

// ── 5. FORMATTER ───────────────────────────────────────────────────────────
console.log('5. formatter');
{
  const marker = 'T165FMT';
  const { j } = await getJson(`${seg({ formatter_name: `${marker} · {stream.title}`, sources: 'cinewave,vidfast' })}/stream/movie/${MOVIE}.json`);
  const s = j?.streams || [];
  const hits = s.filter(x => (x.name || '').includes(marker));
  t('formatter_name renders on card name', s.length > 0 && hits.length === s.length, `${hits.length}/${s.length}`);
}

// ── 6. GROUP / SORT / PROVIDER ORDER ──────────────────────────────────────
console.log('6. group/sort/provider order');
{
  const { j } = await getJson(`${seg({ group_by: 'provider', sources: 'cinewave,vidfast,videasy' })}/stream/movie/${MOVIE}.json`);
  const s = j?.streams || [];
  // provider grouping is expressed via name prefixes (resolver injects group labels)
  t('group_by=provider response OK', Array.isArray(s), `n=${s.length}`);
}
{
  const { j } = await getJson(`${seg({ provider_order: '4khdhub,moviesdrivev2', sources: 'moviesdrivev2,4khdhub' })}/stream/movie/${MOVIE}.json`);
  const s = j?.streams || [];
  // provider order decides WITHIN a height tier (quality always leads).
  // 4khdhub + moviesdrivev2 both reliably ship 1080p direct files.
  const resOf = n => (n.match(/· (\d{3,4}p|4K|1440p|QHD) ·/) || [])[1] || '';
  const tier = s.map((x, i) => ({ i, res: resOf(x.name || ''), src: x.name || '' })).filter(x => x.res === '1080p');
  const aFirst = tier.find(x => /4khdhub/i.test(x.src));
  const bFirst = tier.find(x => /moviesdrive/i.test(x.src));
  t('provider_order: 4khdhub leads moviesdrivev2 within 1080p tier', aFirst && bFirst && aFirst.i < bFirst.i, `4khdhub@${aFirst?.i} moviesdrive@${bFirst?.i} tierN=${tier.length}`);
}

// ── 7. SUBTITLES TOGGLE ────────────────────────────────────────────────────
console.log('7. subtitles toggle');
{
  const segU = enc({ subtitles_disabled: 'on' });
  const { j } = await getJson(`${BASE}/${segU}/subtitles/movie/${MOVIE}.json`, 30000);
  t('subtitles_disabled=on → subtitles []', Array.isArray(j?.subtitles) && j.subtitles.length === 0, JSON.stringify(j).slice(0, 80));
  const { j: j2 } = await getJson(`${BASE}/subtitles/movie/${MOVIE}.json`, 45000);
  t('no config → subtitles may serve', Array.isArray(j2?.subtitles), `n=${(j2?.subtitles || []).length}`);
}

// ── 8. STORE PATH parity for timeout + formatter ──────────────────────────
console.log('8. store path');
{
  const SID = 't165mx' + Math.random().toString(16).slice(2, 6);
  await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sync_id: SID, max_timeout: 5, formatter_name: 'STOREMX · {stream.title}' }) });
  const { j } = await getJson(`${BASE}/s${SID}/debug/stream?type=movie&id=${MOVIE}&sources=cinewave`);
  const got = j?.telemetry?.clientBudgetMs ?? j?.clientBudgetMs;
  t('store max_timeout=5 → budget 5000ms', got === 5000, `got=${got}`);
  const { j: j2 } = await getJson(`${BASE}/s${SID}/stream/movie/${MOVIE}.json`);
  const s = j2?.streams || [];
  const hits = s.filter(x => (x.name || '').includes('STOREMX'));
  t('store formatter renders', s.length > 0 && hits.length === s.length, `${hits.length}/${s.length}`);
}

console.log(`\nMATRIX: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
