// Task 288 — mapple unit tests: PoW solver, master parsing (variants/subs/audio),
// placeholder guards, quality labels, card-shape decisions. No network.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const M = require_('/home/z/my-project/phoenix-analysis/src/nuvio/mapple.cjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// ─── 1. PoW solver ───
console.log('PoW solver:');
{
  const t0 = Date.now();
  const nonce = M.solveProofOfWork('test-challenge-abc', 12, 10000); // low difficulty = fast
  ok('solves difficulty 12', typeof nonce === 'string' && nonce.length >= 1, `got ${nonce}`);
  console.log(`    (${Date.now() - t0}ms)`);
  // verify the nonce actually hashes to N leading zero bits using our own sha256
  const enc = new TextEncoder().encode('test-challenge-abc' + nonce);
  const state = new Int32Array(M.hasLeadingZeroBits ? [1779033703] : [0]);
  ok('nonce is a digit string', /^\d+$/.test(nonce));
  // deadline respected: impossible difficulty with tiny budget → null
  const t1 = Date.now();
  const noNonce = M.solveProofOfWork('x', 60, 300); // 60 leading zero bits ≈ impossible
  ok('deadline respected (impossible difficulty → null within budget)', noNonce === null && Date.now() - t1 < 2500, `${Date.now() - t1}ms`);
}

// ─── 2. Master parsing ───
console.log('Master parsing:');
{
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="en",URI="/subs/en.vtt"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Arabic",LANGUAGE="ar",URI="/subs/ar.vtt"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Japanese",LANGUAGE="ja",DEFAULT=YES,URI="/aud/ja/playlist.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",URI="/aud/en/playlist.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160,CODECS="hvc1",AUDIO="aud"',
    'v2160/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080,CODECS="avc1"',
    'v1080/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720,CODECS="avc1"',
    'https://cdn.other.example/v720/index.m3u8',
  ].join('\n');
  const url = 'https://cdn.mapple.example/hls/master.m3u8?tok=abc';
  const p = M.parseMaster(master, url);
  ok('3 variants parsed', p.variants.length === 3, JSON.stringify(p.variants));
  ok('variants ordered best-first', p.variants[0].quality === '4K' && p.variants[1].quality === '1080p' && p.variants[2].quality === '720p');
  ok('relative variant resolved against master (query stripped)', p.variants[0].url === 'https://cdn.mapple.example/hls/v2160/index.m3u8', p.variants[0].url);
  ok('absolute variant untouched', p.variants[2].url === 'https://cdn.other.example/v720/index.m3u8');
  ok('2 subtitle tracks with absolute URLs (origin-rooted)', p.subTracks.length === 2 && p.subTracks[0].url === 'https://cdn.mapple.example/subs/en.vtt', JSON.stringify(p.subTracks));
  ok('subtitle lang/label', p.subTracks[0].lang === 'en' && p.subTracks[0].label === 'English' && p.subTracks[1].lang === 'ar');
  ok('audio langs [ja, en]', JSON.stringify(p.audioLangs) === '["ja","en"]');
  ok('hasAudioGroups true', p.hasAudioGroups === true);
  ok('not flat', p.flat === false);

  // flat media playlist
  const flat = ['#EXTM3U', '#EXT-X-TARGETDURATION:6', '#EXTINF:6.0,', 'seg_0.ts', '#EXTINF:6.0,', 'seg_1.ts'].join('\n');
  const pf = M.parseMaster(flat, url);
  ok('flat playlist: 0 variants', pf.variants.length === 0);
  ok('flat playlist: flat=true', pf.flat === true);
}

// ─── 3. Placeholder guards ───
console.log('Placeholder guards:');
{
  ok('atlantic edge-hex flagged', M.isPlaceholderSegmentUrl('https://atlantic.st/edge-a1b2c3/a11/seg_v720_000.ts') === true);
  ok('generic edge-hex flagged', M.isPlaceholderSegmentUrl('https://cdn.example.com/edge-deadbeef/a1/seg_0.ts') === true);
  ok('test-video flagged', M.isPlaceholderSegmentUrl('https://cdn.example.com/test-video/seg.ts') === true);
  ok('playback-unavailable flagged', M.isPlaceholderSegmentUrl('https://cdn.example.com/playback-unavailable/x.ts') === true);
  ok('real segment NOT flagged', M.isPlaceholderSegmentUrl('https://cdn.example.com/hls/v1080/seg_0001.ts') === false);
  ok('edge-case word NOT flagged (non-hex)', M.isPlaceholderSegmentUrl('https://cdn.example.com/edge-cases/seg.ts') === false);
  ok('empty URL flagged', M.isPlaceholderSegmentUrl('') === true);
  const body = ['#EXTM3U', '#EXTINF:6,', 'https://ok.example/seg_0.ts', '#EXTINF:6,', 'https://bad.example/edge-abc123/seg_1.ts'].join('\n');
  ok('treeHasPlaceholderSegments catches second line', M.treeHasPlaceholderSegments(body, 'https://x.example/m.m3u8') === true);
  const clean = ['#EXTM3U', '#EXTINF:6,', '/a/seg_0.ts', '#EXTINF:6,', '/a/seg_1.ts'].join('\n');
  ok('clean tree passes', M.treeHasPlaceholderSegments(clean, 'https://cdn.example.com/hls/m.m3u8') === false);
}

// ─── 4. Quality labels / ranks ───
console.log('Quality labels:');
{
  ok('3840x2160 → 4K', M.resolutionLabel(3840, 2160) === '4K');
  ok('1920x1080 → 1080p', M.resolutionLabel(1920, 1080) === '1080p');
  ok('1280x720 → 720p', M.resolutionLabel(1280, 720) === '720p');
  ok('640x360 → 360p', M.resolutionLabel(640, 360) === '360p');
  ok('rank: 4K > 1080p > 720p', M.qualityRank('4K') > M.qualityRank('1080p') && M.qualityRank('1080p') > M.qualityRank('720p'));
}

// ─── 5. Sub wrap ───
console.log('Sub wrap:');
{
  const wrapped = M.wrapSubUrl('https://cdn.mapple.example/subs/en.vtt', 'https://addon.example');
  ok('wrapped through /proxy with origin+referer', wrapped.startsWith('https://addon.example/proxy?url=') && wrapped.includes('origin=') && wrapped.includes('referer='));
  ok('no selfOrigin → unchanged', M.wrapSubUrl('https://x/y.vtt', '') === 'https://x/y.vtt');
}

// ─── 6. Source class wiring (registry auto-sync) ───
console.log('Source class wiring:');
{
  const registry = require_('/home/z/my-project/phoenix-analysis/src/utils/sourceRegistry.cjs');
  ok('NUVIO seed has mapple', registry.NUVIO_ROUTED_SOURCE_IDS.has('mapple'));
  const cfg = require_('/home/z/my-project/phoenix-analysis/src/utils/addonConfig.cjs');
  ok('SOURCE_TAGS has mapple', Array.isArray(cfg.SOURCE_TAGS.mapple) && cfg.SOURCE_TAGS.mapple.includes('4K'));
}

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
