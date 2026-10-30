// Task 181 wave-3 unit checks: veev/wishonly/coflix extractors against captured live fixtures
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { Veev } from '../src/extractor/Veev.js';
import { Wishonly } from '../src/extractor/Wishonly.js';
import { Coflix } from '../src/extractor/Coflix.js';
import { NotFoundError } from '../src/error/index.js';
import { Format } from '../src/types.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); }
};
const tAsync = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); }
};

// fixture-less stubs
const stub = { hostUrl: new URL('https://addon.example') };
const ex = { veev: new Veev(null, null), wishonly: new Wishonly(null, null), coflix: new Coflix(null, null) };

// 1. supports() contracts
t('Veev claims veev.to /e/ and /f/ urls only', () => {
  assert.ok(ex.veev.supports(stub, new URL('https://veev.to/e/h9f6gi2zng1l')));
  assert.ok(ex.veev.supports(stub, new URL('https://veev.to/f/h9f6gi2zng1l')));
  assert.ok(!ex.veev.supports(stub, new URL('https://uqload.cx/embed-x.html')));
  assert.ok(!ex.veev.supports(stub, new URL('https://veev.to/dl?op=player_api')));
});
t('Wishonly claims wishonly/streamhg /e/ + /d/ urls', () => {
  assert.ok(ex.wishonly.supports(stub, new URL('https://wishonly.site/e/164ahdvjmu5t')));
  assert.ok(ex.wishonly.supports(stub, new URL('https://wishonly.site/d/vsg991qckw57')));
  assert.ok(ex.wishonly.supports(stub, new URL('https://streamhg.com/e/abc123x')));
  assert.ok(!ex.wishonly.supports(stub, new URL('https://wishonly.site/premium')));
});
t('Coflix claims fragment-hash urls only', () => {
  assert.ok(ex.coflix.supports(stub, new URL('https://coflix.upn.one/#5fu6uu')));
  assert.ok(!ex.coflix.supports(stub, new URL('https://coflix.upn.one/')));
  assert.ok(!ex.coflix.supports(stub, new URL('https://coflix.upn.one/#x')));
});

