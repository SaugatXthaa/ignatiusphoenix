#!/usr/bin/env node
// Task 648 — can our /proxy transport (undici + injected headers) pass fli.cx gates?
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, Origin: 'https://fli.cx', Referer: 'https://fli.cx/', Accept: '*/*' };
const master = 'https://s.fli.cx/s/ZGhsqm52sc_rdCClSNsSYF5aB9wbATJA4IlPXzw7E';
const sub = 'https://fli.cx/api/subtitles/file/1952594403';

async function probe(url, label, headers) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    const buf = Buffer.from(await r.arrayBuffer().then((ab) => ab.slice(0, 12)));
    console.log(`${label}: ${r.status} ${buf.toString('latin1').slice(0, 8).replace(/\n/g, ' ')} | ct=${r.headers.get('content-type')}`);
    return r;
  } catch (e) { console.log(`${label}: FAIL ${String(e?.message || e).slice(0, 80)}`); return null; }
}
const m = await probe(master, 'master undici+headers', H);
if (m && m.ok) {
  const txt = await m.text();
  const uri = txt.split(/\r?\n/).filter((l) => l && !l.startsWith('#'))[0];
  const vuri = uri && !/^https?:/.test(uri) ? new URL(uri, master).href : uri;
  await probe(vuri, 'variant undici+headers', H);
}
await probe(sub, 'subtitle undici+headers', H);
// subtitle without Origin (player-ish via proxy with only referer)
await probe(sub, 'subtitle undici UA+Referer only', { 'User-Agent': UA, Referer: 'https://fli.cx/' });
