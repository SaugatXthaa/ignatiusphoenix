// Task 622 — LANE 2 part 4: END-TO-END minimal-fix replica.
// video page → api.anivideo.net iframe (Sec-Fetch-Dest: iframe ctx) →
// jwplayer file: .m3u8 → CDN probe (header matrix) → segment probe.
// Run for SUB (104543), DUB (110794998) and a latest episode id.
"use strict";

const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const UA_LANE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const BASE = 'https://animesdigital.org';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOne(url, { ua = UA_DESKTOP, headers = {} } = {}) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({
      url, http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': ua, Accept: '*/*', 'Accept-Language': 'pt-BR,pt;q=0.9', ...headers },
      throwHttpErrors: false, timeout: { request: 15000 }, followRedirect: false,
    });
    return { status: r.statusCode, location: r.headers.location || null, body: String(r.body || ''), ct: r.headers['content-type'] || '' };
  } catch (e) {
    return { status: -1, location: null, body: '', ct: '', err: e.code || e.message };
  }
}

async function extractEpisode(id) {
  console.log(`\n########## episode id ${id} ##########`);
  const vp = await fetchOne(`${BASE}/video/a/${id}/`);
  if (vp.status !== 200) { console.log('video page', vp.status, vp.err); return; }
  const iframe = vp.body.match(/<iframe[^>]+src=["'](https?:\/\/api\.anivideo\.net[^"']+)["']/i)?.[1];
  console.log('step1 anivideo iframe:', iframe ? iframe.slice(0, 60) + '…' : 'MISSING');
  if (!iframe) return;

  const ok = await fetchOne(iframe, {
    ua: UA_LANE,
    headers: { Referer: `${BASE}/video/a/${id}/`, 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' },
  });
  if (ok.status !== 200) { console.log('step2 player page', ok.status); return; }
  const raw = ok.body.match(/file:\s*"((?:[^"\\]|\\.)+)"/)?.[1]?.replace(/\\\//g, '/');
  console.log('step3 jwplayer file:', raw || 'NOT FOUND');
  if (!raw) return;

  // CDN header matrix
  for (const [label, hs] of [
    ['no-referer', {}],
    ['referer site', { Referer: BASE + '/' }],
    ['referer player', { Referer: 'https://api.anivideo.net/' }],
  ]) {
    const m = await fetchOne(raw, { headers: hs });
    console.log(`step4 m3u8 (${label}) → ${m.status} ct=${m.ct.slice(0, 40)} ${m.body.startsWith('#EXTM3U') ? '#EXTM3U ✓' : 'body0: ' + m.body.slice(0, 60).replace(/\s+/g, ' ')} [${m.body.length}b]`);
    if (m.status === 200 && m.body.startsWith('#EXTM3U')) {
      const lines = m.body.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      console.log(`   variant lines: ${lines.length}; first: ${lines[0] || '(none)'}`);
      // probe the first variant (may be a media playlist directly)
      const variantUrl = lines[0] ? new URL(lines[0], raw).href : null;
      if (variantUrl) {
        const v = await fetchOne(variantUrl, { headers: hs });
        const segs = v.body.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
        console.log(`   variant → ${v.status} ${v.body.startsWith('#EXTM3U') ? 'media playlist' : '(not m3u8)'}; segments listed: ${segs.length}; first: ${segs[0] || '-'}`);
        if (segs[0]) {
          const segUrl = new URL(segs[0], variantUrl).href;
          const s = await fetchOne(segUrl, { headers: hs });
          console.log(`   segment → ${s.status} ct=${s.ct.slice(0, 30)} [${s.body.length}b]`);
        }
      }
      return { raw, worksWith: label };
    }
    await sleep(2500);
  }
  return null;
}

async function main() {
  const r1 = await extractEpisode('104543'); // S1E1 SUB (the sweep's failing id)
  await sleep(3000);
  const r2 = await extractEpisode('110794998'); // S1E1 DUB
  await sleep(3000);

  // a latest episode id from the anime page list (newest-first)
  const page = await fetchOne(BASE + '/anime/a/sousounof004');
  const ids = [...new Set([...page.body.matchAll(/animesdigital\.org\/video\/a\/([0-9]+)/gi)].map((m) => m[1]))];
  console.log('\nanime page video ids:', ids.length, 'newest:', ids.slice(0, 3));
  await sleep(2500);
  if (ids.length) await extractEpisode(ids[0]);

  console.log('\n=== VERDICT SUMMARY ===');
  console.log('104543 →', JSON.stringify(r1));
  console.log('110794998 →', JSON.stringify(r2));
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
