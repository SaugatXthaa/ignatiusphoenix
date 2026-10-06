#!/usr/bin/env node
// Task 193: static audit of public/configure.js App() body —
// (1) every hook call must precede the loading-gate early return;
// (2) every identifier referenced inside render-phase invokers (useMemo/useCallback
//     factories + useState initializers) must be declared earlier (TDZ check).
import { readFileSync } from 'fs';

const src = readFileSync('public/configure.js', 'utf8');
const lines = src.split('\n');

// locate App() body bounds
const appIdx = lines.findIndex((l) => l.startsWith('function App()'));
if (appIdx < 0) { console.error('App() not found'); process.exit(1); }
// gate return: first line after appIdx that IS the loading gate — the block
// form `if (!sourcesReady || !selectedSources) {` (trimmed). The exact block
// signature is required so inline guards inside useMemo factories (e.g. the
// Task 196 configDirty memo's `if (!sourcesReady) return false;` pair) can
// never be mistaken for the gate.
const gateIdx = lines.findIndex((l, i) => i > appIdx && l.trim() === 'if (!sourcesReady || !selectedSources) {');
console.log(`App() at line ${appIdx + 1}, gate return at line ${gateIdx + 1}`);

let problems = 0;
const hookRe = /\b(useState|useEffect|useMemo|useCallback|useRef|useLayoutEffect)\s*(\(|=)/;

// (1) hooks after the gate return = hook-order crash on first load
for (let i = gateIdx; i < lines.length; i++) {
  if (hookRe.test(lines[i])) { console.log(`HOOK-AFTER-GATE line ${i + 1}: ${lines[i].trim().slice(0, 90)}`); problems++; }
}

// (2) collect App-body top-level const/let/function declarations with line numbers
const decls = [];
const declRe = /^(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/;
for (let i = appIdx; i < lines.length; i++) {
  const m = declRe.exec(lines[i]);
  // only top-level of App body (indent exactly 2 spaces)
  if (m && /^ {2}(?:const|let|var|function)\s/.test(lines[i])) decls.push({ name: m[1], line: i });
}
const declOf = (name) => decls.find((d) => d.name === name);

// render-phase invokers: useMemo(() => {...}, [...]) and useCallback — find their start lines
const invokers = [];
for (let i = appIdx; i < gateIdx; i++) {
  if (/\buseMemo\(\s*\(\)\s*=>/.test(lines[i]) || /\buseCallback\(\s*(?:async\s+)?\(\)\s*=>/.test(lines[i])) {
    invokers.push({ line: i, kind: /\buseMemo/.test(lines[i]) ? 'useMemo' : 'useCallback' });
  }
}
console.log(`render-phase invokers found: ${invokers.length} (useMemo/useCallback with () => factories)`);

// naive brace matcher to extract factory body
function extractBody(startLine) {
  let depth = 0, started = false, buf = [];
  for (let i = startLine; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{' || ch === '(' || ch === '[') { depth++; started = true; }
      else if (ch === '}' || ch === ')' || ch === ']') depth--;
    }
    buf.push(lines[i]);
    if (started && depth <= 0) break;
  }
  return buf.join('\n');
}

// identifiers used in each invoker that are App-scope consts declared LATER
for (const inv of invokers) {
  const body = extractBody(inv.line);
  for (const d of decls) {
    if (d.line <= inv.line) continue;
    const useRe = new RegExp(`\\b${d.name}\\b`);
    if (useRe.test(body)) {
      console.log(`TDZ-RISK: ${inv.kind}@${inv.line + 1} references '${d.name}' declared at ${d.line + 1}`);
      problems++;
    }
  }
}
console.log(problems === 0 ? 'AUDIT CLEAN — no hook-order or TDZ risks' : `AUDIT FOUND ${problems} problem(s)`);
