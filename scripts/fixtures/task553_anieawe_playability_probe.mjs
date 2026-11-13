// Probe 2: playability from sandbox + Render, season semantics, movie anime, hard/soft sub check
const B = 'https://cdn.eawe.me';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function v2(path, params, timeoutMs = 45000) {
  const url = new URL(`${B}/v2${path}`);
  for (const [k, v] of Object.entries(params || {})) if (v != null) url.searchParams.set(k, String(v));
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json', 'User-Agent': UA } });
    const body = await res.json().catch(() => null);
    return { status: res.status, data: body };
  } catch (e) { return { status: 0, data: null, error: e.message }; }
  finally { clearTimeout(t); }
}

// 1. Season semantics: AoT S1 = 1535, S2 = 31964
console.log('== SEASON SEMANTICS ==');
const s2direct = await v2('/streams', { anilistID: 31964, ep: 1, audio: 'sub' });
console.log('AoT S2 by direct id 31964:', s2direct.status, s2direct.data ? `season=${s2direct.data.season} seasonAnilistId=${s2direct.data.seasonAnilistId} streams=${(s2direct.data.streams || []).length}` : '');
const s2param = await v2('/streams', { anilistID: 1535, season: 2, ep: 1, audio: 'sub' });
console.log('AoT S2 by 1535+season=2:', s2param.status, s2param.data ? `season=${s2param.data.season} seasonAnilistId=${s2param.data.seasonAnilistId} streams=${(s2param.data.streams || []).length}` : '');

// 2. Movie anime: Demon Slayer Mugen Train (117193)
console.log('== MOVIE ANIME ==');
const mv = await v2('/streams', { anilistID: 117193, ep: 1, audio: 'sub' });
console.log('Mugen Train 117193 ep=1:', mv.status, mv.data ? `streams=${(mv.data.streams || []).length} season=${mv.data.season}` : JSON.stringify(mv.data).slice(0, 120));
const mv0 = await v2('/streams', { anilistID: 117193, audio: 'sub' });
console.log('Mugen Train 117193 no-ep:', mv0.status, mv0.data ? `streams=${(mv0.data.streams || []).length}` : String(JSON.stringify(mv0.data)).slice(0, 120));

// 3. Verify quality variant rows actually differ (dramahot 720p vs 360p vs auto full URLs)
console.log('== VARIANT URL DIFF ==');
const fr = await v2('/streams', { anilistID: 154587, ep: 1, audio: 'sub' });
const rows = (fr.data?.streams || []).filter(s => s.server === 'source-4');
const urls = new Set(rows.map(s => s.proxyUrl));
console.log(`source-4 rows=${rows.length} distinct proxyUrls=${urls.size}`);
rows.forEach((s, i) => console.log(`  row${i} q=${s.quality} tail=${String(s.proxyUrl).slice(-60)}`));

// 4. PLAYABILITY: fetch master + variant + segment for two different providers
console.log('== PLAYABILITY ==');
const targets = (fr.data?.streams || []).slice(0, 2);
for (const s of targets) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 25000);
  try {
    const res = await fetch(s.proxyUrl, { signal: ctl.signal, headers: { 'User-Agent': UA } });
    const txt = await res.text();
    const child = txt.split('\n').find(l => l && !l.startsWith('#'));
    console.log(`  ${s.server} q=${s.quality}: HTTP ${res.status} ct=${(res.headers.get('content-type') || '').slice(0, 40)} masterLines=${txt.split('\n').length}`);
    if (child) {
      const c2 = new AbortController(); const t2 = setTimeout(() => c2.abort(), 25000);
      try {
        const r2 = await fetch(child, { signal: c2.signal, headers: { 'User-Agent': UA } });
        const t2x = await r2.text();
        const seg = t2x.split('\n').map(x => x.trim()).find(x => x && !x.startsWith('#'));
        console.log(`    variant: HTTP ${r2.status} ct=${(r2.headers.get('content-type') || '').slice(0, 40)} firstSeg=${seg ? seg.slice(0, 90) : '(none)'}`);
        if (seg) {
          const segUrl = seg.startsWith('http') ? seg : new URL(seg, child).href;
          const c3 = new AbortController(); const t3 = setTimeout(() => c3.abort(), 30000);
          try {
            const r3 = await fetch(segUrl, { signal: c3.signal, headers: { 'User-Agent': UA, Range: 'bytes=0-65535' } });
            const buf = await r3.arrayBuffer();
            const u8 = new Uint8Array(buf.slice(0, 4));
            console.log(`    segment: HTTP ${r3.status} bytes=${buf.byteLength} magic=${[...u8].map(x => x.toString(16).padStart(2, '0')).join(' ')}`);
          } finally { clearTimeout(t3); }
        }
      } finally { clearTimeout(t2); }
    }
  } catch (e) { console.log(`  ${s.server}: ERR ${e.message}`); }
  finally { clearTimeout(t); }
}

// 5. Subtitle fetch check (vtt bytes)
console.log('== SUBTITLE FETCH ==');
const sr = await v2('/subtitles', { anilistID: 154587, ep: 1, audio: 'sub' });
const en = (sr.data?.subtitles || []).find(t => /^(En|eng|english)$/i.test(t.lang || t.label || ''));
if (en) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch(en.proxyUrl, { signal: ctl.signal, headers: { 'User-Agent': UA } });
    const txt = await r.text();
    console.log(`  En sub: HTTP ${r.status} ct=${(r.headers.get('content-type') || '').slice(0, 40)} head=${JSON.stringify(txt.slice(0, 60))}`);
  } catch (e) { console.log(`  En sub ERR: ${e.message}`); }
  finally { clearTimeout(t); }
} else console.log('  no En track found');
console.log('DONE');
