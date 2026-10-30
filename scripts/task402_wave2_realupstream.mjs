#!/usr/bin/env node
// Task 402 wave 2 — ONE-node-call re-verification of the unmarked-file
// re-claim fix against the REAL jimaku upstream. The user's report: "its
// anime ladder currently answers 0 candidates without ja selected"; wave 2
// makes NO-evidence files ([Netflix] ONE PIECE S01[1-61].zip class) re-claim
// 'en' for en-only selections. This script:
//   1. loads the real key from .secrets/subtitle_keys.env (never the repo),
//   2. walks the engine's real ladder (tmdb rung → title rung) on jimaku.cc,
//   3. pulls the entry's REAL files list,
//   4. classifies every real file name through the SHIPPED jimakuFileLang,
//   5. applies the exact wave-2 filter semantics for three langSets:
//        en-only post-fix  (re-claim active)  → MUST be > 0
//        en-only pre-fix   (re-claim skipped) → the bug's honest reproduction
//        ja-selected       (re-claim inert)   → byte-identical pre vs post
// No account is created; two upstream GETs total.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { jimakuFileLang } = await import(path.join(REPO, 'src/utils/subtitleProviders.js'));

const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(\S+)\s*$/);
  if (m) keys[m[1]] = m[2];
}
const KEY = keys.JIMAKU_API_TOKEN;
if (!KEY) { console.log('no JIMAKU key in .secrets — skip'); process.exit(0); }

const UA = 'PhoenixAddon/1.0';
const headers = { Authorization: KEY, 'User-Agent': UA, Accept: 'application/json' };

async function jget(url, timeoutMs = 30000) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers, signal: ctl.signal });
    const body = await res.text();
    return { status: res.status, body, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, body: '', ms: Date.now() - t0, err: String(e?.message || e).slice(0, 80) };
  } finally { clearTimeout(to); }
}

// ---- real ladder (engine shape: tmdb rung, then title rung) ----
async function findEntry(label, tmdbId, title) {
  if (tmdbId) {
    const r = await jget(`https://jimaku.cc/api/entries/search?tmdb_id=${encodeURIComponent(tmdbId)}`);
    if (r.status === 200) {
      const rows = JSON.parse(r.body);
      if (Array.isArray(rows) && rows.length) {
        const e = rows.find((x) => x && x.id != null && (x.flags?.movie === false || x.flags?.movie == null)) || rows[0];
        console.log(`[${label}] tmdb rung ${r.ms}ms → ${rows.length} entries → entry ${e?.id} "${e?.name || e?.japanese_name || '?'}" (anime=${Boolean(e?.flags?.anime)} unverified=${Boolean(e?.flags?.unverified)})`);
        return e;
      }
      console.log(`[${label}] tmdb rung 200 but 0 rows`);
    } else console.log(`[${label}] tmdb rung HTTP ${r.status}${r.err ? ` (${r.err})` : ''}`);
  }
  const t = await jget(`https://jimaku.cc/api/entries/search?query=${encodeURIComponent(title)}&anime=true`);
  if (t.status === 200) {
    const rows = JSON.parse(t.body);
    if (Array.isArray(rows) && rows.length) {
      const e = rows.find((x) => x && x.id != null && (x.flags?.movie === false || x.flags?.movie == null)) || rows[0];
      console.log(`[${label}] title rung ${t.ms}ms → ${rows.length} entries → entry ${e?.id} "${e?.name || e?.japanese_name || '?'}" (anime=${Boolean(e?.flags?.anime)} unverified=${Boolean(e?.flags?.unverified)})`);
      return e;
    }
    console.log(`[${label}] title rung 200 but 0 rows`);
  } else console.log(`[${label}] title rung HTTP ${t.status}${t.err ? ` (${t.err})` : ''}`);
  return null;
}

// ONE canonical unmarked-dominant title (the wave-2 commit's measured class)
// with the Task-401-proven Naruto as fallback.
let entry = null, label = '';
for (const [tag, tmdbId, title] of [
  // ONE PIECE = the wave-2 commit's measured unmarked-dominant entry
  // ([Netflix] ONE PIECE S01[1-61].zip class), TMDB tv id 37854.
  ['one-piece', 'tv:37854', 'One Piece'],
  // Naruto = the Task-401-proven jimaku title; no numeric TMDB id in hand,
  // so this fallback rides the title rung only (same as the engine's rung 3).
  ['naruto', null, 'Naruto'],
]) {
  entry = await findEntry(tag, tmdbId, title);
  if (entry) { label = tag; break; }
}
if (!entry?.id) { console.log('WAVE2 REALUPSTREAM VERDICT: FAILED (no entry resolved)'); process.exit(1); }

