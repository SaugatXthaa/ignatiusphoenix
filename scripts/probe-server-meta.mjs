// probe-server-meta.mjs — ground truth for the {stream.server} fix.
// Wires StreamResolver EXACTLY like src/index.js:114-116:
//   createSources(fetcher) → createExtractors(fetcher, logger) →
//   ExtractorRegistry(logger, extractors) → StreamResolver(logger, registry, fetcher)
// then resolves Inception (tt1375666) against the user-named sources and
// dumps, per card, every meta field the formatter's serverValue chain reads:
//   serverName | extractorLabel | provider | subSource | sourceLabel
// so we SEE which sources stamp what — and which render void.
import { readFileSync } from 'node:fs';
try {
  for (const rawLine of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const mEnv = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!mEnv) continue;
    let val = mEnv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (val) process.env[mEnv[1]] = val;
  }
} catch { /* no .env.local */ }

import { createSources } from '../src/source/index.js';
import { createExtractors } from '../src/extractor/index.js';
import { ExtractorRegistry } from '../src/extractor/ExtractorRegistry.js';
import { StreamResolver } from '../src/utils/StreamResolver.js';
import { Fetcher } from '../src/utils/Fetcher.js';
import { ImdbId } from '../src/utils/id.js';

const logger = { info: (...a) => console.log("[i]", ...a), warn: (...a) => console.log("[warn]", ...a), error: (...a) => console.log("[err]", ...a), debug: () => {}, trace: () => {} };
const fetcher = new Fetcher(logger);
const sources = createSources(fetcher);
const extractors = createExtractors(fetcher, logger);
const extractorRegistry = new ExtractorRegistry(logger, extractors);
const resolver = new StreamResolver(logger, extractorRegistry, fetcher);

const IDS = ['4khdhubone', 'cinewave', 'cinejoyaio', 'nxsha', 'moviesdrivev2', 'dexter'];
const byId = new Map(sources.map((s) => [s.id, s]));
const picked = IDS.map((id) => byId.get(id)).filter(Boolean);
console.log(`picked ${picked.length}/${IDS.length}: ${picked.map((s) => s.id).join(', ')}`);

const ctx = {
  hostUrl: new URL('http://127.0.0.1:7100'),
  id: 'probe-server-meta',
  ip: '127.0.0.1',
  config: { multi: 'on', en: 'on' },
  addonConfig: {},
};

const FIELDS = ['serverName', 'extractorLabel', 'provider', 'subSource', 'sourceLabel'];
const result = await resolver.resolve(ctx, picked, 'movie', ImdbId.fromString('tt1375666'));
const streams = result.streams || [];
const timings = resolver._lastSourceTimings || [];
for (const t of timings) console.log(`  timing: ${t.id} ${t.status} ${t.count} cards ${t.durationMs}ms`);
console.log(`\ntotal streams: ${streams.length}\n`);

for (const s of streams) {
  const meta = (s._src && s._src.meta) || {};
  const url = (s._src && s._src.url && s._src.url.href) || '';
  let host = '?';
  try { host = new URL(url).hostname; } catch {}
  const vals = FIELDS.map((f) => `${f}=${meta[f] ?? '·'}`).join(' | ');
  console.log(`- ${host}`);
  console.log(`    ${vals}`);
}
