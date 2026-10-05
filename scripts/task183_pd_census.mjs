// Task 183g: pixeldrain 403 census across production titles.
// Harvest pixeldrain IDs from many merged rounds, probe each with
// HEAD → 403-body → /info (Task 181 semantics) and tally the verdict classes.
// Verifies: healthy files ship, captcha-403 → dead, deleted → dead,
// datacenter-403 → /info decides. No regression = no live-video drops.
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TITLES = [
  ['series', 'tt0944947:1:1'], // GoT S1E1 (the historic captcha file title)
  ['movie', 'tt4154796'],      // Endgame (big 4K files)
  ['series', 'tt3581920:1:1'], // The Last of Us S1E1
];

const seen = new Map(); // id → {url, from}
async function harvest(type, id) {
  try {
    const r = await fetch(`${PROD}/stream/${type}/${id}.json`, { signal: AbortSignal.timeout(75000) });
    const j = await r.json();
    for (const s of j.streams || []) {
      const url = s.url || s.externalUrl || '';
      const m = url.match(/pixeldrain\.(?:dev|com)\/api\/file\/([A-Za-z0-9]+)/);
      if (m && !seen.has(m[1])) seen.set(m[1], { url: `https://pixeldrain.dev/api/file/${m[1]}`, from: id, name: (s.name || '') });
    }
  } catch (e) { console.log(`${id}: harvest fail ${e.message.slice(0, 50)}`); }
}

for (const [t, id] of TITLES) { await harvest(t, id); await new Promise(r => setTimeout(r, 2500)); }
console.log(`harvested ${seen.size} unique pixeldrain ids`);

const classes = {};
const rows = [];
let i = 0;
for (const [id, meta] of seen) {
  i++;
  const row = { id, from: meta.from, name: meta.name.slice(0, 48) };
  try {
    const h = await fetch(meta.url, { method: 'HEAD', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
    row.head = h.status;
    if (h.status === 403) {
      const b = await fetch(meta.url, { headers: { 'user-agent': UA, range: 'bytes=0-2047' }, signal: AbortSignal.timeout(8000) });
      const body = await b.text();
      try { await b.body.cancel(); } catch {}
      row.body403 = body.slice(0, 100);
      const ir = await fetch(`${meta.url}/info`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
      row.info = ir.status;
      if (ir.status === 200) {
        try { const j = JSON.parse(await ir.text()); row.mime = j?.mime_type; row.iname = (j?.name || '').slice(0, 40); row.size = j?.size; } catch {}
      }
    }
  } catch (e) { row.err = (e?.message || String(e)).slice(0, 50); }
  const verdict = row.head === 200 || row.head === 206 ? 'alive' : row.head === 404 ? 'dead404' : row.head === 403
    ? ((row.body403 || '').includes('captcha') ? 'captcha403' : row.mime ? `403+info:${row.mime}` : '403plain') : `h${row.head}`;
  row.verdict = verdict;
  classes[verdict] = (classes[verdict] || 0) + 1;
  rows.push(row);
  if (verdict !== 'alive') console.log(`  [${verdict}] ${id} from=${meta.from} ${row.iname || row.body403 || row.err || ''}`);
  if (i % 10 === 0) console.log(`  … ${i}/${seen.size} probed`);
  await new Promise(r => setTimeout(r, 400));
}
console.log('\nclasses:', classes);
console.log(`total: ${rows.length}`);
await (await import('fs/promises')).writeFile('scripts/task183_pd_census.json', JSON.stringify({ at: new Date().toISOString(), classes, rows }, null, 2));
console.log('saved scripts/task183_pd_census.json');
