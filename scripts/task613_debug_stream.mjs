// Task 613: WHY did replica round2/3 ship at 80s+ with a 45s budget?
// /debug/stream (same code path as /stream, with the replica's stored config)
// returns per-source timings + the adopted budget — read the whole wall.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
import { readFileSync } from 'node:fs';
const creds = JSON.parse(readFileSync('/home/z/my-project/.secrets/task613_account.json', 'utf8'));
const url = `${BASE}/stremio/${creds.uuid}/${encodeURIComponent(creds.encryptedPassword)}/debug/stream?type=movie&id=tt37287335`;
const t0 = Date.now();
const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
const ms = Date.now() - t0;
let j = null; try { j = JSON.parse(rawText); } catch { j = null; }
console.log(`HTTP ${res.status} wall=${ms}ms`);
const rawText = await res.text();
console.log("BODY head:", rawText.slice(0, 1500));
if (!j) { console.log('no json'); process.exit(1); }
const d = j.debug || {};
console.log("RAW-DEBUG:", JSON.stringify(d).slice(0,2000));
console.log(`clientBudgetMs=${d.clientBudgetMs} sourceCount=${d.sourceCount} totalStreams=${d.totalStreams ?? (j.streams || []).length}`);
const keys = Object.keys(d);
console.log('debug keys:', keys.join(','));
// per-source timing
if (Array.isArray(d.sources)) {
  const rows = d.sources.slice().sort((a, b) => (b.ms || 0) - (a.ms || 0));
  console.log(`\nper-source (slowest 25 of ${d.sources.length}):`);
  for (const s of rows.slice(0, 25)) console.log(`  ${String(s.source || s.id || '?').padEnd(18)} ${String(s.ms ?? '?').padStart(7)}ms cards=${s.cards ?? s.count ?? '?'} ${s.error ? 'err=' + String(s.error).slice(0, 40) : ''}`);
  const slow = d.sources.filter(s => (s.ms || 0) > 45000).length;
  console.log(`sources exceeding 45s: ${slow}`);
}
// hydrate/cache info
if (d.cache) console.log('cache:', JSON.stringify(d.cache).slice(0, 400));
if (d.swr) console.log('swr:', JSON.stringify(d.swr).slice(0, 300));
if (d.preRace) console.log('preRace:', JSON.stringify(d.preRace).slice(0, 300));
