// Decode the challenge's rotated string table and dump the decoded challenge script
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r0 = await fetch('https://multishows.top/', { headers: { 'user-agent': UA } });
const html = await r0.text();
const sm = html.match(/var a0y=a0H;\(function\(u,e\)\{([\s\S]*?)\}\(a0d,0x([0-9a-f]+)\)\);function a0H[\s\S]*?function a0d\(\)\{var j=\[([\s\S]*?)\];a0d=function\(\)\{return j;\};return a0d\(\);\}/);
if (!sm) { console.log('NO MATCH'); process.exit(1); }
const loopBody = sm[1];
const target = parseInt(sm[2], 16);
const arrSrc = sm[3];
// Parse the string array literal
const arr = Function('"use strict"; return [' + arrSrc + '];')();
// Extract the a0k map (which indices feed the checksum) and replicate the checksum expression
const mapM = loopBody.match(/var a0k=\{u:(0x[0-9a-f]+),e:(0x[0-9a-f]+),d:(0x[0-9a-f]+),H:(0x[0-9a-f]+),J:(0x[0-9a-f]+)\}/);
const k = Object.fromEntries(Object.entries({u:mapM[1],e:mapM[2],d:mapM[3],H:mapM[4],J:mapM[5]}).map(([n, v]) => [n, parseInt(v, 16)]));
// The checksum expression (deobfuscated from the loop): -D(k.u)/1 + D(k.e)/2 + -D(k.d)/3*(-D(k.H)/4) + D(0xe5)/5 + -D(0xfe)/6*(-D(k.J)/7) + -D(k.H)/8 + D(k.J)/9
const D = (i) => { const s = arr[i - 0xcc]; return s.replace(/^(\d+).*/, '$1'); };
function checksum() {
  return -parseInt(D(k.u)) / 1 + parseInt(D(k.e)) / 2 + -parseInt(D(k.d)) / 3 * (-parseInt(D(k.H)) / 4) + parseInt(0xe5 - 0xcc >= 0 ? arr[0xe5 - 0xcc].replace(/^(\d+).*/, '$1') : '0') / 5 + -parseInt(arr[0xfe - 0xcc].replace(/^(\d+).*/, '$1')) / 6 * (-parseInt(D(k.J)) / 7) + -parseInt(D(k.H)) / 8 + parseInt(D(k.J)) / 9;
}
let rot = 0;
for (; rot < arr.length * 2; rot++) {
  let H;
  try { H = checksum(); } catch { H = NaN; }
  if (H === target) break;
  arr.push(arr.shift());
}
console.log('rotations:', rot, 'checksum ok:', checksum() === target);
// Now decode the big challenge script: replace C(0x..) with the string value
const bigScript = html.match(/a0N\(function\(\)\{([\s\S]*)$/);
let scr = bigScript ? bigScript[1] : html;
scr = scr.replace(/C\((0x[0-9a-f]+)\)/g, (_, h) => {
  const i = parseInt(h, 16) - 0xcc;
  const v = arr[i] !== undefined ? JSON.stringify(arr[i]) : `UNK(${h})`;
  return v;
});
// also a0y(0x..) refs
scr = scr.replace(/a0y\((0x[0-9a-f]+)\)/g, (_, h) => {
  const i = parseInt(h, 16) - 0xcc;
  const v = arr[i] !== undefined ? JSON.stringify(arr[i]) : `UNK(${h})`;
  return v;
});
console.log('---- DECODED CHALLENGE TAIL ----');
console.log(scr.slice(0, 4200));
