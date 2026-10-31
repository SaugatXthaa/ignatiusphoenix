// Task 416 — reproduce the asiantv monitor-vs-debug divergence:
// the monitor's probeBasket runs the whole basket IN PARALLEL (Promise.all),
// while the /debug/source probes that delivered 1 card each were sequential.
// A/B on the REAL AsianTV source + the REAL probeSource:
//   A) parallel basket (the monitor's exact shape) → observe verdicts
//   B) paced sequential (2.5s gaps, the /debug shape) → observe verdicts
// Order A-then-B per run; two runs to separate flap from rate-limit.
import { AsianTV } from '../src/source/AsianTV.js';
import { Fetcher } from '../src/utils/Fetcher.js';
import { probeSource } from '../src/utils/SourceMonitor.js';

const ASIAN = [
  { raw: 'tmdb:93405:1:1', label: 'Squid Game S1E1', type: 'series', tmdb: 93405 },
  { raw: 'tmdb:93405:3:1', label: 'Squid Game S3E1', type: 'series', tmdb: 93405 },
  { raw: 'tmdb:154825:1:1', label: 'Business Proposal S1E1', type: 'series', tmdb: 154825 },
];
const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
const fetcher = new Fetcher(logger);
const src = new AsianTV(fetcher);

async function attempt(tag, mode, gapMs) {
  const t0 = Date.now();
  let out;
  if (mode === 'parallel') {
    out = await Promise.all(ASIAN.map((p) => probeSource(src, p, { timeoutMs: 35000, silent: true }).catch(() => false)));
  } else {
    out = [];
    for (const p of ASIAN) {
      out.push(await probeSource(src, p, { timeoutMs: 35000, silent: true }).catch(() => false));
      await new Promise(r => setTimeout(r, gapMs));
    }
  }
  const wall = Math.round((Date.now() - t0) / 100) / 10;
  console.log(`[${tag}] ${mode} → [${out.join(', ')}] delivers=${out.filter(Boolean).length}/3 (${wall}s)`);
  return out;
}

// A: the monitor's exact shape — parallel basket
await attempt('run1', 'parallel', 0);
await new Promise(r => setTimeout(r, 5000));
// B: the /debug shape — paced sequential
await attempt('run1', 'sequential', 2500);
await new Promise(r => setTimeout(r, 8000));
// repeat to separate flap from rate-limit
await attempt('run2', 'parallel', 0);
await new Promise(r => setTimeout(r, 5000));
await attempt('run2', 'sequential', 2500);
process.exit(0);
