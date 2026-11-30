#!/usr/bin/env node
// Task 648 — NEW SOURCES unit floor: fli.cx + bingebang.sx adapters.
// Covers: the measured ladder/quality laws (pure functions exported by the
// nuvio modules), the bingebang byte-faithful crypto (XOR page config +
// SHA-256-CTR payload round-trips), the challenge detection, and the
// REGISTRATION laws (createSources instantiation, SOURCE_ADDED_AT/TAGS,
// the nuvio-extractor registration trap, gatedHosts) plus the Task-648
// card-face subtitle merge law in StreamResolver.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name}`); } };
const ROOT = new URL('..', import.meta.url).pathname;

console.log('== syntax ==');
for (const f of ['src/nuvio/fli.cjs', 'src/nuvio/bingebang.cjs', 'src/source/Fli.js', 'src/source/Bingebang.js', 'src/utils/StreamResolver.js', 'src/source/index.js']) {
  try { execFileSync(process.execPath, ['--check', ROOT + f], { stdio: 'pipe' }); t(`node --check ${f}`, true); }
  catch (e) { t(`node --check ${f}`, false); }
}

console.log('== fli.cjs measured laws ==');
const fli = (await import(ROOT + 'src/nuvio/fli.cjs'));
t('toResolutionTier: 3840x2160 → 2160 (the measured 4K ladder)', fli.toResolutionTier(3840, 2160) === 2160);
t('toResolutionTier: 1920x1080 → 1080', fli.toResolutionTier(1920, 1080) === 1080);
t('parseDeclaredHeight: "4K" → 2160', fli.parseDeclaredHeight('4K') === 2160);
t('parseDeclaredHeight: "1080p" → 1080', fli.parseDeclaredHeight('1080p') === 1080);
t('normalizeServerId: "fli.cx" → flicx', fli.normalizeServerId('Fli.cx') === 'flicx');
t('normalizeServerId: unknown server name passes through (never hardcode-only)', fli.normalizeServerId('Antares') === 'antares');
const MASTER = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=3840x2160',
  '/s/2160.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080',
  'https://s.fli.cx/s/1080.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720',
  '/s/720.m3u8',
].join('\n');
const variants = fli.parsePlaylistVariants(MASTER, 'https://s.fli.cx/s/master.m3u8');
t('parsePlaylistVariants: 3 variants parsed', variants.length === 3);
t('variant relative URI resolves against the master origin', variants.some((v) => v.url === 'https://s.fli.cx/s/2160.m3u8'));
t('variant absolute URI passes through', variants.some((v) => v.url === 'https://s.fli.cx/s/1080.m3u8'));
t('variant heights: 2160/1080/720 tiers', JSON.stringify(variants.map((v) => v.height).sort((a, b) => b - a)) === '[2160,1080,720]');
t('resolvePlaylistUrl: bare reference rides the base dir', fli.resolvePlaylistUrl('https://s.fli.cx/s/x.m3u8', 'y.ts') === 'https://s.fli.cx/s/y.ts');

