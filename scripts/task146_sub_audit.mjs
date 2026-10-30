#!/usr/bin/env node
// Task 146: subtitle content audit — download tracks from a prod card and
// verify they belong to the requested title (Infinity Castle tt32820897).
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const id = process.argv[2] || 'tt32820897';
const type = process.argv[3] || 'movie';

const res = await fetch(`${BASE}/stream/${type}/${id}.json`, { headers: { accept: 'application/json' } });
const j = await res.json();
const streams = j.streams || [];
// take the first card with subs
const card = streams.find(s => s.subtitles?.length) || streams[0];
if (!card) { console.log('no cards'); process.exit(0); }
console.log(`card: ${card.name?.split('\n')[0]} — ${card.subtitles.length} subtitle tracks\n`);

// classify tracks by id prefix / url host
const byProv = new Map();
for (const t of card.subtitles) {
  let prov = 'other';
  if (t.id?.startsWith('gr-')) prov = 'granite(vdrk)';
  else if (t.id?.startsWith('nk-')) prov = 'natsuki(proxied)';
  else if (t.id?.startsWith('sc-')) prov = 'subtitlecat';
  else if (/opensubtitles\.org|opensubtitles\.com/.test(t.url)) prov = 'opensubtitles';
  let host = ''; try { host = new URL(t.url).hostname; } catch {}
  if (!byProv.has(prov)) byProv.set(prov, []);
  byProv.get(prov).push({ lang: t.lang, host, url: t.url.slice(0, 140) });
}
for (const [p, arr] of byProv) console.log(`${p}: ${arr.length} tracks`);

console.log('\n--- first 12 tracks ---');
for (const t of card.subtitles.slice(0, 12)) {
  let host = ''; try { host = new URL(t.url).hostname; } catch {}
  console.log(`${(t.lang || '').padEnd(24)} [${t.id}] ${host}`);
}

// download a sample of tracks and sniff content
const samples = card.subtitles.filter(t => /^(en|English|es|ja|ar)/i.test(t.lang || t.id)).slice(0, 4);
console.log('\n--- content sniff ---');
for (const t of samples) {
  try {
    const r = await fetch(t.url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    let body = await r.text();
    body = body.slice(0, 2500);
    const lines = body.split(/\r?\n/).filter(l => l.trim() && !/^\d+$/.test(l.trim()) && !/-->/.test(l));
    const text = lines.slice(0, 8).join(' / ').slice(0, 400);
    console.log(`\n### ${t.lang} (${t.id}) HTTP ${r.status} — first text lines:`);
    console.log(text);
  } catch (e) {
    console.log(`\n### ${t.lang} (${t.id}) FETCH FAIL: ${e.message}`);
  }
}
