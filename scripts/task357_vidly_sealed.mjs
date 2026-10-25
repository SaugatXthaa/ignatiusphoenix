// Task 357 — vidly.pro sealed-payload decoder (byte-exact port of the embed
// bundle's `ta` function: FNV-derived 4-word key from the 12-byte nonce +
// quarter-round stream cipher, chunk 259 tl="vY7#qL2!mZ9@wK4$").
function imul(a, b) { return Math.imul(a, b) >>> 0; }

function deriveWords(nonceBytes, keyStr) {
  const words = [];
  for (let s = 0; s < 4; s++) {
    let n = ((0x811c9dc5 ^ Math.imul(0x9e3779b9, s)) >>> 0);
    for (let i = 0; i < keyStr.length; i++) n = imul(n ^ keyStr.charCodeAt(i), 0x1000193);
    for (let i = 0; i < nonceBytes.length; i++) n = imul(n ^ nonceBytes[i], 0x1000193);
    words.push(n >>> 0);
  }
  return words;
}

export function decodeSealed(sealed, keyStr = 'vY7#qL2!mZ9@wK4$') {
  if (!sealed.startsWith('v1.')) throw new Error('bad payload');
  const b64 = sealed.slice(3).replace(/-/g, '+').replace(/_/g, '/');
  const bin = Buffer.from(b64, 'base64');
  const nonce = bin.subarray(0, 12);
  const ct = Buffer.from(bin.slice(12)); // mutable copy
  const [w0, w1, w2, w3] = deriveWords(nonce, keyStr);
  let s0 = w0, n0 = w1, l0 = w2, a0 = w3;
  let r = 0;
  for (let i = 0; i < ct.length; i++) {
    if ((i & 3) === 0) {
      l0 >>>= 0; a0 >>>= 0;
      const e = ((s0 >>> 0) + (n0 >>> 0)) | 0;
      s0 = (n0 ^ (n0 >>> 9)) >>> 0;
      n0 = (l0 + (l0 << 3)) | 0;
      l0 = (((l0 << 21) | (l0 >>> 11)) + ((e + ((a0 = (a0 + 1) | 0)) | 0)) | 0) | 0;
      r = e >>> 0;
    }
    ct[i] ^= (r >>> ((i & 3) * 8)) & 255;
  }
  return JSON.parse(ct.toString('utf8'));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sealed = process.argv[2];
  const out = decodeSealed(sealed);
  console.log(JSON.stringify(out, null, 2).slice(0, 2000));
}
