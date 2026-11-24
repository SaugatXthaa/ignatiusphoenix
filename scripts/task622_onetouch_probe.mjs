// task622_onetouch_probe.mjs — Lane 2 root-cause probe (research-only).
// The lane dials api3.devcorp.me (NOT onetouchtv.net). Replicate its exact
// transport + decryption, fetch the live search catalogue, dump row shapes,
// and replicate pickMatch to find exactly which check fails per title.
import { createDecipheriv } from 'crypto';

const MAIN_URL = 'https://api3.devcorp.me';
const AES_KEY = Buffer.from('im72charPasswordofdInitVectorStm', 'utf8');
const AES_IV = Buffer.from('im72charPassword', 'utf8');
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

function decryptArmored(text) {
  let s = String(text || '').split('-_.').join('/').replace(/@/g, '+').replace(/\s+/g, '');
  const pad = s.length % 4;
  if (pad !== 0) s += '='.repeat(4 - pad);
  const dec = createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
  return JSON.parse(Buffer.concat([dec.update(Buffer.from(s, 'base64')), dec.final()]).toString('utf8'));
}

async function fetchEnc(path, { ua = DESKTOP_UA, referer = 'https://onetouchtv.xyz/' } = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${MAIN_URL}${path}`, {
      headers: { 'user-agent': ua, referer },
      signal: AbortSignal.timeout(15000),
    });
    const raw = await res.text();
    let dec = null, decErr = null;
    try { dec = decryptArmored(raw); } catch (e) { decErr = String(e?.message || e).slice(0, 100); }
    return { ms: Date.now() - t0, status: res.status, rawLen: raw.length, rawHead: raw.slice(0, 70), dec, decErr };
  } catch (e) {
    return { ms: Date.now() - t0, error: String(e?.cause?.code || e?.message || e).slice(0, 120) };
  }
}

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const TYPE_MAP = { movie: new Set(['movie']), series: new Set(['drama', 'variety', 'anime', 'movie']) };

function pickMatch(rows, title, year, type) {
  const want = norm(title);
  const allowed = TYPE_MAP[type] || new Set();
  const scored = [];
  const skipped = { titleMiss: 0, typeFiltered: 0 };
  for (const r of rows) {
    const rt = norm(r?.title || r?.vod_name);
    if (!rt) { skipped.titleMiss++; continue; }
    const rType = String(r?.type || '').toLowerCase();
    if (allowed.size && rType && !allowed.has(rType)) { skipped.typeFiltered++; continue; }
    let score = 0;
    if (rt === want) score += 10;
    else if (rt.includes(want) || want.includes(rt)) score += 6;
    else { skipped.titleMiss++; continue; }
    if (year && String(r?.year || '').startsWith(String(year))) score += 2;
    scored.push({ score, row: r });
  }
  scored.sort((a, b) => b.score - a.score);
  return { match: scored[0]?.row || null, skipped };
}

const CASES = [
  { kw: 'Iron Man', type: 'movie', year: 2008 },
  { kw: 'Oppenheimer', type: 'movie', year: 2023 },
  { kw: "Frieren: Beyond Journey's End", type: 'series', year: 2023 },
  { kw: 'Frieren', type: 'series' },
  { kw: 'One Piece', type: 'series' },
  { kw: 'Breaking Bad', type: 'series', year: 2008 },
  { kw: 'Vincenzo', type: 'series', year: 2021 },
];

async function main() {
  console.log(`=== task622 onetouchtv live catalogue probe ${new Date().toISOString()} ===`);

  // lane headers sanity: root
  const root = await fetchEnc('/');
  console.log(`[root] ${JSON.stringify(root.error ? { error: root.error } : { status: root.status, rawLen: root.rawLen, rawHead: root.rawHead, decErr: root.decErr })}`);

  for (const c of CASES) {
    await new Promise((r) => setTimeout(r, 900));
    const r = await fetchEnc(`/vod/search?keyword=${encodeURIComponent(c.kw)}`);
    if (r.error) { console.log(`\n── "${c.kw}": ERROR ${r.error}`); continue; }
    if (r.decErr) { console.log(`\n── "${c.kw}": HTTP ${r.status} rawLen=${r.rawLen} rawHead=${r.rawHead} DECRYPT FAIL ${r.decErr}`); continue; }
    const d = r.dec;
    const rows = Array.isArray(d?.result) ? d.result : [];
    console.log(`\n── "${c.kw}" → HTTP ${r.status} ${r.ms}ms rows=${rows.length} top-level-keys=${JSON.stringify(Object.keys(d || {}))}`);
    for (const row of rows.slice(0, 4)) {
      console.log(`   row: ${JSON.stringify(row).slice(0, 260)}`);
    }
    if (rows.length > 4) console.log(`   … ${rows.length - 4} more rows; titles: ${rows.slice(4).map((x) => norm(x?.title || x?.vod_name)).slice(0, 12).join(' | ')}`);
    const pm = pickMatch(rows, c.kw, c.year, c.type);
    console.log(`   pickMatch(type=${c.type}, year=${c.year || '-'}): match=${pm.match ? JSON.stringify(pm.match).slice(0, 140) : 'null'} skipped=${JSON.stringify(pm.skipped)}`);
    if (rows.length && !pm.match) {
      // why: field-name vs type vs includes
      const withTitles = rows.filter((x) => norm(x?.title || x?.vod_name));
      console.log(`   diagnosis: rows with usable title field: ${withTitles.length}/${rows.length}; types present: ${JSON.stringify([...new Set(rows.map((x) => String(x?.type || '(none)')).slice(0, 20))])}`);
    }
  }

  await new Promise((r) => setTimeout(r, 900));
  // mobile UA variant on one keyword
  const mob = await fetchEnc(`/vod/search?keyword=${encodeURIComponent('Iron Man')}`, { ua: MOBILE_UA });
  console.log(`\n[mobile-UA Iron Man] ${mob.error ? `ERROR ${mob.error}` : `HTTP ${mob.status} rows=${mob.dec?.result?.length ?? 'n/a'} decErr=${mob.decErr || '-'}`}`);

  await new Promise((r) => setTimeout(r, 900));
  // referer variant: site moved to .net?
  const netRef = await fetchEnc(`/vod/search?keyword=${encodeURIComponent('Iron Man')}`, { referer: 'https://onetouchtv.net/' });
  console.log(`[.net-referer Iron Man] ${netRef.error ? `ERROR ${netRef.error}` : `HTTP ${netRef.status} rows=${netRef.dec?.result?.length ?? 'n/a'}`}`);

  await new Promise((r) => setTimeout(r, 900));
  // control detail: Vincenzo id (from search result if present, else known id from Task 487 logs — use search result)
  const vin = await fetchEnc(`/vod/search?keyword=Vincenzo`);
  const vid = vin.dec?.result?.[0]?.id ?? vin.dec?.result?.[0]?.vod_id;
  if (vid != null) {
    await new Promise((r) => setTimeout(r, 900));
    const det = await fetchEnc(`/vod/${encodeURIComponent(vid)}/detail`);
    const dd = det.dec?.result ?? det.dec;
    console.log(`[detail ${vid}] ${det.error ? `ERROR ${det.error}` : `HTTP ${det.status} decErr=${det.decErr || '-'} keys=${JSON.stringify(dd && typeof dd === 'object' ? Object.keys(dd).slice(0, 12) : [])} episodes=${Array.isArray(dd?.episodes) ? dd.episodes.length : 'n/a'}`}`);
    if (Array.isArray(dd?.episodes) && dd.episodes[0]) console.log(`   episode[0]: ${JSON.stringify(dd.episodes[0]).slice(0, 200)}`);
  } else {
    console.log('[detail] no Vincenzo row — skipped');
  }

  console.log('\n=== onetouch probe done ===');
}
main();
