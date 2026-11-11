// Task 537 — unit sanity for the regex.js fixes (exclusion ?: tolerance, avoid-word escaping)
import { strict as assert } from 'node:assert';
const esc = s => s.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');

// mirror of the FIXED exclusion()
function exclusion(pattern) {
  const re = /\(\?![^)]*?\((?:\?:)?([^)]+)\)/g;
  let m; const w = [];
  while ((m = re.exec(pattern))) m[1].split('|').forEach(x => { x = x.trim().replace(/\\(.)/g, '$1'); if (x) w.push(x); });
  return w;
}

// 1. the idiomatic (?:…) inner group: words captured CLEAN (no '?:' leak)
assert.deepEqual(exclusion('(?i)^(?=.*\\b1080p\\b)(?!.*\\b(?:cam|ts)\\b)'), ['cam', 'ts'], '(?: leak gone');
// 2. the generated plain inner group still captured + unescaped
assert.deepEqual(exclusion('(?is)^(?!.*\\b(corp\\.|inc)\\b)'), ['corp.', 'inc'], 'plain capture unescaped');
// 3. non-nested skip (no inner group) still yields nothing (unchanged law)
assert.deepEqual(exclusion('(?i)^(?!.*\\bcam\\b)'), [], 'non-nested empty');

// 4. generate() escapes free-text avoid words exactly like the diagnosis esc()
const av = ['corp.', 'inc'];
const frag = '(?!.*\\b(' + av.map(esc).join('|') + ')\\b)';
assert.equal(frag, '(?!.*\\b(corp\\.|inc)\\b)', 'escaped frag');

// composite law: the generated pattern = positive rows + negative lookahead
const built = '(?is)^' + '(?=.*(' + esc('1080p') + '))' + frag;
const js = body => new RegExp(body.replace(/^\(\?[a-z]+\)/, ''), 'i');
// OLD (unescaped) over-match: 'corp.' matched 'CorpX' and rejected the stream; NEW literal does not
const oldBuilt = '(?is)^' + '(?=.*(' + esc('1080p') + '))' + '(?!.*\\b(corp.|inc)\\b)';
assert.equal(js(oldBuilt).test('Group.CorpX. 1080p'), false, 'OLD wildcard rejected CorpX (the bug)');
assert.equal(js(built).test('Group.CorpX. 1080p'), true, 'NEW literal accepts CorpX 1080p');
// NOTE: a word ENDING in a dot stays inert under the upstream (?!.*\b(...)\b) shape (no word
// boundary after the dot before a space) — the SAME semantics Nuvio's engine runs on the
// generated pattern text, so page verdict and Nuvio agree; the shape itself is untouched.
assert.equal(js(built).test('Clean release 1080p'), true, 'clean titles pass');

// 5. the checks special-char test on the captured words
const bad = w => /[^\w .\-]/.test(w);
assert.equal(bad('?:cam'), true, 'old leak word failed the check (the bogus warning)');
assert.equal(exclusion('(?i)^(?=.*\\b1080p\\b)(?!.*\\b(?:cam|ts)\\b)').some(bad), false, 'new clean words pass the check');

console.log('ALL OK');
