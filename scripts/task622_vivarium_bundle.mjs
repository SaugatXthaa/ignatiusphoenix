// Task 622 — decode vivarium's obfuscated bundle URL and extract x-cv
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { guardedProbeFetch } = require_('../src/utils/guardedProbe.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';

const b64 = 'dAQ1PiMvdCgvOi8yOHQ4My41MCh0bG9uPz9vOj5rbz84Ym9ia3UxKA==';
const decoded = Buffer.from(b64, 'base64').toString('binary').split('').map(c => String.fromCharCode(c.charCodeAt(0) ^ 91)).join('');
console.log('bundle URL:', decoded);
const bundleUrl = new URL(decoded, 'https://vivarium.st/').href;

async function get(url) {
  const r = await guardedProbeFetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  return { status: r.status, url: r.url, body: await r.text() };
}

const b = await get(bundleUrl);
console.log('bundle:', b.status, 'len', b.body.length);

// hunt x-cv + signing shape
const xcv = [...new Set([...b.body.matchAll(/(["'])x-cv\1\s*[:,]\s*["']?([0-9a-fA-F]{6,24})/g)].map(m => m[2]))];
console.log('x-cv candidates:', xcv);
// broader: any 12-hex string near 'cv' keys
const cvHex = [...new Set([...b.body.matchAll(/(?:cv|clientVersion|client_version)["':\s=]{1,8}["']([0-9a-f]{10,16})["']/gi)].map(m => m[1]))];
console.log('clientVersion hex:', cvHex);
// the /api/n and /api/es references
console.log('has /api/n:', /\/api\/n/.test(b.body), '| /api/es:', /\/api\/es/.test(b.body), '| /api/c:', /\/api\/c\?/.test(b.body));
// sign message shape
const signShape = b.body.match(/.{80}x-sig.{120}/);
if (signShape) console.log('x-sig ctx:', signShape[0].replace(/\s+/g, ' ').slice(0, 200));
