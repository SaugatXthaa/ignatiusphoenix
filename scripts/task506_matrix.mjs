#!/usr/bin/env node
// Task 506 — the FULL verification matrix the owner demanded:
//   every gist filter (221) × five layers:
//     L0 gist engine  — matchBadges returns the filter (meta.badgeList via §8e)
//     L1 meta fields  — enrichMeta structured carriers (specialTags / codec /
//                       channels / platform / hdr / sourceType / …)
//     L2 products     — buildNativeTitle default face (the no-template card)
//     L3 formatter    — formatCard with the OWNER'S OWN template (uploaded)
//     L4 preview      — formatterPreviewShared.normalisePreviewSample retention
// No guessing: probes are INSTANTIATED from each filter's own regex and
// validated against the real pattern before use.
import { createRequire } from 'module';
import { readFileSync, writeFileSync } from 'fs';
import { enrichMeta } from '../src/utils/StreamResolver.js';
import * as badgeEngine from '../src/utils/badgeEngine.cjs';
import { buildNativeTitle } from '../src/utils/nativeCardBuilders.js';
import { formatCard } from '../src/utils/aioformatter/index.js';
import { Format } from '../src/types.js';

const require_ = createRequire(import.meta.url);
const { normalisePreviewSample } = require_('../src/utils/formatterPreviewShared.cjs');

// ---- owner's own template (uploaded JSON) --------------------------------
const ownerTmpl = JSON.parse(
  readFileSync('/home/z/my-project/upload/phoenix-format-mine-20261109-145007.json', 'utf8')
);

// ---- gist ------------------------------------------------------------------
const gist = JSON.parse(readFileSync('/tmp/badges_gist.json', 'utf8'));
function walkFilters(o) {
  if (Array.isArray(o) && o.length && o[0] && typeof o[0] === 'object' && 'pattern' in o[0]) return o;
  if (o && typeof o === 'object') for (const v of Object.values(o)) { const r = walkFilters(v); if (r) return r; }
  return null;
}
const filtersRaw = walkFilters(gist);
const seen = new Set();
const filters = [];
let dupCount = 0;
for (const f of filtersRaw) {
  const key = `${f.groupId}|${f.name}|${f.pattern}`;
  if (seen.has(key)) { dupCount++; continue; }
  seen.add(key);
  filters.push(f);
}
const groupNames = {};
if (Array.isArray(gist.groups)) for (const g of gist.groups) groupNames[g.id] = g.name;

