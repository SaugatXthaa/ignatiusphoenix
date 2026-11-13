// Deep probe of ani.eawe.me /v2 engine — response variance across titles,
// sub/dub, subtitle formats, playability from both egress classes.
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

// AniList ids: 21 One Piece, 40748 Jujutsu Kaisen, 154587 Frieren, 101922 Demon Slayer,
// 16498 Shin Chan movie, 1535 Attack on Titan, 21459 My Hero Academia
const titles = [
  ['One Piece (long-running)', 21, 1],
  ['Jujutsu Kaisen S1E1', 40748, 1],
  ['Frieren S1E1', 154587, 1],
  ['Attack on Titan S1E1', 1535, 1],
  ['Demon Slayer (TV) E1', 101922, 1],
];

for (const [label, id, ep] of titles) {
  const r = await v2('/streams', { anilistID: id, ep, audio: 'sub' });
  const d = r.data;
  if (!d) { console.log(`\n== ${label}: HTTP ${r.status} ${r.error || ''}`); continue; }
  const streams = d.streams || [];
  console.log(`\n== ${label}: HTTP ${r.status} | audio=${d.audio} audioAvailable=${JSON.stringify(d.audioAvailable)} season=${d.season} seasonAnilistId=${d.seasonAnilistId}`);
  console.log(`   providers=${JSON.stringify(d.providers)} count=${d.providerCount} rejected=${JSON.stringify((d.rejected || []).slice(0, 4))}`);
  for (const s of streams.slice(0, 10)) {
    console.log(`   [${s.server}] q=${s.quality} fmt=${s.format} provider=${s.provider || ''} originUrl=${String(s.url || '').slice(0, 70) || '(empty)'}`);
    console.log(`      proxy=${String(s.proxyUrl || '').slice(0, 110)}`);
  }
  const inline = d.subtitles || [];
  console.log(`   inline subs: ${inline.length}`, JSON.stringify(inline.slice(0, 3)).slice(0, 240));

  const sr = await v2('/subtitles', { anilistID: id, ep, audio: 'sub' });
  const sd = sr.data;
  if (sd) {
    const subs = sd.subtitles || [];
    console.log(`   /subtitles: ${subs.length} tracks`);
    for (const t of subs.slice(0, 8)) console.log(`      [${t.lang || t.language || '?'}] label=${t.label || ''} fmt=${t.format || '?'} proxy=${String(t.proxyUrl || '').slice(0, 90)}`);
  }

  // dub availability
  const dr = await v2('/streams', { anilistID: id, ep, audio: 'dub' });
  if (dr.data) {
    const ds = dr.data.streams || [];
    console.log(`   DUB: audio=${dr.data.audio} streams=${ds.length}`, ds.map(s => `[${s.server} ${s.quality}]`).slice(0, 6).join(' '));
  } else {
    console.log(`   DUB: HTTP ${dr.status} ${String(dr.data && JSON.stringify(dr.data)).slice(0, 120)}`);
  }
}

// Playability: take One Piece's first stream proxy + origin, verify bytes
console.log('\n== PLAYABILITY (One Piece E1 sub) ==');
const one = await v2('/streams', { anilistID: 21, ep: 1, audio: 'sub' });
for (const s of (one.data?.streams || []).slice(0, 3)) {
  for (const [kind, u] of [['proxy', s.proxyUrl], ['origin', s.url]]) {
    if (!u) { console.log(`  ${s.server} ${kind}: (none)`); continue; }
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch(u, { signal: ctl.signal, headers: { 'User-Agent': UA } });
      const head = await res.text();
      console.log(`  ${s.server} ${kind}: HTTP ${res.status} ct=${res.headers.get('content-type')} head=${JSON.stringify(head.slice(0, 80))}`);
    } catch (e) { console.log(`  ${s.server} ${kind}: ERR ${e.message}`); }
    finally { clearTimeout(t); }
  }
}
console.log('DONE');
