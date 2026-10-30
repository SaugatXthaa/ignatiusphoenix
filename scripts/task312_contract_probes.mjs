// Task 312 — final contract probes for the kyoto direct leg.
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const OUT = '/tmp/task312_contract.json';
const R = [];

async function mint(name, qs) {
  const e = { name, qs };
  const t0 = Date.now();
  try {
    const r = await fetch(`https://stream.hls.lol/kyoto?${qs}`, {
      headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
    e.status = r.status;
    const t = await r.text();
    try { e.json = JSON.parse(t); } catch { e.body = t.slice(0, 200); }
  } catch (err) { e.err = String(err?.message || err).slice(0, 100); }
  e.ms = Date.now() - t0;
  if (e.json) {
    e.title = e.json.title; e.kind = e.json.kind; e.lang = e.json.lang;
    e.audioLang = e.json.audioLang; e.subs = (e.json.subtitles || []).length;
    e.subLabels = (e.json.subtitles || []).map((s) => `${s.label || s.lang || '?'}${s.lang ? '/' + s.lang : ''}`);
    e.hasPayloadUrl = /^https:\/\/totallyacdn\.org\/\?payload=/.test(e.json.url || '');
  }
  R.push(e);
  console.log(`${name}: ${e.status} ${e.title || e.json?.error || e.err || ''} [${e.lang || '-'} subs=${e.subs ?? '-'}]`);
  return e;
}

// second series (Solo Leveling AniList 166531), ep2 of Frieren, a movie (Your Name 21519), unknown id
await mint('solo-leveling S1E1', 'anilistId=166531&episode=1');
await mint('solo-leveling S1E5', 'anilistId=166531&episode=5');
await mint('frieren ep2', 'anilistId=154587&episode=2');
await mint('your-name (movie)', 'anilistId=21519&episode=1');
await mint('unknown-id', 'anilistId=99999999&episode=1');
await mint('missing-episode', 'anilistId=154587');
await mint('non-numeric', 'anilistId=abc&episode=1');

// UA variance on the payload relay gate (does a device-ish UA change the 302 target?)
const mintJson = JSON.parse(fs.readFileSync('/tmp/task312_fresh_mint.json', 'utf8'));
for (const [tag, ua] of [
  ['iphone-safari', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'],
  ['android-chrome', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'],
]) {
  try {
    const r = await fetch(mintJson.url, { headers: { 'User-Agent': ua }, redirect: 'manual', signal: AbortSignal.timeout(12000) });
    const loc = r.headers.get('location') || '';
    R.push({ name: `payload-ua-${tag}`, status: r.status, loc: loc.slice(0, 160) });
    console.log(`payload-ua-${tag}: ${r.status} -> ${loc.slice(0, 100)}`);
  } catch (e) { R.push({ name: `payload-ua-${tag}`, err: String(e?.message || e).slice(0, 80) }); }
}

fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
console.log('saved', OUT);
