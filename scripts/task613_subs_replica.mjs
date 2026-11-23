// Task 613: FULL subtitle-pipeline audit through the replica install
// (owner's exact config: 4 keyed providers, dual subs 5 primary + 5 secondary
// languages, sub_types translated/retail/machine/forced, sub_hi unset
// (= include), tr gemini primary + openrouter/subtitlecat multi, learn ko/ne/new).
// Probes the real /subtitles route in PRODUCTION and decodes every track ref
// to answer: per-provider delivery, language coverage, dual pairs, forced,
// HI/SDH, Make/Learn entries. Then materializes REAL tracks: a dual, a
// forced, an AI make (per provider), a Learn entry.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
import { readFileSync } from 'node:fs';
const creds = JSON.parse(readFileSync('/home/z/my-project/.secrets/task613_account.json', 'utf8'));
const inst = `${BASE}/stremio/${creds.uuid}/${encodeURIComponent(creds.encryptedPassword)}`;

function decodeRef(u) {
  try {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/.exec(String(u || ''));
    if (!m) return null;
    return JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
  } catch { return null; }
}

async function probeSubs(label, path, timeoutMs = 40000) {
  const t0 = Date.now();
  const res = await fetch(`${inst}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
  const ms = Date.now() - t0;
  const diag = res.headers.get('x-phoenix-subs-debug') || '';
  const j = await res.json().catch(() => ({ subtitles: [] }));
  const subs = Array.isArray(j.subtitles) ? j.subtitles : [];
  console.log(`\n=== ${label} → HTTP ${res.status} ${ms}ms tracks=${subs.length}`);
  console.log(`diag: ${diag}`);
  const byProvider = {}, langs = {}, dualPairs = {}, flags = { forced: 0, sdhOrHi: 0, machine: 0, retail: 0, translated: 0 };
  const makeEntries = [], learnEntries = [], samples = {};
  for (const s of subs) {
    const ref = decodeRef(s.url);
    const p = ref?.p || 'unknown';
    byProvider[p] = (byProvider[p] || 0) + 1;
    const lang = String(s.lang || '?');
    langs[lang] = (langs[lang] || 0) + 1;
    if (ref?.p === 'dual' && ref?.a?.l && ref?.b?.l) {
      const pair = `${ref.a.l}+${ref.b.l}`;
      dualPairs[pair] = (dualPairs[pair] || 0) + 1;
    }
    const lab = String(s.label || '').toLowerCase();
    if (/\bforced\b/.test(lab)) flags.forced++;
    if (/\b(sdh|hearing|hi)\b/.test(lab)) flags.sdhOrHi++;
    if (/\bmachine/.test(lab)) flags.machine++;
    if (/\bretail\b/.test(lab)) flags.retail++;
    if (/\btranslated\b/.test(lab)) flags.translated++;
    if (/^learn /i.test(String(s.label || ''))) learnEntries.push(s);
    else if (/^make /i.test(String(s.label || ''))) makeEntries.push(s);
    if (!samples[p]) samples[p] = s;
  }
  console.log('byProvider:', JSON.stringify(byProvider));
  console.log('langs:', JSON.stringify(langs));
  console.log('dualPairs:', JSON.stringify(dualPairs));
  console.log('labelFlags:', JSON.stringify(flags));
  console.log(`makeEntries=${makeEntries.length} learnEntries=${learnEntries.length}`);
  if (makeEntries.length) console.log('make sample:', makeEntries.slice(0, 4).map(e => e.label).join(' | '));
  if (learnEntries.length) console.log('learn sample:', learnEntries.slice(0, 4).map(e => e.label).join(' | '));
  return { subs, makeEntries, learnEntries, samples };
}

const dog = await probeSubs('DOG STARS (series tmdb:1384216) — "the dog start" vector', '/subtitles/series/tmdb:1384216.json');
const obs = await probeSubs('OBSESSION (movie tt37287335)', '/subtitles/movie/tt37287335.json');

// ─── Materialization legs ───
async function materialize(label, url, timeoutMs = 60000) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const txt = await r.text();
    const ms = Date.now() - t0;
    const cues = (txt.match(/-->]/g) || []).length;
    const head = txt.slice(0, 60).replace(/\s+/g, ' ');
    console.log(`  ${label.padEnd(46)} HTTP ${r.status} ${ms}ms bytes=${txt.length} cues=${cues} head="${head}"`);
    return { status: r.status, txt };
  } catch (e) {
    console.log(`  ${label.padEnd(46)} ERROR ${e.message}`);
    return { status: 0, txt: '' };
  }
}

console.log('\n=== MATERIALIZATION LEGS (Dog Stars set) ===');
const set = dog.subs;
const pick = (fn, what) => set.find(fn) || null;
const dualTrack = pick(s => decodeRef(s.url)?.p === 'dual');
if (dualTrack) await materialize('DUAL track: ' + (dualTrack.label || '').slice(0, 30), dualTrack.url);
const forcedTrack = pick(s => /\bforced\b/i.test(s.label || '') && decodeRef(s.url)?.p !== 'dual' && decodeRef(s.url)?.p !== 'xlat');
if (forcedTrack) await materialize('FORCED track: ' + (forcedTrack.label || '').slice(0, 30), forcedTrack.url);
const hiTrack = pick(s => /\b(sdh|hearing)\b/i.test(s.label || ''));
if (hiTrack) await materialize('SDH/HI track: ' + (hiTrack.label || '').slice(0, 30), hiTrack.url);
const plainTrack = pick(s => decodeRef(s.url)?.p && !['dual', 'xlat'].includes(decodeRef(s.url)?.p));
if (plainTrack) await materialize('PLAIN keyed/keyless track: ' + (plainTrack.label || '').slice(0, 24), plainTrack.url);
for (const mk of dog.makeEntries.slice(0, 3)) await materialize('MAKE (AI): ' + mk.label.slice(0, 34), mk.url);
for (const ln of dog.learnEntries.slice(0, 3)) await materialize('LEARN (AI): ' + ln.label.slice(0, 34), ln.url);
// materialize per AI provider one entry if present (multi-provider law)
const provSeen = new Set();
for (const mk of dog.makeEntries) {
  const ref = decodeRef(mk.url);
  if (ref?.p === 'xlat' && ref?.pr && !provSeen.has(ref.pr)) {
    provSeen.add(ref.pr);
    await materialize(`MAKE per-provider [${ref.pr}]: ${mk.label.slice(0, 30)}`, mk.url);
  }
}
console.log('\nAUDIT DONE');
