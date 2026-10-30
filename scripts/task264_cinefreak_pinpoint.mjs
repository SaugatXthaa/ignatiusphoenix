// Task 264 — in-process pinpointer for the cinefreak silent zero.
// Instantiates the REAL class and calls the REAL chain members directly
// (no fetcher needed for these two methods), printing where it dies.
import { CineFreak } from '../src/source/CineFreak.js';

const cf = new CineFreak(null);

console.log('--- step 1: findDetailPage("Inception","2010") ---');
let detailUrl = null;
try {
  detailUrl = await cf.findDetailPage('Inception', '2010', { season: null });
  console.log('detailUrl:', detailUrl);
} catch (e) {
  console.log('findDetailPage THREW:', e.message);
}

console.log('--- step 2: findDownloadLinks(detailUrl) ---');
if (detailUrl) {
  try {
    const links = await cf.findDownloadLinks(detailUrl);
    console.log('links:', links.length);
    for (const l of links.slice(0, 6)) {
      console.log(' ', l.quality, l.height || '', l.bytes || '', l.cinecloudId ? 'cc:' + l.cinecloudId.slice(0, 18) + '…' : 'v2:' + String(l.v2Token).slice(0, 18) + '…');
    }
    console.log('--- step 3: resolveStreamUrl(first id) ---');
    const first = links.find(l => l.cinecloudId);
    if (first) {
      try {
        const t0 = Date.now();
        const url = await cf.resolveStreamUrl(first.cinecloudId);
        console.log('resolveStreamUrl →', url ? String(url.href || url).slice(0, 110) : 'NULL', '(' + (Date.now() - t0) + 'ms)');
      } catch (e) { console.log('resolveStreamUrl THREW:', e.message); }
    }
  } catch (e) {
    console.log('findDownloadLinks THREW:', e.message);
  }
}
process.exit(0);
