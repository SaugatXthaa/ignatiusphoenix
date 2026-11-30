#!/usr/bin/env node
// Task 648 — bare-header requirement test for fli.cx playback + subtitles.
// The PLAYER fetches with its own headers (no Origin/Referer) — measure both.
import { gotScraping } from 'got-scraping';

const B = 'https://fli.cx';
const master = 'https://s.fli.cx/s/ZGhsqm52sc_rdCClSNsSYF5aB9wbATJA4IlPXzw7E'; // Flicx movie 4K from the earlier probe
const subFile = B + '/api/subtitles/file/1952594403';

async function bare(url, label, range) {
  try {
    const res = await fetch(url, { headers: range ? { Range: range } : {} });
    const buf = Buffer.from(await res.arrayBuffer().then((ab) => ab.slice(0, 12)));
    console.log(`${label}: http=${res.status} head=${buf.toString('latin1').slice(0, 10).replace(/\n/g, ' ')} ct=${res.headers.get('content-type')}`);
    return res;
  } catch (e) { console.log(`${label}: FAIL ${String(e?.message || e).slice(0, 90)}`); return null; }
}

const m = await bare(master, 'master bare-fetch');
if (m && m.ok) {
  const txt = await m.text();
  const uri = txt.split(/\r?\n/).filter((l) => l && !l.startsWith('#'))[0];
  const vuri = uri && !/^https?:/.test(uri) ? new URL(uri, master).href : uri;
  console.log('variant uri:', String(vuri).slice(0, 90));
  const v = await bare(vuri, 'variant bare-fetch');
  if (v && v.ok) {
    const vt = await v.text();
    const seg = vt.split(/\r?\n/).filter((l) => l && !l.startsWith('#'))[0];
    const segAbs = seg && !/^https?:/.test(seg) ? new URL(seg, vuri).href : seg;
    console.log('segment uri:', String(segAbs).slice(0, 90));
    await bare(segAbs, 'segment bare-fetch', 'bytes=0-100000');
  }
}
await bare(subFile, 'subtitle bare-fetch');
// got-scraping subtitle for comparison
const g = await gotScraping({ url: subFile, headers: { 'User-Agent': 'Mozilla/5.0' }, responseType: 'text', timeout: { request: 20000 } });
console.log('subtitle got-scraping:', g.statusCode, String(g.body).slice(0, 40).replace(/\n/g, ' '));
