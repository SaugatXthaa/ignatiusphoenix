// Task 619 — live end-to-end driver for the cinesrc transport (measure-only,
// never shipped). Mirrors the probe validations: movie + tv lanes, master
// validation, honest no-stream verdicts.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const cinesrc = require_('/home/z/my-project/phoenix-analysis/src/nuvio/cinesrc.cjs');

const t0 = Date.now();
const target = {
  tmdb: process.argv[2] || '27205',
  type: process.argv[3] || 'movie',
  season: process.argv[4] || null,
  episode: process.argv[5] || null,
};
console.log(`[driver] target`, target);
try {
  const lanes = await cinesrc.getStreams(target);
  console.log(`[driver] ${lanes.length} lane(s) in ${Date.now() - t0}ms`);
  for (const lane of lanes) {
    console.log(`  - provider=${lane.provider} name=${lane.name} height=${lane.height} master=${lane.master}`);
  }
  if (lanes.length) {
    const v = await cinesrc.validateMaster(lanes[0].master);
    console.log(`[driver] master re-validation: height=${v.height} OK`);
  }
} catch (e) {
  console.error('[driver] FAILED:', e?.message || e);
  process.exit(1);
}
process.exit(0);
