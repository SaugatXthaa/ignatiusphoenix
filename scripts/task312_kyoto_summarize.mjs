// Task 312 — summarize kyoto responses + probe the actual payload URLs.
import fs from 'fs';

const j = JSON.parse(fs.readFileSync('/tmp/task312_kyoto_probes.json', 'utf8'));
const lines = [];
for (const e of j) {
  lines.push(`\n===== ${e.name} -> ${e.status} (${e.ms}ms) =====`);
  if (e.json && typeof e.json === 'object') {
    lines.push('keys: ' + Object.keys(e.json).join(','));
    for (const [k, v] of Object.entries(e.json)) {
      if (Array.isArray(v)) {
        lines.push(`${k}: ARRAY[${v.length}]`);
        v.slice(0, 3).forEach((x, i) => lines.push(`  [${i}] ` + JSON.stringify(x).slice(0, 220)));
      } else if (v && typeof v === 'object') {
        lines.push(`${k}: OBJ keys=` + Object.keys(v).slice(0, 12).join(','));
      } else {
        lines.push(`${k}: ${JSON.stringify(v)}`);
      }
    }
  } else if (e.body) {
    lines.push('body: ' + e.body.slice(0, 300).replace(/\s+/g, ' '));
  }
}
fs.writeFileSync('/tmp/task312_kyoto_summary.txt', lines.join('\n'));
console.log('written');

// collect distinct source-ish URLs (non-subtitle) from the first successful response
const ok = j.find((e) => e.name === 'kyoto anilist+ep' && e.json);
const out = { sources: [], subtitles: 0 };
const walk = (o, path) => {
  if (!o || typeof o !== 'object') return;
  if (Array.isArray(o)) { o.forEach((x) => walk(x, path)); return; }
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string' && v.startsWith('http') && k !== 'url' && !/subtitle/i.test(path)) {
      // candidate
    }
    if (k === 'url' && typeof v === 'string' && v.startsWith('http') && !/\.vtt|\.srt/i.test(v)) {
      out.sources.push({ path, url: v.slice(0, 300) });
    }
    walk(v, path + '.' + k);
  }
};
walk(ok?.json?.sources ?? ok?.json, '$');
fs.writeFileSync('/tmp/task312_kyoto_sources.json', JSON.stringify(out, null, 1));
console.log('candidate source urls:', out.sources.length);
