// Task 616: gotaku episodeList/episodeDetail reproduction.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const g = require_('/home/z/my-project/phoenix-analysis/src/nuvio/gotaku.cjs');

(async () => {
  try {
    const eps = await g.episodeList('vbhgad');
    console.log('episodeList(vbhgad):', eps.length, eps.slice(0, 3).map(e => `${e.id}:${e.number}`));
    if (eps.length) {
      const ep = eps.find(x => parseInt(x.number, 10) === 1) || eps[0];
      console.log('E1 row:', ep.id, ep.number, ep.name);
      try {
        const flags = await g.episodeDetail(ep.id);
        console.log('episodeDetail:', flags ? Object.keys(flags) : null);
      } catch (e) { console.log('episodeDetail ERROR:', e.message); }
    }
  } catch (e) { console.log('episodeList ERROR:', e.message); }
})();
