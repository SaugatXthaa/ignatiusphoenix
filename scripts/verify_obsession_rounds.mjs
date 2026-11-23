// Task 616 evidence collector: reproduce the owner's 5-refresh pattern on live
// production with THEIR manifest uuid, movie Obsession tmdb:1339713.
// Records wall time, stream count, distinct source labels per round + label
// presence for the named sources. Read-only observation of the real /stream
// route (the exact URL shape the player uses). Local-only output.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const ID = process.argv[2] || 'tmdb:1339713';
const TYPE = process.argv[3] || 'movie';
const ROUNDS = parseInt(process.argv[4] || '5', 10);

const labelOf = (s) => {
  const n = String(s.name || '');
  // cards use "SourceName ..." shapes; take the first token, strip
  const m = n.match(/^([^\s·•+|]+)/);
  return (m ? m[1] : n).trim();
};

const run = async () => {
  const out = [];
  for (let r = 1; r <= ROUNDS; r++) {
    const t0 = Date.now();
    const url = `${BASE}/stremio/${UUID}/stream/${TYPE}/${encodeURIComponent(ID)}.json`;
    let streams = [];
    let http = 0;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      http = res.status;
      const j = await res.json().catch(() => ({}));
      streams = Array.isArray(j.streams) ? j.streams : [];
    } catch (e) {
      console.log(`R${r}: ERROR ${e.message}`);
      out.push({ round: r, error: e.message, wallMs: Date.now() - t0 });
      continue;
    }
    const wallMs = Date.now() - t0;
    const labels = {};
    for (const s of streams) {
      const l = labelOf(s);
      labels[l] = (labels[l] || 0) + 1;
    }
    const distinct = Object.keys(labels);
    const named = ['vivarium', '4khdhub', 'movieshunt', 'peckle', 'cinewave', 'antarctica', 'uhdmovies', 'hdhub4uv2'];
    const presence = Object.fromEntries(named.map(n => [n, (labels[n] || 0)]));
    console.log(`R${r}: HTTP ${http} wall ${wallMs}ms streams=${streams.length} distinctSources=${distinct.length}`);
    console.log(`    labels: ${distinct.slice(0, 40).join(', ')}`);
    console.log(`    named: ${JSON.stringify(presence)}`);
    out.push({ round: r, http, wallMs, count: streams.length, distinctSources: distinct.length, labels, presence });
    if (r < ROUNDS) await new Promise(res => setTimeout(res, 2500));
  }
  const fs = await import('node:fs');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const path = `/tmp/obsession_rounds_${stamp}.json`;
  fs.writeFileSync(path, JSON.stringify(out, null, 2));
  console.log(`saved ${path}`);
};
run();
