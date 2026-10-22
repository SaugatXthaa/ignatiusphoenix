// Task 312 — full server-side verification of the cdn-m3u8 path (Task-110 gate
// from DC egress) + warm /stream re-round to locate the missing tokyo cards.
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const R = { steps: [] };

async function step(name, url, headers) {
  const e = { name, url: url.slice(0, 150) };
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(15000) });
    e.status = r.status;
    e.ct = r.headers.get('content-type') || '';
    const t = await r.text();
    e.head = t.slice(0, 300).replace(/\s+/g, ' ');
    e.isM3u8 = t.includes('#EXTM3U');
    e.lines = t.split('\n').filter((l) => l && !l.startsWith('#')).slice(0, 3);
    e.body = t;
    R.steps.push(e);
    console.log(`${name}: ${r.status} m3u8=${e.isM3u8} ct=${e.ct}`);
    return e;
  } catch (err) { e.err = String(err?.message || err).slice(0, 100); R.steps.push(e); console.log(`${name}: ERR ${e.err}`); return e; }
}

const REF = { Referer: 'https://atlantic.st/', Origin: 'https://atlantic.st' };
const mint = await (await fetch('https://stream.hls.lol/kyoto?anilistId=154587&episode=1&lang=sub', { headers: { 'User-Agent': UA } })).json();
const cdnUrl = String(mint.url).replace('totallyacdn.org/?payload=', 'totallyacdn.org/cdn-m3u8?payload=');

const master = await step('master cdn-m3u8', cdnUrl, REF);
if (master.isM3u8) {
  fs.writeFileSync('/tmp/task312_master2.m3u8', master.body);
  const vLine = master.lines[0];
  if (vLine) {
    const vUrl = new URL(vLine.trim(), cdnUrl).toString();
    const v = await step('variant', vUrl, REF);
    if (v.isM3u8) {
      const seg = v.body.split('\n').filter((l) => l && !l.startsWith('#')).pop();
      if (seg) {
        const sUrl = new URL(seg.trim(), (v.finalUrlHost || vUrl)).toString();
        const r = await fetch(sUrl, { headers: { 'User-Agent': UA, ...REF, Range: 'bytes=0-63' }, signal: AbortSignal.timeout(15000) });
        const buf = Buffer.from(await r.arrayBuffer());
        const magic = buf.subarray(4, 8).toString('ascii') === 'ftyp' ? 'fMP4(ftyp)' : buf[0] === 0x47 ? 'MPEGTS' : /#EXTM3U/.test(buf.toString('utf8')) ? 'M3U8' : 'unknown:' + buf.subarray(0, 8).toString('hex');
        R.steps.push({ name: 'segment', status: r.status, ct: r.headers.get('content-type'), magic, cr: r.headers.get('content-range') });
        console.log(`segment: ${r.status} ${magic}`);
      }
    }
  }
}

// warm /stream re-round
const t0 = Date.now();
const s = await fetch('http://127.0.0.1:7161/stream/series/tmdb:209867:1:1.json').then((r) => r.json()).catch((e) => ({ err: String(e) }));
const cards = (s && s.streams) || [];
R.warmRound = {
  ms: Date.now() - t0, total: cards.length,
  titles: cards.map((c) => (c.title || '').slice(0, 90)),
  tokyo: cards.filter((c) => /tokyo/i.test(c.title || '') || /tokyo/i.test(c.name || '')).length,
  cinecat: cards.filter((c) => /cinecat/i.test(c.title || '') || /cinecat/i.test(c.name || '')).length,
};
console.log(`warm round: ${R.warmRound.total} cards, tokyo=${R.warmRound.tokyo} cinecat=${R.warmRound.cinecat} (${R.warmRound.ms}ms)`);

fs.writeFileSync('/tmp/task312_full_verify.json', JSON.stringify(R, null, 1));
