// Precise string-table deobfuscation: replicate the rotation loop with the exact checksum expression
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r0 = await fetch('https://multishows.top/', { headers: { 'user-agent': UA } });
const html = await r0.text();
const head = html.match(/var a0y=a0H;(function\(u,e\)\{[\s\S]*?\}\(a0d,0x([0-9a-f]+)\)\);)/);
if (!head) { console.log('NO HEAD MATCH'); process.exit(1); }
const target = parseInt(head[2], 16);
const arrM = html.match(/function a0d\(\)\{var j=(\[[\s\S]*?\]);a0d=/);
const arr = Function('"use strict"; return ' + arrM[1])();
// The rotation loop IIFE body: (function(u,e){var a0k={...},D=a0H,d=u();while(!![]){try{var H=EXPR;if(H===e)break;else d.push(d.shift());}catch(J){d.push(d.shift());}}}(a0d,TARGET))
const bodyM = head[1].match(/while\(!!\[\]\)\{try\{var H=([^;]+);if\(H===e\)break/);
if (!bodyM) { console.log('NO EXPR'); process.exit(1); }
let expr = bodyM[1];
// Build evaluator: resolve a0k map first
const mapM = head[1].match(/var a0k=\{u:(0x[0-9a-f]+),e:(0x[0-9a-f]+),d:(0x[0-9a-f]+),H:(0x[0-9a-f]+),J:(0x[0-9a-f]+)\}/);
const k = { u: parseInt(mapM[1], 16), e: parseInt(mapM[2], 16), d: parseInt(mapM[3], 16), H: parseInt(mapM[4], 16), J: parseInt(mapM[5], 16) };
expr = expr.replace(/a0k\.u/g, k.u).replace(/a0k\.e/g, k.e).replace(/a0k\.d/g, k.d).replace(/a0k\.H/g, k.H).replace(/a0k\.J/g, k.J);
// D(0x..) -> numeric value from current rotation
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
// Decode the whole page: replace C(0x..) and a0y(0x..)
let dec = html.replace(/(?:C|a0y)\((0x[0-9a-f]+)\)/g, (_, h) => C(parseInt(h, 16)));
// Print the decoded form-path + xhr-path sections
const i = dec.indexOf("i='wsidchk'");
console.log(dec.slice(i - 40, i + 2600));
