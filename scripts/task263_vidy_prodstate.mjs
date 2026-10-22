// Task 263 — prod-side vidy state: 3 rounds of /debug/source/vidy (movie)
// + prod rawfetch to /seed (is the window open from Render's egress right now?)
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function j(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(opts.timeout || 60000) });
  const t = await r.text();
  try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, text: t.slice(0, 200) }; }
}

// 1) is the seed window open from prod egress?
for (let i = 1; i <= 3; i++) {
  const r = await j(`${BASE}/debug/rawfetch?url=${encodeURIComponent('https://api.wecollege.net/seed?mediaId=27205')}`);
  const body = r.json?.body ?? r.json?.text ?? JSON.stringify(r.json).slice(0, 120);
  log(`rawfetch seed #${i}: status=${r.json?.status ?? r.status} body=${String(body).slice(0, 100)}`);
  await new Promise((x) => setTimeout(x, 2000));
}

// 2) three debug rounds through the real wrapper (bypasses source cache)
for (let i = 1; i <= 3; i++) {
  const r = await j(`${BASE}/debug/source/vidy?type=movie&id=tmdb:27205`, { timeout: 90000 });
  const d = r.json || {};
  log(`debug #${i}: count=${d.count} err=${d.error || 'none'} ${d.durationMs || '?'}ms`);
  (d.logs || []).slice(-6).forEach((l) => log('   log:', String(l).slice(0, 160)));
  (d.results || []).slice(0, 3).forEach((s) => log('   card:', (s.title || s.name || '').slice(0, 90)));
  await new Promise((x) => setTimeout(x, 15000));
}
