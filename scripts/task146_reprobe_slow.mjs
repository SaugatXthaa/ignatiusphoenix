#!/usr/bin/env node
// Re-probe the timeout class with 25s patience — separate slow from dead
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const j = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/t146_ds_series.json', 'utf8'));

// candidates: known timeout hosts
const HOSTS = ['toroplay', 'cheaptruckrepairs', 'vidbolt', 'bakayaro', 'googleusercontent', 'hakunaymatata'];
const seen = new Set();
for (const s of j.streams || []) {
  const url = s.url || s.externalUrl || '';
  if (!HOSTS.some(h => url.includes(h))) continue;
  const key = url.split('?')[0].slice(0, 80);
  if (seen.has(key)) continue;
  seen.add(key);
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(25000) });
    const ct = r.headers.get('content-type') || '';
    const body = r.status >= 300 && r.status < 400 ? '' : await r.text();
    const isHls = body.includes('#EXTM3U');
    let extra = '';
    if (isHls && body.includes('#EXT-X-STREAM-INF')) {
      const lines = body.split('\n');
      const idx = lines.findIndex(l => l.includes('#EXT-X-STREAM-INF'));
      const v = lines[idx + 1]?.trim();
      if (v && !v.startsWith('#')) {
        try {
          const r2 = await fetch(new URL(v, url).href, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
          const b2 = await r2.text();
          extra = ` variant:${r2.status}${b2.includes('#EXTM3U') ? '-m3u8' : ''}`;
        } catch (e) { extra = ' variant-FAIL:' + e.message.slice(0, 30); }
      }
    }
    console.log(`${String(Math.round((Date.now() - t0) / 100) / 10).padStart(5)}s HTTP ${r.status} ${(isHls ? 'HLS' : ct.slice(0, 26)).padEnd(26)} ${extra.padEnd(20)} ${key.slice(0, 70)}`);
  } catch (e) {
    console.log(`${String(Math.round((Date.now() - t0) / 100) / 10).padStart(5)}s TIMEOUT/FAIL ${e.message.slice(0, 40)} ${key.slice(0, 70)}`);
  }
}