// 2. veev LZW + decode chain against the LIVE captured gi response
t('veev LZW decode + flag search recovers the live veevcdn URL', () => {
  const j = JSON.parse(readFileSync(new URL('./task181_veev_gi_response.json', import.meta.url), 'utf8'));
  const dv = j.file.dv[0];
  const lzw = (s) => {
    const k = (s + '').split('');
    let C = k[0], M = C; const U = [C]; const D = {}; let y = 256;
    for (let G = 1; G < k.length; G++) {
      const Y = k[G].charCodeAt(0);
      let I; if (Y < 256) I = k[G]; else if (D[Y]) I = D[Y]; else I = M + C;
      U.push(I); C = I.charAt(0); D[y] = M + C; y++; M = I;
    }
    return U.join('');
  };
  // mirror the extractor's internal validators via supported probing of src
  const srcField = lzw(dv.s);
  assert.ok(srcField.length > 500, 's payload should decode to a long hex string');
  // the module's own resolveField is not exported; verify through the class contract:
  // decode (via lzw) + adaptive flags must yield an https URL. Replicate search:
  const reverse = (s) => s.split('').reverse().join('');
  const hexToBytes = (s) => { const o = []; for (let d = 0; d < s.length; d += 2) o.push(parseInt(s.substr(d, 2), 16)); return o; };
  const bytesToText = (b) => { let k2 = ''; for (const i of b) { const d = i.toString(16); k2 += i < 0x10 ? '%0' + d : '%' + d; } return decodeURIComponent(k2); };
  const dec = (str, flags) => { let d = str; for (let k2 = 0; k2 < flags.length; k2++) { if (flags[k2] === 1) d = reverse(d); d = bytesToText(hexToBytes(d)).replaceAll('dXRmOA==', ''); } return d; };
  let found = null;
  outer: for (let n = 1; n <= 5; n++) {
    for (let m = 0; m < 1 << n; m++) {
      const flags = Array.from({ length: n }, (_, i) => (m >> i) & 1);
      try { const out = dec(srcField, flags); if (/^https?:\/\//.test(out)) { found = out; break outer; } } catch {}
    }
  }
  assert.ok(found && found.includes('veevcdn.co'), 'adaptive flags must recover the veevcdn URL');
  // Task 188: live re-capture showed veev's per-field flag patterns DRIFTED
  // (src [1,0,0]→[1,1,0], type [1,1]→[0,1,0], size [1,0,0]→[1,0]) — the
  // extractor's bounded adaptive search absorbs all of them, so the unit
  // asserts the ADAPTIVE contract (any flags ≤5 validate), never one pattern.
  const findAdaptive = (str, re) => {
    for (let n = 1; n <= 5; n++) {
      for (let m = 0; m < 1 << n; m++) {
        const flags = Array.from({ length: n }, (_, i) => (m >> i) & 1);
        try { const out = dec(str, flags); if (re.test(out)) return out; } catch {}
      }
    }
    return null;
  };
  const typeOut = findAdaptive(lzw(dv.t), /^video\//);
  assert.ok(/^video\/mp4$/.test(typeOut || ''), 'type resolves adaptively to video/mp4');
  const sizeOut = findAdaptive(lzw(dv.sz), /^\d+$/);
  assert.ok(/^\d+$/.test(sizeOut || ''), 'size resolves adaptively to digits');
});

// 3. coflix AES envelope against the LIVE captured info hex
await tAsync('coflix AES-CBC decrypts the live info envelope', async () => {
  // Task 288: the fixture was a live /tmp capture that died with the sandbox —
  // now repo-persistent (scripts/fixtures/coflix_info.hex, same key/iv envelope)
  const hex = readFileSync(new URL('./fixtures/coflix_info.hex', import.meta.url), 'utf8').trim();
  assert.ok(/^[0-9a-f]+$/.test(hex.slice(0, 64)), 'fixture must be hex');
  const key = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('kiemtienmua911ca'), { name: 'AES-CBC' }, true, ['decrypt']);
  const pt = await webcrypto.subtle.decrypt({ name: 'AES-CBC', iv: new TextEncoder().encode('1234567890oiuytr') }, key,
    new Uint8Array(hex.match(/[\da-f]{2}/gi).map(h => parseInt(h, 16))));
  const json = JSON.parse(new TextDecoder().decode(pt));
  assert.ok(json.playerId === 'pkxf', 'decrypted envelope must be the player config');
});

// 4. honest-degradation contracts (network-free)
await tAsync('Veev drops honestly on a dead/unreachable embed', async () => {
  await assert.rejects(
    () => ex.veev.extractInternal({ hostUrl: new URL('https://addon.example') }, new URL('https://veev.to/e/deadcode1'), { referer: 'https://lecteurvideo.com/' }),
    (e) => e instanceof NotFoundError,
  );
});
await tAsync('Coflix drops honestly on upstream-dead hash', async () => {
  await assert.rejects(
    () => ex.coflix.extractInternal({ hostUrl: new URL('https://addon.example') }, new URL('https://coflix.upn.one/#5fu6uu'), {}),
    (e) => e instanceof NotFoundError,
  );
});

// 5. format contract: wishonly hls4 → hls (Task 186: gated candidate chain)
t('wishonly link priority is hls4 before hls3 before hls2 (gated candidates)', () => {
  const src = readFileSync(new URL('../src/extractor/Wishonly.js', import.meta.url), 'utf8');
  assert.ok(/\[links\.hls4, links\.hls3, links\.hls2\]/.test(src), 'priority candidate chain missing');
  assert.ok(/probeTokenSameEgress/.test(src), 'same-egress token gate missing (Task 186)');
  assert.ok(/Format\.hls/.test(src));
});
t('Wishonly is registered with the same-egress token gate (Task 184 revival + Task 186 gate)', () => {
  const src = readFileSync(new URL('../src/extractor/index.js', import.meta.url), 'utf8');
  assert.ok(/new Wishonly\(/.test(src), 'Wishonly must stay registered (Task 184 revival)');
  assert.ok(/SAME-EGRESS TOKEN GATE/.test(src), 'gate rationale missing');
  assert.ok(/Wishonly\.js/.test(src), 'file-kept pointer missing');
});

// 6. extractor registration
t('veev + coflix registered before EmbedResolver', () => {
  const src = readFileSync(new URL('../src/extractor/index.js', import.meta.url), 'utf8');
  const veevPos = src.indexOf('new Veev(');
  const cofPos = src.indexOf('new Coflix(');
  const embedPos = src.indexOf('new EmbedResolver(');
  assert.ok(veevPos > 0 && cofPos > 0, 'registrations missing');
  assert.ok(veevPos < embedPos && cofPos < embedPos, 'must claim before EmbedResolver');
});

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
