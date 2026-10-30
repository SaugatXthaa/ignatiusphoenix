#!/usr/bin/env node
// run-14 wave-3 scanner — RECREATED + committed (run-14 wave 4).
// The original lived repo-external and died with a sandbox reset; per the
// standing "records survive resets" directive the scanner is now a repo
// fixture. It performs the RAW pass of the wave-3 unbounded-body sweep over
// the swept surface (src/extractor, src/source, src/nuvio) and emits JSON:
//   { detail: { "<repo-relative file>": [ { line, text } ] } }
// The task355 fixture re-triages the raw hits (comments / cheerio DOM reads /
// nxsha kill-capped stdout) and asserts ZERO real unbounded body reads remain.
// Raw-pass triage rules (recorded in worklog §352):
//   - lines calling the bounded reader family are BY CONSTRUCTION capped
//     (boundedFetchText/Json/Bytes, boundedProbeText/Fetch/Bytes,
//     boundedGotBuffer/Text) — not raw hits;
//   - `res.body.cancel()` discard reads are not buffered reads;
//   - `clone()` tee shapes ride the tee safely (megaplay clone-json);
//   - nxsha's curl sniff writes to the 256KiB-kill temp file (Task 291).
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIRS = ['src/extractor', 'src/source', 'src/nuvio'];
// The wave-3 class is the fetch-Response BODY READ: the .text() / .json() /
// .arrayBuffer() / .blob() METHOD calls that materialize the whole body in
// memory. (Got-family responses carry a pre-buffered `.body` PROPERTY — those
// ride the dial-level boundedGotBuffer bar, not this class; the reader
// accumulators were R14-17's separate class, closed with inline 12MB caps.)
// The bounded-reader codemod swapped the real sites to boundedFetch*, so what
// remains raw here is: comment mentions (triaged), cheerio DOM reads
// (triaged), tee/clone shapes and any true leftover.
const BODY_READ_RE = /\.(text|json|arrayBuffer|blob)\(\)/;
const BOUNDED_RE = /boundedFetch(?:Text|Json|Bytes)|boundedProbe(?:Text|Fetch|Bytes)|boundedGot(?:Buffer|Text)/;
const NXSHA_STDOUT_RE = /\bwout\b/;

const detail = {};
for (const dir of DIRS) {
  const abs = path.join(ROOT, dir);
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(mjs|js|cjs)$/.test(entry.name)) continue;
    const rel = `${dir}/${entry.name}`;
    const src = fs.readFileSync(path.join(abs, entry.name), 'utf8').split('\n');
    const hits = [];
    for (let i = 0; i < src.length; i++) {
      const line = src[i];
      if (!BODY_READ_RE.test(line)) continue;
      if (BOUNDED_RE.test(line)) continue;          // capped at the call site
      if (rel === 'src/nuvio/nxsha.cjs' && NXSHA_STDOUT_RE.test(line)) continue; // 256KiB-kill temp file
      hits.push({ line: i + 1, text: line.trim().slice(0, 200) });
    }
    if (hits.length) detail[rel] = hits;
  }
}
process.stdout.write(JSON.stringify({ detail }));
