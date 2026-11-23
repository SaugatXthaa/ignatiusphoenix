// Signature shape test: captured in-page (path, ts, nonce, sig) vs our signer
// with the OLD secret under several message shapes.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const p = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

// captured from the live app (viv_pw_full run)
const PATH = '/api/es?id=1611767&type=movie&dubs=1';
const TS = '1795459290';
const NONCE = '948e5649c27a89412399584b0b54e67a.1795459414.9b81858260f5b067032eba273feb69cb';
const SIG = 'f4f62c5c1a45f74aedc3a2722f7a8abb569b5f79e99a2d8f66fbcb0eb6edd33c';

const OLD = '51e87f5e8e951aa213fe48de7478cc0bf0e06b4eaa53cd948f97afd1b5f2b596';
const CV = '54d46c90b2dd';

const shapes = {
  'upload shape (m\\np\\nts\\nnonce\\ns)': p.signRequest('GET', PATH, TS, NONCE),
  'no nonce line': p.signRequest('GET', PATH, TS, ''),
  'secret only old-shape + cv in msg': (() => {
    const bytes = p.encodeUtf8(`GET\n${PATH}\n${TS}\n${NONCE}\n${CV}\n${OLD}`);
    return p.hmacSha256Hex(bytes);
  })(),
  'cv before secret': (() => {
    const bytes = p.encodeUtf8(`GET\n${PATH}\n${TS}\n${CV}\n${NONCE}\n${OLD}`);
    return p.hmacSha256Hex(bytes);
  })(),
};
let anyMatch = false;
for (const [name, sig] of Object.entries(shapes)) {
  const match = sig === SIG;
  if (match) anyMatch = true;
  console.log(`${match ? '*** MATCH' : 'no     '} ${name}: ${sig.slice(0, 24)}…`);
}
console.log(anyMatch ? '=> OLD SECRET + a shape variant is correct' : '=> HMAC secret has ROTATED (or message includes unknown fields)');
