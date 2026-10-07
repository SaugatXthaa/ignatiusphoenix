// Task 165: FrameX + IMDbPlay live quality census for Inception
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

// FrameX
const fx = require_('/home/z/my-project/phoenix-analysis/src/nuvio/framextv.cjs');
const fxKey = Object.keys(fx);
console.log('framextv exports:', fxKey.join(','));
const getStreams = fx.getStreams || fx.fetchStreams || fx.fetch;
if (getStreams) {
  try {
    const streams = await getStreams('27205', 'movie', null, null);
    const qs = {};
    for (const s of (streams || [])) qs[s.quality] = (qs[s.quality] || 0) + 1;
    console.log('FrameX Inception qualities:', JSON.stringify(qs), `total=${(streams || []).length}`);
    const fourK = (streams || []).find(s => /2160|4k/i.test(s.quality || ''));
    if (fourK) console.log('  4K sample:', (fourK.url || '').slice(0, 90));
  } catch (e) { console.log('FrameX FAIL:', String(e).slice(0, 80)); }
}
