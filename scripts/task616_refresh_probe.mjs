// Task 616 refresh-collapse reproduction: 5 fresh rounds on the owner's manifest
// Usage: node scripts/task616_refresh_probe.mjs <imdbId> <mediaType> [rounds]
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const id = process.argv[2] || 'tt37287335';
const type = process.argv[3] || 'movie';
const rounds = parseInt(process.argv[4] || '5', 10);

function summarize(json) {
  const streams = json.streams || [];
  const bySrc = {};
  for (const s of streams) {
    const m = s.meta || {};
    let label = m.sourceLabel || m.sourceId || '';
    if (!label) {
      const t = String(s.title || '');
      const mm = /\u{1F6F0}\uFE0F?\s*Source ([^\n]+)/u.exec(t) || /Source ([A-Za-z0-9]+)/.exec(t);
      label = mm ? mm[1].trim() : (t.split('\n')[0] || 'unknown').slice(0, 14);
    }
    bySrc[label] = (bySrc[label] || 0) + 1;
  }
  const entries = Object.entries(bySrc).sort((a, b) => b[1] - a[1]);
  return { total: streams.length, sources: entries.length, bySrc: entries };
}

async function round(n) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/stremio/${UUID}/stream/${type}/${id}.json?_r=${Date.now()}-${n}`, {
      signal: AbortSignal.timeout(75000),
    });
    const ms = Date.now() - t0;
    if (!res.ok) return { n, ms, error: `HTTP ${res.status}` };
    const json = await res.json();
    const s = summarize(json);
    console.log(`R${n}: ${ms}ms  total=${s.total}  sources=${s.sources}`);
    console.log(`   ${s.bySrc.map(([k, v]) => `${k}:${v}`).join('  ')}`);
    return s;
  } catch (e) {
    return { n, ms: Date.now() - t0, error: String(e && e.message || e) };
  }
}

(async () => {
  for (let i = 1; i <= rounds; i++) {
    const r = await round(i);
    if (r.error) console.log(`R${i}: ${r.ms}ms  ERROR ${r.error}`);
  }
})();
