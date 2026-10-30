// Precise string-table deobfuscation (robust matching)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r0 = await fetch('https://multishows.top/', { headers: { 'user-agent': UA } });
const html = await r0.text();
const targetM = html.match(/\}\(a0d,0x([0-9a-f]+)\)\);/);
const target = parseInt(targetM[1], 16);
const arrM = html.match(/function a0d\(\)\{var j=(\[[\s\S]*?\]);a0d=/);
const arr = Function('"use strict"; return ' + arrM[1])();
// locate the rotation loop: between 'var a0k=' and 'if(H===e)break'
const loopM = html.match(/var a0k=\{u:(0x[0-9a-f]+),e:(0x[0-9a-f]+),d:(0x[0-9a-f]+),H:(0x[0-9a-f]+),J:(0x[0-9a-f]+)\},D=a0H,d=u\(\);while\(!!\[\]\)\{try\{var H=([^;]+);if\(H===e\)break/);
if (!loopM) { console.log('NO LOOP MATCH'); process.exit(1); }
const k = { u: parseInt(loopM[1], 16), e: parseInt(loopM[2], 16), d: parseInt(loopM[3], 16), H: parseInt(loopM[4], 16), J: parseInt(loopM[5], 16) };
let expr = loopM[6].replace(/a0k\.u/g, k.u).replace(/a0k\.e/g, k.e).replace(/a0k\.d/g, k.d).replace(/a0k\.H/g, k.H).replace(/a0k\.J/g, k.J);
const D_ = (i) => { const s = arr[i - 0xcc] ?? ''; const m = s.match(/^\d+/); return m ? m[0] : 'NaN'; };
const fn = Function('D_', '"use strict"; return (' + expr.replace(/D\(/g, 'D_(') + ');');
let rot = 0, ok = false;
for (; rot < arr.length * 3; rot++) {
  let H; try { H = fn(D_); } catch { H = NaN; }
  if (H === target) { ok = true; break; }
  arr.push(arr.shift());
}
console.log('rotation:', rot, 'ok:', ok);
const C = (i) => JSON.stringify(arr[i - 0xcc] ?? 'UNK');
let dec = html.replace(/(?:C|a0y)\((0x[0-9a-f]+)\)/g, (_, h) => C(parseInt(h, 16)));
const i = dec.indexOf("i='wsidchk'");
console.log(dec.slice(i - 60, i + 2800));
