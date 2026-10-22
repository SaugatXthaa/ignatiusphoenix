// Task 223 A2b — prod egress A/B matrix for the vidnest surface.
// Each probe individually fenced so one tarpit can't kill the run.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const enc = encodeURIComponent;

async function probe(label, url, timeoutMs = 30000) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const body = (await r.text()).slice(0, 200).replace(/\s+/g, ' ');
    console.log(`${label.padEnd(38)} → ${r.status} @${((Date.now() - t0) / 1000).toFixed(1)}s  ${body}`);
    return body;
  } catch (e) {
    console.log(`${label.padEnd(38)} → ${e.name === 'TimeoutError' ? 'TARPIT/TIMEOUT' : e.cause?.code || e.message} @${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return '';
  }
}

// 1. Host-level reachability from prod's IP
console.log('=== prod egress: host-level ===');
await probe('new.vidnest.fun root', `${PROD}/proxy?url=${enc('https://new.vidnest.fun/')}`, 25000);
await probe('new.vidnest.fun API path', `${PROD}/proxy?url=${enc('https://new.vidnest.fun/hianime/anime/21/1/sub')}&forceHls=1`, 25000);
await probe('vidnest.fun API path (main dom)', `${PROD}/proxy?url=${enc('https://vidnest.fun/hianime/anime/21/1/sub')}&forceHls=1`, 25000);
await probe('www.vidnest.fun API path', `${PROD}/proxy?url=${enc('https://www.vidnest.fun/hianime/anime/21/1/sub')}&forceHls=1`, 25000);

// 2. vidnest CDN edge from prod's IP (fresh master from sandbox first)
const { gotScraping } = await import('got-scraping');
let master = '';
try {
  const r = await gotScraping({
    url: 'https://new.vidnest.fun/hianime/anime/21/1/sub',
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' },
    throwHttpErrors: false, timeout: { request: 15000 },
  });
  const j = JSON.parse(String(r.body));
  const ALPHABET = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';
  const table = new Uint8Array(256);
  for (let i = 0; i < ALPHABET.length; i++) table[ALPHABET.charCodeAt(i)] = i;
  const str = j.encrypted ? j.data : '';
  const bytes = new Uint8Array(str.length);
  let n = 0;
  for (let a = 0; a < str.length; a += 4) {
    const l = table[str.charCodeAt(a)] ?? 64, u = table[str.charCodeAt(a + 1)] ?? 64;
    const dd = table[str.charCodeAt(a + 2)] ?? 64, h = table[str.charCodeAt(a + 3)] ?? 64;
    bytes[n++] = l << 2 | u >> 4;
    if (dd !== 64) bytes[n++] = (u & 15) << 4 | dd >> 2;
    if (h !== 64) bytes[n++] = (dd & 3) << 6 | h;
  }
  master = JSON.parse(Buffer.from(bytes.subarray(0, n)).toString('utf-8'))?.sources?.[0]?.file || '';
} catch { /* below prints it */ }
console.log(`\nfresh master from sandbox: ${master || '(api fail)'}`);
if (master) {
  console.log('=== prod egress: vidnest CDN edge (megap.shiora.top) ===');
  await probe('master + referer', `${PROD}/proxy?url=${enc(master)}&referer=${enc('https://megaplay.buzz/')}`, 25000);
  // get a second master token and try without referer
  try {
    const r2 = await gotScraping({
      url: 'https://new.vidnest.fun/hianime/anime/21/1/dub',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' },
      throwHttpErrors: false, timeout: { request: 15000 },
    });
    const j2 = JSON.parse(String(r2.body));
    const ALPHABET = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';
    const table = new Uint8Array(256);
    for (let i = 0; i < ALPHABET.length; i++) table[ALPHABET.charCodeAt(i)] = i;
    const str = j2.encrypted ? j2.data : '';
    const bytes = new Uint8Array(str.length);
    let n = 0;
    for (let a = 0; a < str.length; a += 4) {
      const l = table[str.charCodeAt(a)] ?? 64, u = table[str.charCodeAt(a + 1)] ?? 64;
      const dd = table[str.charCodeAt(a + 2)] ?? 64, h = table[str.charCodeAt(a + 3)] ?? 64;
      bytes[n++] = l << 2 | u >> 4;
      if (dd !== 64) bytes[n++] = (u & 15) << 4 | dd >> 2;
      if (h !== 64) bytes[n++] = (dd & 3) << 6 | h;
    }
    const master2 = JSON.parse(Buffer.from(bytes.subarray(0, n)).toString('utf-8'))?.sources?.[0]?.file || '';
    if (master2) await probe('master2 NO referer', `${PROD}/proxy?url=${enc(master2)}`, 25000);
  } catch { console.log('second master fetch failed'); }
}

// 3. Does the MEGAPLAY family edge (fetch.nexabloom.top) still work from prod? (control)
console.log('=== control: megaplay family edge from prod ===');
await probe('megaplay.buzz root', `${PROD}/proxy?url=${enc('https://megaplay.buzz/')}`, 25000);
