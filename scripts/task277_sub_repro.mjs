// Task 277 — reproduce the "only 2 subtitles" report on the LOCAL server.
// Hits /subtitles for Mutiny (tt32338669) with a realistic multi-language
// config (4 keys, en primary + hi/ta/te/es secondary), then variants:
//   A) full selection   B) en-only   C) no keys   D) second call (cache warm)
// Prints the per-provider/language breakdown so the cap/filter behavior is
// measured, not guessed.
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:7340';

function keyEnv() {
  // reuse the silent loader mapping: secrets.env → T275_*_KEY
  const raw = readFileSync('/home/z/my-project/secrets.env', 'utf8');
  const out = {};
  for (const line of raw.split('\n')) {
    const m = /^\s*T275_(SUBSOURCE|SUBDL|WYZIE|JIMAKU)_API_KEY\s*=\s*(\S+)\s*$/.exec(line);
    if (m) out[m[1].toLowerCase() + '_api_key'] = m[2];
  }
  return out;
}
const k = keyEnv();
const KEY_COUNT = Object.keys(k).length;

const URLS = {
  A_full: `${BASE}/subtitles/movie/tt32338669.json?` + new URLSearchParams({
    ...k, sub_langs_primary: 'en', sub_langs_secondary: 'hi,ta,te,es', sub_dual: '',
  }).toString(),
  B_en_only: `${BASE}/subtitles/movie/tt32338669.json?` + new URLSearchParams({
    ...k, sub_langs_primary: 'en',
  }).toString(),
  C_no_keys: `${BASE}/subtitles/movie/tt32338669.json?` + new URLSearchParams({
    sub_langs_primary: 'en', sub_langs_secondary: 'hi,es',
  }).toString(),
};

const q = (s) => JSON.stringify(s);
async function hit(name, url) {
  const t0 = Date.now();
  const r = await fetch(url);
  const dt = Date.now() - t0;
  let j = null;
  try { j = await r.json(); } catch { }
  const list = Array.isArray(j?.subtitles) ? j.subtitles : [];
  const byLabel = {};
  for (const t of list) {
    const m = /\(([^)]+)\)\s*$/.exec(t.label || '');
    const prov = m ? m[1] : (t.label || '?');
    byLabel[prov] = (byLabel[prov] || 0) + 1;
  }
  const byLang = {};
  for (const t of list) byLang[t.lang] = (byLang[t.lang] || 0) + 1;
  console.log(`\n=== ${name} — HTTP ${r.status} in ${dt}ms — ${list.length} tracks (keys sent: ${KEY_COUNT})`);
  console.log('  by provider-paren:', q(byLabel));
  console.log('  by lang:', q(byLang));
  for (const t of list.slice(0, 12)) console.log(`   · ${q(t.label)} lang=${q(t.lang)} url=${String(t.url).slice(0, 60)}...`);
  return list;
}

await (async () => {
  for (const [name, url] of Object.entries(URLS)) await hit(name, url);
  console.log('\nDONE');
})();
