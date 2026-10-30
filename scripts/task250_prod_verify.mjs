#!/usr/bin/env node
// Task 250 — PROD verify on the deployed Render instance.
//   [1] deploy freshness: manifest 1.8.5 + configure buster v=183
//   [2] sources.json carries anikoto (anikototv.com) + anikototv
//   [3] /debug/source/anikoto JJK S1E1 → sub+dub megaplay embeds
//   [4] /debug/source/anikototv JJK S1E1 → embeds
//   [5] /stream merged JJK S1E1 → anikoto cards /proxy-wrapped with subs
//   [6] playback proof through PROD /proxy: master → variant → segment 200
//   [7] subtitle through PROD /proxy: clean VTT
//   [8] season honesty: JJK S2E1 cards (its own catalog row)
//   [9] non-anime: BB S1E1 honest zero
// Run: node scripts/task250_prod_verify.mjs
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';

let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

async function getJson(url, timeoutMs = 90000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  try { return { status: r.status, json: JSON.parse(text), text }; }
  catch { return { status: r.status, text }; }
}

// [1] freshness
console.log('[1] deploy freshness');
{
  const m = await getJson(`${BASE}/manifest.json`);
  const ver = m.json?.version || '?';
  // Task 253: version-agnostic freshness (rule 72) — read the EXPECTED values
  // from the working tree instead of pinning literals that go stale each bump.
  const fsMod = await import('fs');
  const diskVer = (fsMod.readFileSync('./src/index.js', 'utf8').match(/const VERSION = '([^']+)'/) || [])[1] || '?';
  const diskBuster = (fsMod.readFileSync('./public/configure.html', 'utf8').match(/configure\.js\?v=([0-9]+)/) || [])[1];
  t(`manifest version matches tree (${ver} vs ${diskVer})`, ver === diskVer);
  const html = await getJson(`${BASE}/configure`, 60000).catch(() => ({ text: '' }));
  t(`configure buster v=${diskBuster} served`, new RegExp(`v=${diskBuster}`).test(html.text || ''), '');
}

// [2] registration
console.log('\n[2] registration');
{
  const s = await getJson(`${BASE}/sources.json`);
  const src = Array.isArray(s.json) ? s.json : (s.json?.sources || []);
  const an = src.find((x) => x.id === 'anikoto');
  const tv = src.find((x) => x.id === 'anikototv');
  t(`anikoto registered (${src.length} sources)`, !!an && an.label === 'Anikoto', JSON.stringify(an || {}).slice(0, 120));
  t('anikototv registered', !!tv);
}

// helpers
async function debugSource(sourceId, id, type = 'series') {
  const { json } = await getJson(`${BASE}/debug/source/${sourceId}?type=${type}&id=${encodeURIComponent(id)}`);
  return json || {};
}
const rows = (d) => (Array.isArray(d?.results) ? d.results : []);

// [3][4] per-source probes
console.log('\n[3] /debug/source/anikoto — JJK S1E1');
{
  const d = await debugSource('anikoto', 'tt12343534:1:1');
  const embeds = rows(d).filter((r) => /megaplay\.buzz\/stream\/s-\d+/.test(r.url || ''));
  t(`anikoto embeds (${embeds.length}) in ${d.durationMs}ms`, embeds.length >= 1, d.error || JSON.stringify(rows(d).slice(0, 1)).slice(0, 120));
  t('sub+dub minted', embeds.some((r) => /\(Sub ·/.test(r.meta?.title || '')) && embeds.some((r) => /\(Dub ·/.test(r.meta?.title || '')));
}
console.log('\n[4] /debug/source/anikototv — JJK S1E1');
{
  const d = await debugSource('anikototv', 'tt12343534:1:1');
  t(`anikototv embeds (${rows(d).length}) in ${d.durationMs}ms`, rows(d).length >= 1, d.error || '');
}

// [5] merged round (fresh deploys run cold — retry once on an empty match)
console.log('\n[5] merged /stream JJK S1E1');
let card = null;
{
  let ours = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const { json } = await getJson(`${BASE}/stream/series/tt12343534:1:1.json`, 120000);
    const streams = json?.streams || [];
    ours = streams.filter((s) => (s.title || '').includes('· s-') && /JUJUTSU KAISEN/i.test((s.title || '') + (s.name || '')));
    if (ours.length >= 2) break;
    console.log(`  · attempt ${attempt + 1} matched ${ours.length} — cold-deploy round, retrying`);
    await new Promise((r) => setTimeout(r, 15000));
  }
  t(`anikoto cards in merged round (${ours.length})`, ours.length >= 2);
  t('cards /proxy-wrapped with subs', ours.filter((s) => (s.url || '').includes('/proxy?') && (s.subtitles || []).length > 0).length >= 1);
  card = ours.find((s) => (s.subtitles || []).length > 0) || ours[0] || null;
}

// [6][7] playback through prod /proxy
if (card) {
  console.log('\n[6] playback through PROD /proxy');
  const m = await fetch(card.url, { signal: AbortSignal.timeout(45000) });
  const mt = await m.text();
  t(`master m3u8 (${m.status})`, m.status === 200 && mt.trimStart().startsWith('#EXTM3U'));
  const variant = mt.split('\n').filter((l) => l && !l.startsWith('#'))[0];
  let okTree = false, segs = 0;
  if (variant) {
    const vurl = new URL(variant, card.url).href;
    const v = await fetch(vurl, { signal: AbortSignal.timeout(45000) });
    const vt = await v.text();
    const segLines = vt.split('\n').filter((l) => l && !l.startsWith('#'));
    segs = segLines.length;
    if (segLines[0]) {
      const s0 = await fetch(new URL(segLines[0], vurl).href, { headers: { Range: 'bytes=0-65535' }, signal: AbortSignal.timeout(45000) });
      okTree = v.status === 200 && s0.status === 200;
    }
  }
  t(`variant+segment playable (segments=${segs})`, okTree);

  console.log('\n[7] subtitle through PROD /proxy');
  const sub = await fetch(card.subtitles[0].url, { signal: AbortSignal.timeout(45000) });
  const st = await sub.text();
  t(`subtitle VTT (${sub.status}, ${st.length}B)`, sub.status === 200 && (st.includes('WEBVTT') || st.includes('-->')));
} else {
  t('playback proof (card found)', false, 'no anikoto card in merged round');
}

// [8] season honesty
console.log('\n[8] JJK S2E1 (season-marker row)');
{
  const d = await debugSource('anikoto', 'tt12343534:2:1');
  const embeds = rows(d);
  t(`S2 embeds (${embeds.length})`, embeds.length >= 1, d.error || '');
  t('S2 uses its own megaplay id (not S1 10789)', embeds.every((r) => !/\/10789\//.test(r.url || '')));
}

// [9] non-anime honesty
console.log('\n[9] BB S1E1 honest zero');
{
  const d = await debugSource('anikoto', 'tt0903747:1:1');
  t(`breaking bad zero (${rows(d).length})`, rows(d).length === 0, d.error || '');
}

console.log(`\n==== task250_prod_verify: ${pass} pass / ${fail} fail ====`);
process.exit(fail === 0 ? 0 : 1);