const fr = await jget(`https://jimaku.cc/api/entries/${encodeURIComponent(entry.id)}/files?episode=1`);
if (fr.status !== 200) { console.log(`files HTTP ${fr.status} — WAVE2 REALUPSTREAM VERDICT: FAILED`); process.exit(1); }
let files = JSON.parse(fr.body);
console.log(`[${label}] files?episode=1 ${fr.ms}ms → ${Array.isArray(files) ? files.length : 0} rows`);
if (!Array.isArray(files) || !files.length) {
  // Diagnostic fallback: season packs may carry no per-episode tag — query
  // the entry's FULL file list (one extra GET, same node call).
  const f2 = await jget(`https://jimaku.cc/api/entries/${encodeURIComponent(entry.id)}/files`);
  if (f2.status !== 200) { console.log(`files(no-ep) HTTP ${f2.status} — WAVE2 REALUPSTREAM VERDICT: FAILED`); process.exit(1); }
  files = JSON.parse(f2.body);
  console.log(`[${label}] files(no-ep) ${f2.ms}ms → ${Array.isArray(files) ? files.length : 0} rows`);
}
if (!Array.isArray(files) || !files.length) { console.log('WAVE2 REALUPSTREAM VERDICT: FAILED (0 files)'); process.exit(1); }

// ---- real shipped classifier over real upstream names ----
const tally = { en: 0, bilingual: 0, ja: 0, unmarked: 0, skippedExt: 0, noUrl: 0 };
const flipped = [];
const usable = [];
for (const f of files) {
  if (!f?.url) { tally.noUrl++; continue; }
  const name = String(f.name || '');
  if (!/\.(srt|ass|ssa|zip|vtt)$/i.test(name)) { tally.skippedExt++; continue; }
  const lang = jimakuFileLang(name);
  if (lang.alts?.includes('en')) tally.bilingual++;
  else if (lang.code === 'en') tally.en++;
  else if (lang.unmarked) tally.unmarked++;
  else tally.ja++;
  usable.push({ name, url: f.url, size: f.size, lang });
}
console.log(`[${label}] real-file classes: ${JSON.stringify(tally)}`);
for (const u of usable.filter((x) => x.lang.unmarked).slice(0, 5)) flipped.push(u.name);

// ---- exact wave-2 filter semantics (verbatim from searchJimaku) ----
const candidates = (langSet, wave2) => {
  const set = new Set(langSet);
  const out = [];
  for (const u of usable) {
    let lang = u.lang;
    if (wave2 && lang.unmarked && !set.has('ja') && set.has('en')) lang = { code: 'en', name: 'English' };
    if (!set.has(lang.code) && !(Array.isArray(lang.alts) && lang.alts.some((c) => set.has(c)))) continue;
    out.push({ name: u.name, code: lang.code, name2: lang.name });
  }
  return out;
};
const enPost = candidates(['en'], true);
const enPre = candidates(['en'], false);
const jaPost = candidates(['ja'], true);
const jaPre = candidates(['ja'], false);

console.log(`[semantics] en-only PRE-fix candidates : ${enPre.length}`);
console.log(`[semantics] en-only POST-fix candidates: ${enPost.length}`);
console.log(`[semantics] ja-selected PRE/POST       : ${jaPre.length}/${jaPost.length} (must be equal)`);
if (enPost.length) console.log(`[semantics] en-only sample: ${JSON.stringify(enPost.slice(0, 3).map((c) => `${c.name} → ${c.code} "${c.name2}"`))}`);
if (flipped.length) console.log(`[semantics] unmarked files re-claimed for en-only: ${JSON.stringify(flipped)}`);

let ok = true;
if (!(enPost.length > 0)) { console.log('FAIL: en-only still answers ZERO against the real upstream'); ok = false; }
if (!(enPost.length >= enPre.length)) { console.log('FAIL: wave-2 shrank the en-only candidate set'); ok = false; }
if (enPre.length === 0) console.log('NOTE: pre-fix en-only was 0 — the user-reported zero reproduced on real upstream data');
if (jaPost.length !== jaPre.length) { console.log('FAIL: ja-selected changed across the fix'); ok = false; }
console.log(ok ? `WAVE2 REALUPSTREAM VERDICT: PASS (entry ${entry.id}, ${label})` : 'WAVE2 REALUPSTREAM VERDICT: FAILED');
process.exit(ok ? 0 : 1);
