// Task 616: offline seal verification against the live body.
import { createRequire } from 'module';
import crypto from 'crypto';
const require_ = createRequire(import.meta.url);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IKM_OLD = Buffer.from('8e02ce431d26fe6a2ec026618d44ee3554c88d8fda2b9901ef1568f21ecb42e8', 'hex');
const IKM_NEW = Buffer.from('f50c25cdc4fb974c90aace7684388e5a64521117877bab8a342dff0f36902907', 'hex');

function hkdf(ikm, salt, info, len = 32) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
}
function gcmDec(key, iv, ct) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
}

(async () => {
  const res = await fetch('https://gotaku.to/api/v1/titles/vbhgad/episodes?k=11', { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const body = Buffer.from(await res.arrayBuffer());
  console.log('status', res.status, 'len', body.length, 'verByte', body[0]);
  for (const [name, ikm] of [['old', IKM_OLD], ['new', IKM_NEW]]) {
    for (const info of ['api-seal|v1', 'api-seal|v2']) {
      try {
        const key = hkdf(ikm, Buffer.alloc(0), Buffer.from(info));
        const pt = gcmDec(key, body.subarray(1, 13), body.subarray(13));
        console.log(`DECRYPT OK: ikm=${name} info="${info}" len=${pt.length} head=${pt.subarray(0, 60).toString('utf8')}`);
        process.exit(0);
      } catch (e) { console.log(`fail: ikm=${name} info="${info}" ${e.message.slice(0, 50)}`); }
    }
  }
})();
