#!/usr/bin/env node
// Task 146: honest per-card playability census — walks HLS one level deep,
// checks magic bytes for direct files, classifies every failure.
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const file = process.argv[2] || '/tmp/t146_ds_series.json';
const j = JSON.parse(fs.readFileSync(file, 'utf8'));
const streams = j.streams || [];

async function probeCard(s) {
  const url = s.url || s.externalUrl;
  if (!url) return { verdict: 'NO-URL' };
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(9000) });
    const ct = r.headers.get('content-type') || '';
    if (r.status === 429 || r.status >= 500) return { verdict: `HTTP-${r.status}`, ct };
    const body = r.status >= 300 && r.status < 400 ? '' : await r.text();
    if (body.includes('#EXTM3U')) {
      if (body.includes('#EXT-X-STREAM-INF')) {
        // master → first variant
        const lines = body.split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes('#EXT-X-STREAM-INF')) {
            const next = lines[i + 1]?.trim();
            if (next && !next.startsWith('#')) {
              const abs = new URL(next, url).href;
              const r2 = await fetch(abs, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
              const b2 = await r2.text();
              if (r2.status !== 200 || !b2.includes('#EXTM3U')) return { verdict: `VARIANT-${r2.status}`, ct };
              // media playlist: check first segment + count
              const segM = b2.split('\n').find(l => l.trim() && !l.startsWith('#'));
              let segOk = 'no-seg';
              if (segM) {
                const segAbs = new URL(segM.trim(), abs).href;
                const sr = await fetch(segAbs, { headers: { 'user-agent': UA, range: 'bytes=0-1023' }, signal: AbortSignal.timeout(8000) });
                segOk = `seg-${sr.status}`;
              }
              const extinf = [...b2.matchAll(/#EXTINF:([\d.]+)/g)].map(m => parseFloat(m[1]));
              const total = extinf.reduce((a, b) => a + b, 0);
              return { verdict: `HLS-OK ${segOk} ${Math.round(total / 60)}min`, ct, variants: 1 };
            }
          }
        }
        return { verdict: 'MASTER-EMPTY' };
      }
      // media playlist directly
      const segM = body.split('\n').find(l => l.trim() && !l.startsWith('#'));
      let segOk = 'no-seg';
      if (segM) {
        const segAbs = new URL(segM.trim(), url).href;
        const sr = await fetch(segAbs, { headers: { 'user-agent': UA, range: 'bytes=0-1023' }, signal: AbortSignal.timeout(8000) });
        segOk = `seg-${sr.status}`;
      }
      const extinf = [...body.matchAll(/#EXTINF:([\d.]+)/g)].map(m => parseFloat(m[1]));
      const total = extinf.reduce((a, b) => a + b, 0);
      return { verdict: `HLS-OK ${segOk} ${Math.round(total / 60)}min`, ct };
    }
    // non-HLS: sniff magic bytes
    const buf = Buffer.from(body.slice(0, 64), 'binary');
    const head = buf.slice(0, 12).toString('latin1');
    if (/text\/html/i.test(ct) || head.includes('<html') || head.includes('<!DOCTYPE')) return { verdict: 'HTML-NOT-VIDEO', ct };
    return { verdict: `DATA-${r.status}`, ct };
  } catch (e) {
    return { verdict: 'FAIL: ' + (e.message || '').slice(0, 50) };
  }
}

const srcOf = (s) => {
  const m = (s.name || '').match(/·\s*([^·]+)$/);
  let t = m ? m[1].trim() : (s.name || '?').split('·').pop().trim();
  return t.replace(/ Nuvio$| Direct$| Megaplay$| Anime$| · 📥$/i, '').trim() || t;
};

const results = [];
for (const s of streams) {
  const src = srcOf(s);
  const r = await probeCard(s);
  results.push({ src, title: (s.title || '').split('\n')[0].slice(0, 38), url: (s.url || '').slice(0, 60), ...r });
  console.log(`[${src.padEnd(16)}] ${r.verdict.padEnd(28)} ${(r.ct || '').slice(0, 24).padEnd(24)} ${results[results.length - 1].title}`);
}
console.log('\n── verdict summary ──');
const byVerdict = new Map();
for (const r of results) {
  const key = r.verdict.replace(/seg-\d+/, 'seg-N').replace(/\d+min/, 'Nmin');
  byVerdict.set(key, (byVerdict.get(key) || 0) + 1);
}
for (const [v, n] of [...byVerdict.entries()].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(3), v);