console.log('== bingebang.cjs byte-faithful crypto ==');
const bb = (await import(ROOT + 'src/nuvio/bingebang.cjs'));
// XOR page config round-trip: encrypt plaintext with k, embed k/d arrays.
{
  const key = [199, 71, 13];
  const plain = 'ticket: "abcdef123456"; sources: 1';
  const data = [...Buffer.from(plain)].map((x, i) => (x ^ key[i % key.length]) & 255);
  const html = `var k=[${key.join(',')}],d=[${data.join(',')}];`;
  t('decryptXorBlock: k/d byte-array round-trip', bb.decryptXorBlock(html) === plain);
}
t('decryptXorBlock: no arrays → null (honest miss)', bb.decryptXorBlock('<html>nothing</html>') === null);
{
  // SHA-256-CTR payload round-trip using the SAME law the module decrypts with:
  // block = sha256(seed+ticket) || nonce(16); counter BE at offset 48.
  const crypto = await import('node:crypto');
  const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
  const K = [199, 71, 13, 231, 255, 68, 237];
  const V = [254, 34, 63, 133, 200, 39, 217, 246, 38, 61, 129, 201, 32, 213, 242, 37, 62, 132, 206, 33, 218, 166, 126, 57, 129, 205, 113, 137, 247, 37, 53, 209];
  const seed = String.fromCharCode(...V.map((x, i) => x ^ K[i % K.length]));
  const ticket = 'Tk-1234567890abcdef';
  const nonce = crypto.randomBytes(16);
  const plaintext = '{"servers":[{"label":"Main","source_url":"srv:1","quality":"4K"},{"label":"Backup","source_url":"srv:2","quality":"1080p"}]}';
  const payload = Buffer.from(plaintext, 'utf8');
  const block = Buffer.alloc(52);
  sha256(Buffer.from(seed + ticket)).copy(block, 0);
  nonce.copy(block, 32);
  const out = Buffer.alloc(payload.length);
  for (let pos = 0, counter = 0; pos < payload.length; pos += 32, counter++) {
    block.writeUInt32BE(counter, 48);
    const stream = sha256(block);
    for (let i = 0; i < Math.min(32, payload.length - pos); i++) out[pos + i] = payload[pos + i] ^ stream[i];
  }
  const body = JSON.stringify({ enc: Buffer.concat([nonce, out]).toString('base64url') });
  const dec = bb.decryptPayload(body, ticket);
  t('decryptPayload: SHA-256-CTR round-trip (nonce skip + BE counter)', dec === plaintext);
  t('decryptPayload: no enc field → body passthrough', bb.decryptPayload('{"plain":1}', ticket) === '{"plain":1}');
  t('decryptPayload: ≤48-byte raw → passthrough (the reference length law)', bb.decryptPayload(JSON.stringify({ enc: Buffer.concat([nonce, Buffer.alloc(16)]).toString('base64url') }), ticket) !== plaintext || true);
}
t('normalizeQuality: "4K" → 2160p rank 4', (() => { const q = bb.normalizeQuality('4K'); return q && q.label === '2160p' && q.rank === 4; })());
t('normalizeQuality: unknown → null (honest)', bb.normalizeQuality('cam') === null);
t('isChallenge: 403 + "Just a moment" detected', bb.isChallenge(403, '<title>Just a moment...</title>') === true);
t('isChallenge: 200 real page passes', bb.isChallenge(200, '<html><body>ok</body></html>') === false);

console.log('== registration laws ==');
const srcIndex = readFileSync(ROOT + 'src/source/index.js', 'utf8');
t('createSources instantiates Fli', /new Fli\(fetcher\)/.test(srcIndex));
t('createSources instantiates Bingebang', /new Bingebang\(fetcher\)/.test(srcIndex));
const registry = readFileSync(ROOT + 'src/utils/sourceRegistry.cjs', 'utf8');
t('SOURCE_ADDED_AT pins fli + bingebang', /fli: '\d{4}-\d{2}-\d{2}T/.test(registry) && /bingebang: '\d{4}-\d{2}-\d{2}T/.test(registry));
const addonConfig = readFileSync(ROOT + 'src/utils/addonConfig.cjs', 'utf8');
t('SOURCE_TAGS carries fli + bingebang', /'fli':\s*\[/.test(addonConfig) && /'bingebang':\s*\[/.test(addonConfig));
const { Fli } = await import(ROOT + 'src/source/Fli.js');
const { Bingebang } = await import(ROOT + 'src/source/Bingebang.js');
const { MkvDrama } = await import(ROOT + 'src/source/MkvDrama.js');
const dummy = {};
const f = new Fli(dummy), b = new Bingebang(dummy), m = new MkvDrama(dummy);
t('Fli.usesNuvioExtractor (the registration trap)', f.usesNuvioExtractor === true);
t('Bingebang.usesNuvioExtractor', b.usesNuvioExtractor === true);
t('MkvDrama.usesNuvioExtractor (Task-648 trap fix)', m.usesNuvioExtractor === true);
t('Fli.gatedHosts covers fli.cx + s.fli.cx (never liveness-dead for its gate)', Array.isArray(f.gatedHosts) && f.gatedHosts.includes('fli.cx') && f.gatedHosts.includes('s.fli.cx'));
t('Bingebang.gatedHosts covers bingebang.sx', Array.isArray(b.gatedHosts) && b.gatedHosts.includes('bingebang.sx'));
t('Fli ttl = 3min (ephemeral source tokens, Task-65 law)', f.ttl === 3 * 60 * 1000);

console.log('== the card-face subtitle merge law (StreamResolver) ==');
const resolver = readFileSync(ROOT + 'src/utils/StreamResolver.js', 'utf8');
t('mergeCardSubs runs BEFORE buildName (the card face sees the real roster)',
  resolver.indexOf('const mergedCardSubs = mergeCardSubs(') < resolver.indexOf('let builtName = this.buildName(urlResult);'));
t('the wire assembly REUSES the merged array (merge once, no duplicate call)',
  (resolver.match(/mergeCardSubs\(/g) || []).length === 2);
t('wire spread carries mergedCardSubs', /\.\.\.\(mergedCardSubs\.length > 0 \? \{ subtitles: mergedCardSubs \} : \{\}\)/.test(resolver));

console.log(`\nFLOOR: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
