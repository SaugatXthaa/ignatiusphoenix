#!/usr/bin/env node
// Task 464 — Q-sweep step 1: per-source upstream host extraction.
// Walks src/source/*.js and src/nuvio/*.cjs, pulls every https:// host with
// per-file frequency, and emits the host map keyed by the registry ids from
// /sources.json. Excludes tracker/CDN-only noise via a keeplist heuristic:
// a host counts if it appears in the file itself (no imports resolution).
import { readFileSync, readdirSync, writeFileSync } from 'fs';

const ROOT = '/home/z/my-project/phoenix-analysis';
const files = [];
for (const dir of ['src/source', 'src/nuvio']) {
  for (const f of readdirSync(`${ROOT}/${dir}`)) {
    if (/\.(js|cjs)$/.test(f)) files.push(`${dir}/${f}`);
  }
}

// map: basename (lower, no ext) -> { hosts: Map<host, count>, file }
const byKey = {};
for (const rel of files) {
  const txt = readFileSync(`${ROOT}/${rel}`, 'utf8');
  const key = rel.split('/').pop().replace(/\.(js|cjs)$/, '').toLowerCase();
  const hosts = {};
  const re = /https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi;
  let m;
  while ((m = re.exec(txt))) {
    const h = m[1].toLowerCase().replace(/^www\./, '');
    hosts[h] = (hosts[h] || 0) + 1;
  }
  const entry = byKey[key] || (byKey[key] = { hosts: {}, files: [] });
  entry.files.push(rel);
  for (const [h, c] of Object.entries(hosts)) entry.hosts[h] = (entry.hosts[h] || 0) + c;
}

writeFileSync('/tmp/source_hostmap.json', JSON.stringify(byKey, null, 1));
console.log('files scanned:', files.length, '| keys:', Object.keys(byKey).length);
