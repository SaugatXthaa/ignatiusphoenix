// AsianTV source — live chain probe (real Fetcher, real upstream API).
// Exercises: TMDB name/year → search → match → detail → episode → servers →
// mirrors → master validation → cards. Prints playable verification per card.
import { Fetcher } from '/home/z/my-project/phoenix-analysis/src/utils/Fetcher.js';
import { createSources } from '/home/z/my-project/phoenix-analysis/src/source/index.js';

const fetcher = new Fetcher(console);
const sources = createSources(fetcher);
const asianTV = sources.find((s) => s.id === 'asiantv');
if (!asianTV) {
  console.error('FAIL: asiantv not registered; total sources =', sources.length);
  process.exit(1);
}
console.log('registered ✓  id=asiantv label=AsianTV tags=', asianTV.tags, 'contentTypes=', asianTV.contentTypes);

const ctx = { hostUrl: 'http://127.0.0.1:7156', addonConfig: null, log: () => {} };

async function probe(label, type, id) {
  const t0 = Date.now();
  try {
    const cards = await asianTV.handleInternal(ctx, type, id);
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`\n=== ${label} (${type} ${id}) → ${cards.length} cards in ${dt}s ===`);
    for (const c of cards) {
      console.log(`  url: ${c.url.href.slice(0, 96)}...`);
      console.log(`  title: ${c.meta.title}`);
      console.log(`  height=${c.meta.height ?? '?'} server=${c.meta.serverName} country=${JSON.stringify(c.meta.countryCodes)} format=${c.format}`);
      // live playability: master → variant → first segment byte check
      try {
        const base = new URL(c.url.href);
        const masterText = await (await fetch(c.url.href, { headers: { 'User-Agent': 'Mozilla/5.0' } })).text();
        const ok = masterText.trim().startsWith('#EXTM3U');
        // master carries a RELATIVE variant (hdplay.m3u8?...) — resolve it
        const variantLine = masterText.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
        let segOk = false, bytes = 0;
        if (variantLine) {
          const variantUrl = new URL(variantLine, base).href;
          const variantText = await (await fetch(variantUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } })).text();
          const seg = variantText.split('\n').map((l) => l.trim()).find((l) => l.startsWith('http'));
          if (seg) {
            const r = await fetch(seg, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            const buf = Buffer.from(await r.arrayBuffer());
            bytes = buf.length;
            segOk = r.status === 200 && buf[0] === 0x47 && buf[188] === 0x47;
          }
        }
        console.log(`  verify: master=${ok ? 'OK' : 'BAD'} segment=${segOk ? `MPEG-TS ${bytes}B` : 'BAD'}`);
      } catch (e) {
        console.log('  verify: ERROR', String(e).slice(0, 80));
      }
    }
    return cards.length;
  } catch (e) {
    console.log(`\n=== ${label} → ERROR: ${String(e).slice(0, 200)}`);
    return 0;
  }
}

const movieCount = await probe('Ne Zha (movie, tmdb direct)', 'movie', { id: 615453 });
const seriesCount = await probe('Beauty and Mr. Romantic E1 (series, tmdb direct)', 'series', { id: 242503, season: 1, episode: 1 });
console.log(`\nSUMMARY movie=${movieCount} series=${seriesCount}`);
