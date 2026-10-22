// Task 319 phase 1c — fem movie response deep-inspect: source shape, URL playability (Range probe), tv path shapes.
import { writeFileSync } from 'node:fs';

const JWT = process.env.FEBBOX_COOKIE || '';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const out = { at: new Date().toISOString() };

// ① full Inception movie response structure
const r = await fetch(`https://fembox.aether.cx/movie/27205?ui=${encodeURIComponent(JWT)}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
const j = await r.json().catch(() => null);
if (j) {
  out.movie = { keys: Object.keys(j), sourceCount: j.sources?.length };
  out.movie.sources = (j.sources || []).map((s) => ({
    keys: Object.keys(s), quality: s.quality, url: String(s.url || '').slice(0, 160),
    size: s.size, codec: s.codec, hdr: s.hdr, audio: s.audio, country: s.country, sourceType: s.sourceType, bitDepth: s.bitDepth,
  }));
  out.movie.subsSample = (j.subtitles || []).slice(0, 3).map((s) => ({ lang: s.lang, label: s.label, url: String(s.url || '').slice(0, 100) }));
  console.log('MOVIE RESPONSE: keys=', out.movie.keys.join(','), 'sources=', out.movie.sourceCount);
  for (const s of out.movie.sources) console.log('  src:', JSON.stringify(s).slice(0, 240));
  console.log('  sub sample:', JSON.stringify(out.movie.subsSample));

  // playability probe: Range 0-64 on each source URL (cookie-less — Aether's doc says HLS v4 signs valid cookie-less ~4h)
  out.play = [];
  for (const s of (j.sources || [])) {
    if (!s.url) continue;
    try {
      const pr = await fetch(s.url, { headers: { 'User-Agent': UA, Range: 'bytes=0-64' }, signal: AbortSignal.timeout(12000), redirect: 'manual' });
      const head = pr.status === 200 ? (await pr.text()).slice(0, 80) : '';
      out.play.push({ quality: s.quality, status: pr.status, location: pr.headers.get('location')?.slice(0, 80), contentType: pr.headers.get('content-type'), head });
      console.log(`  play ${s.quality}: HTTP ${pr.status} ct=${pr.headers.get('content-type')} loc=${(pr.headers.get('location') || '').slice(0, 60)} head=${JSON.stringify(head.slice(0, 40))}`);
    } catch (e) { out.play.push({ quality: s.quality, error: e.message }); console.log(`  play ${s.quality} failed: ${e.message}`); }
  }
  // subtitle body probe
  const sub0 = (j.subtitles || [])[0];
  if (sub0?.url) {
    try {
      const sr = await fetch(sub0.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
      const t = await sr.text();
      out.subProbe = { status: sr.status, head: t.slice(0, 120) };
      console.log('  sub body:', sr.status, JSON.stringify(t.slice(0, 80)));
    } catch (e) { out.subProbe = { error: e.message }; }
  }
}

// ② TV path shapes
out.tv = {};
const tvShapes = [
  ['tv/1396-1-1', 'dash s-e'], ['tv/1396-1-1/', 'trail slash'], ['tv/1396', 'bare id'],
  ['tv/94943-1-1', 'HouseOfDragon S1E1'], ['tv/37854-1-1', 'OnePiece S1E1'], ['tv/136315-1-1', 'SakamotoDays S1E1'],
  ['tv/246655-1-1', 'WindBreaker S1E1'], ['tv/119051-1-1', 'Wednesday S1E1'],
];
for (const [path, name] of tvShapes) {
  try {
    const tr = await fetch(`https://fembox.aether.cx/${path}?ui=${encodeURIComponent(JWT)}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    const txt = await tr.text();
    let tj = null; try { tj = JSON.parse(txt); } catch {}
    out.tv[name] = { status: tr.status, sources: tj?.sources?.length ?? null, subs: tj?.subtitles?.length ?? null };
    console.log(`  ${name} (${path}) → HTTP ${tr.status} sources=${tj?.sources?.length ?? '-'} subs=${tj?.subtitles?.length ?? '-'}`);
  } catch (e) { out.tv[name] = { error: e.message }; console.log(`  ${name} failed: ${e.message}`); }
}

writeFileSync('/tmp/task319_phase1c.json', JSON.stringify(out, null, 2));
console.log('DONE → /tmp/task319_phase1c.json');
