// Task 567 wiring audit: cross-reference every id the chip JS references against the HTML.
import fs from 'node:fs';

const chip = 'chip/';
const files = [
  { js: 'app.js', html: 'index.html' },
  { js: 'regex.js', html: 'regex.html' },
];

for (const { js, html } of files) {
  const src = fs.readFileSync(chip + js, 'utf8');
  const doc = fs.readFileSync(chip + html, 'utf8');
  const refs = new Set();
  // $('#id') / el('...', '#id') style lookups + getElementById
  for (const m of src.matchAll(/['"]#([a-zA-Z][\w-]*)['"]/g)) refs.add(m[1]);
  for (const m of src.matchAll(/getElementById\(['"]([\w-]+)['"]\)/g)) refs.add(m[1]);
  const hids = new Set();
  for (const m of doc.matchAll(/id="([\w-]+)"/g)) hids.add(m[1]);
  const missing = [...refs].filter((i) => !hids.has(i)).sort();
  console.log(`--- ${js} vs ${html}`);
  console.log('js refs :', [...refs].sort().join(' ') || '(none)');
  console.log('missing :', missing.length ? missing.join(' ') : 'none');
  // elements in html with an id but never referenced in js (informational: static containers ok)
  const jsrc = fs.readFileSync(chip + 'app.js', 'utf8') + fs.readFileSync(chip + 'regex.js', 'utf8') + fs.readFileSync(chip + 'catalog.js', 'utf8') + fs.readFileSync(chip + 'embed-bridge.js', 'utf8');
  const unused = [...hids].filter((i) => !jsrc.includes(i));
  console.log('html-only ids (never in any chip js):', unused.length ? unused.join(' ') : 'none');
}
