// Task 613: WHY does /subtitle-file 404 for every ref? Read X-Subtitle-Error
// + decode the ref (sid truncated per security law). Compare the replica
// account install (two-segment) vs the owner's one-segment account URL.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
import { readFileSync } from 'node:fs';
const creds = JSON.parse(readFileSync('/home/z/my-project/.secrets/task613_account.json', 'utf8'));
const inst = `${BASE}/stremio/${creds.uuid}/${encodeURIComponent(creds.encryptedPassword)}`;
const OWNER = `${BASE}/stremio/2413105f-bc18-4c58-9c1e-b4bd198d5087`;

function decodeRef(u) {
  try {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/.exec(String(u || ''));
    if (!m) return null;
    return JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
  } catch { return null; }
}
const trunc = (v) => String(v ?? '').slice(0, 10) + (String(v ?? '').length > 10 ? '…' : '');
const safeRef = (r) => r && JSON.stringify({ p: r.p, l: trunc(r.l), k: trunc(r.k), pr: r.pr, ln: r.ln, a: r.a ? { p: r.a.p, l: trunc(r.a.l), k: trunc(r.a.k) } : undefined, b: r.b ? { p: r.b.p, l: trunc(r.b.l), k: trunc(r.b.k) } : undefined, src: r.src ? { p: r.src.p, l: trunc(r.src.l), k: trunc(r.src.k) } : undefined, to: r.to });

async function one(label, subsUrl) {
  const res = await fetch(subsUrl, { signal: AbortSignal.timeout(40000) });
  const j = await res.json().catch(() => ({ subtitles: [] }));
  const subs = j.subtitles || [];
  console.log(`\n=== ${label}: tracks=${subs.length}`);
  const plain = subs.find(s => { const r = decodeRef(s.url); return r?.p && !['dual', 'xlat'].includes(r.p); });
  const dual = subs.find(s => decodeRef(s.url)?.p === 'dual');
  const xlat = subs.find(s => decodeRef(s.url)?.p === 'xlat');
  for (const [name, s] of [['plain', plain], ['dual', dual], ['xlat', xlat]]) {
    if (!s) { console.log(`  ${name}: (none in set)`); continue; }
    const ref = decodeRef(s.url);
    console.log(`  ${name}: ref=${safeRef(ref)}`);
    const r2 = await fetch(s.url, { signal: AbortSignal.timeout(30000) });
    const txt = await r2.text();
    console.log(`     fetch → HTTP ${r2.status} bytes=${txt.length} X-Subtitle-Error="${r2.headers.get('x-subtitle-error') || '-'}" cache=${r2.headers.get('cache-control') || '-'}`);
  }
}

await one('REPLICA (two-segment) Obsession', `${inst}/subtitles/movie/tt37287335.json`);
await one('OWNER (one-segment u24131) Obsession', `${OWNER}/subtitles/movie/tt37287335.json`);