// ---- probe generator (mini regex -> string, validated per filter) ----------
function escChar(frag) {
  const n = frag[1];
  if (n === undefined) return { text: '', len: 1 };
  if (n === 's' || n === 'W') return { text: '.', len: 2 };
  if (n === 'S') return { text: 'X', len: 2 };
  if (n === 'd' || n === 'w') return { text: '5', len: 2 };
  if (n === 'b' || n === 'B') return { text: '', len: 2 };
  if (n === 'u') {
    const m = frag.match(/^\\u\{([0-9a-fA-F]+)\}|^\\u([0-9a-fA-F]{4})/);
    if (m) {
      const cp = parseInt(m[1] ?? m[2], 16);
      return { text: printable(String.fromCodePoint(cp)), len: m[0].length };
    }
    return { text: '', len: 2 };
  }
  if (n === 'x') {
    const m = frag.match(/^\\x([0-9a-fA-F]{2})/);
    if (m) return { text: printable(String.fromCodePoint(parseInt(m[1], 16))), len: 4 };
    return { text: '', len: 2 };
  }
  return { text: n, len: 2 };
}
function printable(s) {
  const c = s.codePointAt(0);
  if (c < 32 || (c >= 127 && c <= 159)) return '';
  if (c >= 0x206a && c <= 0x206f) return ''; // invisible rank chars
  if (c === 0x2028 || c === 0x2029) return '';
  return s;
}
function pickClass(cls) {
  const neg = cls.startsWith('^');
  const body = neg ? cls.slice(1) : cls;
  // range-aware: [7-8]->7, [a-z]->x, [0-9]->5, [01]->0, [. ]->'.', [\s._-]->'.'
  const plain = body.replace(/\\([dwsWSD.\-_\]\[(){}|*+?^$])/g, (m, c) => {
    if (c === 'd' || c === 'w') return 'x';
    if (c === 's') return '.';
    return c;
  });
  if (!neg) {
    const range = plain.match(/(?:[a-zA-Z])-(?:[a-zA-Z])|(?:\d)-(?:\d)/);
    if (range) {
      const [a, b] = range[0].split('-');
      if (/\d/.test(a)) return a === '0' && /[12]/.test(b) ? '0' : a >= '5' ? a : '5';
      return /[A-Z]/.test(a) ? 'X' : 'x';
    }
    if (plain.includes('.')) return '.';
    if (/\s/.test(plain)) return '.';
    if (/[._\- ]/.test(plain)) return '.';
    if (/[a-z]/.test(plain)) return 'x';
    if (/[A-Z]/.test(plain)) return 'X';
    if (/\d/.test(plain)) return plain.match(/\d/)[0];
    return plain[0] ?? '.';
  }
  // negated: pick a char OUTSIDE the class — '.' is safe for release text
  return '.';
}
function readQuant(src, i) {
  const rest = src.slice(i);
  let m;
  if ((m = rest.match(/^\{(\d+)(,(\d*)?)?\}/))) {
    const min = Number(m[1]);
    const max = m[3] === undefined ? min : m[3] === '' ? min + 1 : Number(m[3]);
    return { min, max, next: i + m[0].length };
  }
  if (rest.startsWith('?')) return { min: 0, max: 1, next: i + 1 };
  if (rest.startsWith('*')) return { min: 0, max: 1, next: i + 1 };
  if (rest.startsWith('+')) return { min: 1, max: 1, next: i + 1 };
  return null;
}
function splitTopAlt(src) {
  const parts = [];
  let depth = 0, cur = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { cur += c + (src[i + 1] ?? ''); i++; continue; }
    if (c === '[') {
      let j = i + 1;
      if (src[j] === '^') j++;
      while (j < src.length && src[j] !== ']') { if (src[j] === '\\') j++; j++; }
      cur += src.slice(i, j + 1); i = j; continue;
    }
    if (c === '(') { depth++; cur += c; continue; }
    if (c === ')') { depth = Math.max(0, depth - 1); cur += c; continue; }
    if (c === '|' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts;
}
function genCandidates(src, cap = 256) {
  if (src.includes('|')) {
    const branches = splitTopAlt(src);
    if (branches.length > 1) {
      const out = [];
      for (const branch of branches) out.push(...genCandidates(branch, cap));
      return out.slice(0, cap);
    }
  }
  let cands = [''];
  let i = 0;
  while (i < src.length && cands.length < cap) {
    const c = src[i];
    if (c === '\\') {
      const t = escChar(src.slice(i));
      for (let k = 0; k < cands.length; k++) cands[k] += t.text;
      i += t.len;
      continue;
    }
    if (c === '[') {
      let j = i + 1;
      if (src[j] === '^') j++;
      if (src[j] === ']') j++;
      while (j < src.length && src[j] !== ']') { if (src[j] === '\\') j++; j++; }
      const ch = pickClass(src.slice(i + 1, j));
      i = j + 1;
      const q = readQuant(src, i);
      if (q) i = q.next;
      for (let k = 0; k < cands.length; k++) cands[k] += ch.repeat(q ? q.min || 1 : 1);
      continue;
    }
    if (c === '(') {
      let j = i + 1, kind = 'cap', lookSign = null;
      if (src[j] === '?') {
        const n = src[j + 1];
        if (n === ':') { kind = 'nc'; j += 2; }
        else if (n === '=') { kind = 'look'; lookSign = '+'; j += 2; }
        else if (n === '!') { kind = 'look'; lookSign = '-'; j += 2; }
        else if (n === '<' && (src[j + 2] === '=' || src[j + 2] === '!')) { kind = 'look'; lookSign = src[j + 2] === '=' ? '+' : '-'; j += 3; }
        else if (n === '<') { kind = 'cap'; j += 2; while (src[j] && src[j] !== '>') j++; if (src[j] === '>') j++; }
        else { kind = 'nc'; j += 2; } // inline flags (?i) — body behaves the same
      } else j += 1;
      let d = 1, k = j;
      while (k < src.length && d > 0) {
        if (src[k] === '\\') { k += 2; continue; }
        if (src[k] === '[') { k++; while (k < src.length && src[k] !== ']') { if (src[k] === '\\') k++; k++; } k++; continue; }
        if (src[k] === '(') d++;
        else if (src[k] === ')') d--;
        k++;
      }
      const body = src.slice(j, k - 1);
      i = k;
      const q = readQuant(src, i);
      if (kind === 'look') {
        if (q) i = q.next;
        if (lookSign === '+') {
          // anchored-lookahead patterns carry ALL the meat inside (?=...) —
          // generate from the body as well (standalone AND concatenated).
          let inner;
          try { inner = genCandidates(body, Math.max(16, Math.floor(cap / 4))); } catch { inner = null; }
          if (inner && inner.length) {
            const next = [];
            for (const a of cands) { next.push(a); for (const b of inner) next.push(a + b); }
            cands = [...new Set(next)].slice(0, cap);
          }
        }
        continue;
      }
      let inner;
      try { inner = genCandidates(body, Math.max(8, Math.floor(cap / 8))); } catch { inner = ['']; }
      if (!inner.length) inner = [''];
      const reps = q ? Math.max(1, q.min) : 1;
      if (q) i = q.next;
      if (q && q.min === 0) {
        // optional: keep as-is or add once
        const next = [];
        for (const a of cands) { next.push(a); for (const b of inner) next.push(a + b); }
        cands = next.slice(0, cap);
      } else {
        const next = [];
        for (const a of cands) for (const b of inner) next.push(a + b.repeat(reps));
        cands = next.slice(0, cap);
      }
      continue;
    }
    // literal char
    let lit = c; i++;
    const q = readQuant(src, i);
    if (q) {
      i = q.next;
      const reps = Math.max(1, q.min);
      for (let k = 0; k < cands.length; k++) cands[k] += lit.repeat(q.min === 0 ? 0 : reps);
    } else {
      for (let k = 0; k < cands.length; k++) cands[k] += lit;
    }
  }
  return cands;
}
function probeFor(pattern, nameHint) {
  // same PCRE->JS translation badgeEngine.cjs runs at boot (Task 460)
  let p = pattern, flags = '';
  const flagM = p.match(/^(?:\(\?([a-z]*)\))+/);
  if (flagM) { flags = flagM[1].replace(/[^imsu]/g, ''); p = p.replace(/^(?:\(\?[a-z]*\))+/, ''); }
  let raw;
  try { raw = genCandidates(p); } catch { return null; }
  if (nameHint) raw = raw.concat([nameHint, nameHint.toLowerCase()]);
  let re;
  try { re = new RegExp(p, flags); } catch { return null; }
  // wrapper ladder — the filter's OWN compiled regex picks the realistic
  // release context (ladder patterns poison each other: WEB-DL excludes
  // bluray; 4K excludes 1080p; HDR/DV want the '.mkv ' extension form;
  // Resolution wants extension+trailing or leading forms). Bare text LAST —
  // anchored ^ patterns would otherwise match bare probes that production
  // text (title + releaseName) can never reproduce.
  const wrappers = [
    (p) => `Movie.2024.${p}.H.264-GRP`,
    (p) => `Movie.2024.1080p.${p}.H.264-GRP`,
    (p) => `Movie.2024.${p}.mkv Sample Text`,
    (p) => `Movie.2024.1080p.${p}.mkv Sample Text`,
    (p) => `Movie.2024.1080p.${p}.mkv`,
    (p) => p,
  ];
  // gist label names first (they ARE the site forms §8c/§8b recognize —
  // e.g. 'NETFLIX', 'REMASTERED'); generated pattern alternatives as
  // fallback for labels whose patterns only match the exact label (1440p)
  const pool = [];
  if (nameHint) pool.push(nameHint, nameHint.toLowerCase());
  pool.push(...raw);
  const seenC = new Set();
  for (const cand of pool) {
    if (!cand || seenC.has(cand)) continue;
    seenC.add(cand);
    if (cand.length < 1 || ![...cand].every((ch) => printable(ch) === ch)) continue;
    for (const w of wrappers) {
      const text = w(cand);
      try { if (re.test(text)) return text; } catch {}
    }
    try { if (re.test(cand)) return cand; } catch {}
  }
  return null;
}


// small-caps Unicode -> ASCII (the owner's template renders stars as ᴇxᴛᴇɴᴅᴇᴅ)
// NOTE: their template mixes the U+1D00 block AND the IPA block (ɴ=U+0274,
// ʀ=U+0280, ɪ=U+026A, ᴠ=U+028B, ʏ=U+028F, ʙ=U+0299, ʜ=U+029C, ʟ=U+029F, ɢ=U+0262)
const SMALL_CAPS = { 'ᴀ':'a','ʙ':'b','ᴄ':'c','ᴅ':'d','ᴇ':'e','ꜰ':'f','ɢ':'g','ʜ':'h','ɪ':'i','ᴊ':'j','ᴋ':'k','ʟ':'l','ᴍ':'m','ɴ':'n','ᴏ':'o','ᴘ':'p','ʀ':'r','s':'s','ᴛ':'t','ᴜ':'u','ᴠ':'v','ᴡ':'w','x':'x','ʏ':'y','ᴢ':'z','ɐ':'a','ɜ':'e','ɞ':'e','ɟ':'j','ɠ':'g','ʛ':'g','ɩ':'i','ᵻ':'i','ʞ':'k','ʌ':'v','ʍ':'w','ʎ':'y' };
function normSmallCaps(str) {
  return String(str ?? '').replace(/[\u0250-\u02AF\u1d00-\u1d7f\ua730-\ua731\uab30-\uab6fA-Z]/g, (ch) => SMALL_CAPS[ch] ?? ch).toLowerCase();
}

// ---- expectations ------------------------------------------------------------
const SYN = {
  'SEADEX': /seadex|best[\s._-]?release|alt[\s._-]?release/i,
  'DIR CUT': /director'?s?[\s._-]*cut|\bdir[\s._-]*cut\b|\bdc\b/i,
  'EXTENDED': /extended/i,
  'THTR': /theatrical|\bthtr\b/i,
  'BLACK & WHITE': /black[\s._&-]*(and|&)?[\s._-]*white|\bb\.?and\.?w\b|\bbw\b|b\s*&\s*w/i,
  'TRUE-HUE': /true[\s._-]?hue/i,
  'HYBRID': /hybrid/i,
  'CRITERION': /criterion/i,
  'REMASTERED': /remastered/i,
  'UNRATED': /unrated/i,
  'PROPER': /proper/i,
  'REPACK': /repack/i,
  'UNCENSORED': /uncensored/i,
  'UNCUT': /uncut/i,
  'REGRADED': /re[\s._-]?grad/i,
  'OPEN MATTE': /open[\s._-]*matte/i,
};
const GROUP_CARRIER = {
  special: (m) => !!m.specialTags,
  quality: (m) => !!m.sourceType,
  resolution: (m) => !!m.height || !!m.resolutionLabel,
  visual: (m) => !!m.hdr || !!m.bitDepth || !!m.codec,
  audio: (m) => !!m.audioCodec,
  channels: (m) => !!m.audioChannels,
  encoder: (m) => !!m.codec || !!m.releaseGroup,
  streaming: (m) => !!m.streamingPlatform,
  language: (m) => (Array.isArray(m.countryCodes) && m.countryCodes.length > 0) || !!m.audioLanguages,
  subtitle: (m) => Array.isArray(m.subtitles) && m.subtitles.length > 0,
};
function carrierFor(f) {
  const gname = (groupNames[f.groupId] || '').toLowerCase();
  for (const [k, fn] of Object.entries(GROUP_CARRIER)) if (gname.includes(k)) return fn;
  return () => false;
}

await badgeEngine.ensureBadgeConfig();
console.log(`gist: ${filters.length} unique filters (dups removed: ${dupCount}) / groups: ${Object.keys(groupNames).length}`);

const rows = [];
for (const f of filters) {
  const probe = probeFor(f.pattern, f.name);
  const row = { group: groupNames[f.groupId] || f.groupId, name: f.name, probe: probe ?? null };
  if (!probe) { row.noProbe = true; rows.push(row); continue; }
  const wrapped = probe;
  const meta = enrichMeta({
    url: new URL('https://x.example/f.mkv'),
    format: Format.mp4,
    meta: { title: 'Probe (2024)', releaseName: wrapped, filename: wrapped },
  }).meta;
  row.eng = Array.isArray(meta.badgeList) && meta.badgeList.includes(f.name);
  const carrier = carrierFor(f);
  row.metaField = carrier(meta);
  row.specialTag = meta.specialTags ? (SYN[f.name] ? SYN[f.name].test(normSmallCaps(meta.specialTags)) : false) : false;
  let face = '';
  try { face = buildNativeTitle({ meta, label: 'Src', format: Format.mp4, url: 'https://x.example/f.mkv' }) || ''; } catch (e) { row.faceErr = String(e?.message || e); }
  row.face = SYN[f.name] ? SYN[f.name].test(normSmallCaps(face)) : normSmallCaps(face).includes(f.name.toLowerCase());
  let fmtText = '';
  try {
    const out = formatCard({
      nameTemplate: ownerTmpl.name,
      descriptionTemplate: ownerTmpl.description,
      meta,
      addonName: 'PhoeniX',
      addon: { name: 'PhoeniX', presetId: 'phoenix' },
      service: { id: 'realdebrid', cached: true },
      config: {},
      metadata: { name: 'Probe', year: '2024' },
      requestType: 'movie',
      requestId: 'tt1234567',
      url: 'https://x.example/f.mkv',
    });
    fmtText = `${out?.name ?? ''}\n${out?.description ?? ''}`;
    row.fmtErr = null;
  } catch (e) { row.fmtErr = String(e?.message || e); }
  if (row.group === 'Special Tags') row.fmtText = fmtText.slice(0, 500);
  row.fmt = SYN[f.name] ? SYN[f.name].test(normSmallCaps(fmtText)) : normSmallCaps(fmtText).includes(f.name.toLowerCase());
  let norm = null;
  try { norm = normalisePreviewSample({ label: 'P', meta }); } catch (e) { row.prevErr = String(e?.message || e); }
  const normMeta = norm?.meta ?? {};
  const normTags = [normMeta.specialTags, normMeta.badges, ...(Array.isArray(normMeta.badgeList) ? normMeta.badgeList : [])].filter(Boolean).join(' | ');
  row.prev = normTags ? (SYN[f.name] ? SYN[f.name].test(normSmallCaps(normTags)) : normSmallCaps(normTags).includes(f.name.toLowerCase())) : false;
  row.badgeList = meta.badgeList ?? null;
  row.audioCodec = meta.audioCodec ?? null;
  row.audioChannels = meta.audioChannels ?? null;
  row.streamingPlatform = meta.streamingPlatform ?? null;
  rows.push(row);
}

writeFileSync('/tmp/task506_matrix.json', JSON.stringify({ rows, groupNames }, null, 1));

// ---- summary ------------------------------------------------------------------
const groups = {};
for (const r of rows) {
  const g = groups[r.group] ??= { n: 0, eng: 0, metaField: 0, specialTag: 0, face: 0, fmt: 0, prev: 0, noProbe: 0 };
  g.n++;
  if (r.noProbe) g.noProbe++;
  if (r.eng) g.eng++;
  if (r.metaField) g.metaField++;
  if (r.specialTag) g.specialTag++;
  if (r.face) g.face++;
  if (r.fmt) g.fmt++;
  if (r.prev) g.prev++;
}
console.log('\nper-group matrix (n | engine | metaField | specialTag | face | fmt | prev | noProbe):');
for (const [g, s] of Object.entries(groups)) {
  console.log(`  ${g.padEnd(14)} ${s.n} | ${s.eng} | ${s.metaField} | ${s.specialTag} | ${s.face} | ${s.fmt} | ${s.prev} | ${s.noProbe}`);
}
const noProbe = rows.filter((r) => r.noProbe);
const engMiss = rows.filter((r) => !r.noProbe && !r.eng);
const gstFaceMiss = rows.filter((r) => !r.noProbe && r.group.toLowerCase().includes('special') && !r.face);
const gstFmtMiss = rows.filter((r) => !r.noProbe && r.group.toLowerCase().includes('special') && !r.fmt);
console.log(`\nnoProbe: ${noProbe.length} → ${noProbe.map((r) => r.name).join(', ') || '-'}`);
console.log(`engine misses: ${engMiss.length} → ${engMiss.map((r) => r.name).join(', ') || '-'}`);
console.log(`special-tag face misses: ${gstFaceMiss.map((r) => r.name).join(', ') || '-'}`);
console.log(`special-tag formatter misses: ${gstFmtMiss.map((r) => r.name).join(', ') || '-'}`);
