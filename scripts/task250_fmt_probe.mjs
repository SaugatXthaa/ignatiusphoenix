// Task 250 — prod formatter preview probe (dense-token template).
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const name = '{quality} · {source} · {lang}';
const description = '{title} ({year}) S{season}E{episode} — {codec} · {audio} · {size} · {provider} | {fullTitle} | {addonName}';
const r = await fetch(`${BASE}/api/formatter-preview`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name, description }),
});
const j = await r.json();
console.log('status:', r.status, 'ok:', j.ok);
if (j.ok) {
  console.log('keys:', Object.keys(j));
  for (const k of Object.keys(j)) {
    const v = j[k];
    if (Array.isArray(v)) console.log(`${k}[${v.length}]:`, JSON.stringify(v[0]).slice(0, 400));
    else if (typeof v === 'object' && v) console.log(`${k}:`, JSON.stringify(v).slice(0, 400));
    else console.log(`${k}:`, String(v).slice(0, 200));
  }
  const txt = JSON.stringify(j);
  const unsub = txt.match(/\{[a-zA-Z._]+\}/);
  console.log('unsubstituted tokens left:', unsub ? unsub[0] : 'none');
} else {
  console.log('err:', j.error);
}
