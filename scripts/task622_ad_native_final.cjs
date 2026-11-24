// Task 622 — LANE 2 final: (a) prove the fix works with the provider's OWN
// transport (native fetch, not got) — minimal header set for the anivideo gate;
// (b) DUB episode end-to-end (follow the /video/a/<id> → no-slash redirect).
"use strict";

const UA_LANE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const BASE = 'https://animesdigital.org';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function nf(url, headers = {}) {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': UA_LANE, Accept: 'text/html,*/*;q=0.8', 'Accept-Language': 'pt-BR,pt;q=0.9', ...headers }, signal: AbortSignal.timeout(15000) });
  const t = await r.text();
  return { status: r.status, body: t };
}

async function main() {
  // (a) minimal header matrix with NATIVE fetch (the provider's transport)
  const vp = await nf(BASE + '/video/a/104543/');
  const iframe = vp.body.match(/<iframe[^>]+src=["'](https?:\/\/api\.anivideo\.net[^"']+)["']/i)?.[1];
  console.log('native-fetch video page:', vp.status, '| iframe found:', !!iframe);
  const combos = [
    ['UA only', {}],
    ['UA + Sec-Fetch-Dest:iframe', { 'Sec-Fetch-Dest': 'iframe' }],
    ['UA + Dest + Mode', { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Mode': 'navigate' }],
    ['UA + Dest + Site + Mode + Referer', { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', Referer: BASE + '/video/a/104543/' }],
  ];
  let m3u8 = null;
  for (const [label, hs] of combos) {
    await sleep(2500);
    const r = await nf(iframe, hs);
    const file = r.body.match(/file:\s*"((?:[^"\\]|\\.)+)"/)?.[1]?.replace(/\\\//g, '/');
    console.log(`native-fetch anivideo [${label}] → ${r.status}${file ? ' file=' + file.slice(0, 70) : ''}`);
    if (file && !m3u8) m3u8 = file;
  }

  if (m3u8) {
    await sleep(2500);
    const plain = await nf(m3u8);
    console.log(`\nm3u8 no-referer → ${plain.status}`);
    await sleep(2500);
    const refd = await nf(m3u8, { Referer: BASE + '/' });
    console.log(`m3u8 Referer:${BASE}/ → ${refd.status} ${refd.body.startsWith('#EXTM3U') ? '#EXTM3U ✓ segments=' + refd.body.split('\n').filter((l) => l.trim() && !l.startsWith('#')).length : refd.body.slice(0, 80)}`);
  }

  // (b) DUB end-to-end with native fetch (redirect follow)
  await sleep(2500);
  const dub = await nf(BASE + '/video/a/110794998/');
  const dubTitle = (dub.body.match(/<title>([^<]{0,120})/)?.[1] || '').trim();
  const dubIframe = dub.body.match(/<iframe[^>]+src=["'](https?:\/\/api\.anivideo\.net[^"']+)["']/i)?.[1];
  console.log(`\nDUB /video/a/110794998 (follow) → ${dub.status} "${dubTitle}" iframe=${dubIframe ? 'yes' : 'NO'}`);
  if (dubIframe) {
    await sleep(2500);
    const dp = await nf(dubIframe, { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', Referer: BASE + '/video/a/110794998' });
    const df = dp.body.match(/file:\s*"((?:[^"\\]|\\.)+)"/)?.[1]?.replace(/\\\//g, '/');
    console.log(`DUB anivideo player → ${dp.status} file=${df || 'NOT FOUND'}`);
    if (df) {
      await sleep(2500);
      const dm = await nf(df, { Referer: BASE + '/' });
      console.log(`DUB m3u8 → ${dm.status} ${dm.body.startsWith('#EXTM3U') ? '#EXTM3U ✓ segments=' + dm.body.split('\n').filter((l) => l.trim() && !l.startsWith('#')).length : dm.body.slice(0, 80)}`);
    }
  }

  console.log('\nDONE lane2 final');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
