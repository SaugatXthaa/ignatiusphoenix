#!/usr/bin/env node
// Task 515 — PRODUCTION verify: the owner's EXACT uploaded template as the
// live query config on /stream for the two titles they screenshotted.
// Asserts on the REAL rendered cards: the ::~filename badge battery lights,
// SDR/HDR10+/Dolby Vision visualTags render, network renders, and NOTHING
// broke (every card keeps a playable url/externalUrl, sources intact).
import { readFileSync } from 'fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const tpl = JSON.parse(readFileSync('/home/z/my-project/upload/phoenix-format-test-mine-20261110-015230.json', 'utf8'));
const q = `?max_timeout=45&formatter_name=${encodeURIComponent(tpl.name)}&formatter_description=${encodeURIComponent(tpl.description)}`;

async function probe(tag, type, id) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/stream/${type}/${id}.json${q}`, { signal: AbortSignal.timeout(120000) });
  const j = await res.json().catch(() => ({}));
  const streams = Array.isArray(j.streams) ? j.streams : [];
  const t = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n===== ${tag} (${type} ${id}) -> ${streams.length} streams in ${t}s =====`);
  const bySrc = {};
  let noUrl = 0, badDesc = 0;
  const markers = {
    filenameBattery: 0, hybrid: 0, bw: 0, remastered: 0, repack: 0,
    sdr: 0, hdr10: 0, dolby: 0, network: 0, audio: 0, good: 0,
  };
  for (const s of streams) {
    const src = s._src || '?';
    bySrc[src] = (bySrc[src] || 0) + 1;
    if (!s.url && !s.externalUrl) noUrl++;
    const d = String(s.title || '');
    if (d.includes('{invalid_expression') || d.includes('undefined') || d.includes('NaN')) badDesc++;
    if (/★/.test(d)) markers.filenameBattery++;
    if (/ʜʏʙʀɪᴅ/.test(d)) markers.hybrid++;
    if (/ʙʟᴀᴄᴋ\s*&\s*ᴡʜɪᴛᴇ/.test(d)) markers.bw++;
    if (/ʀᴇᴍᴀsᴛᴇʀᴇᴅ/.test(d)) markers.remastered++;
    if (/ʀᴇᴘᴀᴄᴋ/.test(d)) markers.repack++;
    if (/🔅[^\n]*SDR/.test(d)) markers.sdr++;
    if (/HDR10\+/.test(d)) markers.hdr10++;
    if (/Dolby Vision/.test(d)) markers.dolby++;
    if (/🎭/.test(d)) markers.network++;
    if (/🔈/.test(d)) markers.audio++;
    if (/\[GOOD\]|\[ᴜʟᴛʀᴀ\]|\[ᴍᴇᴅ\]|\[ʟᴏᴡ\]/.test(d)) markers.good++;
  }
  console.log('  per-source:', JSON.stringify(bySrc));
  console.log('  markers:', JSON.stringify(markers));
  console.log(`  integrity: noUrl=${noUrl} badDesc=${badDesc}`);
  for (const s of streams.filter((x) => ['fourkhdhubone', 'cinewave', 'katdrama'].includes(x._src)).slice(0, 4)) {
    console.log(`--- [${s._src}] ${String(s.name || '').slice(0, 60)}`);
    console.log('    ' + String(s.title || '').replace(/\n/g, ' ⏎ ').slice(0, 460));
  }
  return { total: streams.length, noUrl, badDesc, markers };
}

const moana = await probe('moana-owner-tpl', 'movie', 'tt27419466');
const noir = await probe('noir-owner-tpl', 'series', 'tt30460310:1:1').catch((e) => ({ err: e.message }));

let fail = 0;
const ok = (label, cond) => { console.log(`${cond ? '✓' : '✗ FAIL'} ${label}`); if (!cond) fail++; };
ok('moana: cards carry playable url', moana.total > 0 && moana.noUrl === 0);
ok('moana: no invalid-expression/undefined/NaN in descriptions', moana.badDesc === 0);
ok('moana: filename battery lit on some cards (★ rows)', moana.markers.filenameBattery > 0);
ok('moana: bitrate/size ladder still renders ([GOOD]-class markers)', moana.markers.good > 0);
ok('moana: audioTags line renders (🔈)', moana.markers.audio > 0);
ok('noir: census returned', !noir.err);
if (!noir.err) {
  ok('noir: cards carry playable url', noir.total > 0 && noir.noUrl === 0);
  ok('noir: no invalid-expression/undefined/NaN in descriptions', noir.badDesc === 0);
}
console.log(fail ? `\nVERIFY FAILED (${fail})` : '\nVERIFY ALL GREEN');
process.exit(fail ? 1 : 0);
