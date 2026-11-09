#!/usr/bin/env node
// Task 506 — probe-generator debug: run the matrix's probeFor on gst patterns.
import { readFileSync } from 'fs';

const gist = JSON.parse(readFileSync('/tmp/badges_gist.json', 'utf8'));
function walkFilters(o) {
  if (Array.isArray(o) && o.length && o[0] && typeof o[0] === 'object' && 'pattern' in o[0]) return o;
  if (o && typeof o === 'object') for (const v of Object.values(o)) { const r = walkFilters(v); if (r) return r; }
  return null;
}
const filters = walkFilters(gist).filter((f) => f.groupId === 'gst' || /special/i.test(JSON.stringify(gist.groups?.find?.((g) => g.id === f.groupId) || '')));
const gst = walkFilters(gist).filter((f) => ['SEADEX','DIR CUT','EXTENDED','THTR','BLACK & WHITE','TRUE-HUE','HYBRID','CRITERION','REMASTERED','UNRATED','PROPER','REPACK','UNCENSORED','UNCUT','REGRADED','OPEN MATTE'].includes(f.name));

// --- copy of the generator from task506_matrix.mjs ---
function printable(s) {
  const c = s.codePointAt(0);
  if (c < 32 || (c >= 127 && c <= 159)) return '';
  if (c >= 0x206a && c <= 0x206f) return '';
  if (c === 0x2028 || c === 0x2029) return '';
  return s;
}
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
function pickClass(cls) {
  const body = cls.startsWith('^') ? cls.slice(1) : cls;
  const neg = cls.startsWith('^');
  const unescaped = body.replace(/\\[dwsWSD]/g, (m) => (m === '\\d' || m === '\\w' ? 'x' : '.'));
  if (/\./.test(unescaped) || /\\s/.test(body)) return neg ? 'x' : '.';
  if (/[.\-_ \]]|\\-/.test(body)) return neg ? 'x' : '.';
  if (/[a-z]/i.test(body)) return neg ? '.' : 'x';
  if (/[0-9]/.test(body)) return neg ? '.' : '5';
  const first = unescaped[0] ?? '.';
  return neg ? '.' : first;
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
      let j = i + 1, kind = 'cap';
      if (src[j] === '?') {
        const n = src[j + 1];
        if (n === ':') { kind = 'nc'; j += 2; }
        else if (n === '=' || n === '!') { kind = 'look'; j += 2; }
        else if (n === '<' && (src[j + 2] === '=' || src[j + 2] === '!')) { kind = 'look'; j += 3; }
        else if (n === '<') { kind = 'cap'; j += 2; while (src[j] && src[j] !== '>') j++; if (src[j] === '>') j++; }
        else { kind = 'nc'; j += 2; }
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
      if (kind === 'look') { if (q) i = q.next; continue; }
      let inner;
      try { inner = genCandidates(body, Math.max(8, Math.floor(cap / 8))); } catch { inner = ['']; }
      if (!inner.length) inner = [''];
      const reps = q ? Math.max(1, q.min) : 1;
      if (q) i = q.next;
      if (q && q.min === 0) {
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
function probeFor(pattern) {
  let p = pattern, flags = '';
  const flagM = p.match(/^(?:\(\?([a-z]*)\))+/);
  if (flagM) { flags = flagM[1].replace(/[^imsu]/g, ''); p = p.replace(/^(?:\(\?[a-z]*\))+/, ''); }
  let raw;
  try { raw = genCandidates(p); } catch (e) { return { err: 'gen: ' + e.message }; }
  let re;
  try { re = new RegExp(p, flags); } catch (e) { return { err: 're: ' + e.message }; }
  const ok = raw
    .filter((s) => s.length >= 1 && [...s].every((ch) => printable(ch) === ch))
    .filter((s) => { try { return re.test(s); } catch { return false; } });
  if (!ok.length) return { err: 'no-candidate-matches', sample: raw.slice(0, 6) };
  ok.sort((a, b) => {
    const aAscii = /^[\x20-\x7e]+$/.test(a) ? 1 : 0;
    const bAscii = /^[\x20-\x7e]+$/.test(b) ? 1 : 0;
    if (aAscii !== bAscii) return bAscii - aAscii;
    return b.length - a.length;
  });
  return { probe: ok[0], nRaw: raw.length };
}

const seen = new Set();
for (const f of gst) {
  if (seen.has(f.name)) continue;
  seen.add(f.name);
  const r = probeFor(f.pattern);
  console.log(`${f.name.padEnd(15)} → ${r.err ?? r.probe}${r.sample ? ' | rawSample=' + JSON.stringify(r.sample) : ''}`);
}
