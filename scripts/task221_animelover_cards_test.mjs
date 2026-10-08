// Task 221: verify AnimeLover's 5 cards play end-to-end through the addon
import { readFileSync } from 'fs';
const d = JSON.parse(readFileSync('/tmp/al_test2.json', 'utf8'));
const BASE = 'http://127.0.0.1:7100';

// The debug results are raw source cards (pre-resolver). Verify each URL class:
for (const [i, r] of (d.results || []).entries()) {
  const url = r.url || '';
  let kind = 'unknown';
  if (/zanora\.xyz\/m3u8-proxy/.test(url)) kind = 'zanora HLS';
  else if (/animetsu\.site\/proxy/.test(url)) kind = 'animetsu proxy';
  else if (/megaplay\.buzz/.test(url)) kind = 'megaplay embed';
  console.log(`\n[${i}] ${kind} :: ${url.slice(0, 90)}`);

  if (kind === 'zanora HLS') {
    // direct upstream fetch (no addon proxy) — does the site's own proxy serve m3u8?
    try {
      const up = await fetch(url, { headers: { Referer: 'https://animelover.site/', Origin: 'https://animelover.site' }, signal: AbortSignal.timeout(20000) });
      const body = await up.text();
      console.log(`    upstream: ${up.status} m3u8=${body.includes('#EXTM3U')} len=${body.length}`);
      if (body.includes('#EXTM3U')) {
        const varLine = body.split('\n').find(l => l.startsWith('#EXT-X-STREAM-INF'));
        console.log('    variants:', varLine ? varLine.slice(0, 120) : 'none', '| RES match:', (body.match(/RESOLUTION=\d+x(\d+)/) || [])[1] || '?');
      }
    } catch (e) { console.log('    upstream ERR', e.message.slice(0, 80)); }
  } else if (kind === 'animetsu proxy') {
    try {
      const up = await fetch(url, { headers: { Referer: 'https://animelover.site/' }, signal: AbortSignal.timeout(20000) });
      const ct = up.headers.get('content-type') || '';
      const body = await up.text();
      console.log(`    upstream: ${up.status} ct=${ct.slice(0, 40)} len=${body.length} isHTML=${body.includes('<html')}`);
    } catch (e) { console.log('    upstream ERR', e.message.slice(0, 80)); }
  } else if (kind === 'megaplay embed') {
    try {
      const up = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Referer: 'https://animelover.site/' }, signal: AbortSignal.timeout(20000) });
      console.log(`    upstream: ${up.status} ct=${(up.headers.get('content-type') || '').slice(0, 40)}`);
    } catch (e) { console.log('    upstream ERR', e.message.slice(0, 80)); }
  }
}
