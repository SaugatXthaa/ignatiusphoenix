// Task 287 — focused unit tests for the Atlantic splash fixes (pure helpers
// + live-upstream behavioral check). Run: node scripts/task287_unit.mjs
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const atl = require_('/home/z/my-project/phoenix-analysis/src/nuvio/atlantic.cjs');

const { treeHasPlaceholderSegments, isPlaceholderSegmentUrl } = atl;
let pass = 0, fail = 0;
const t = (name, got, want) => {
  const ok = got === want;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} (got ${got}, want ${want})`);
  ok ? pass++ : fail++;
};

// ── isPlaceholderSegmentUrl ──
t('edge- hex path caught', isPlaceholderSegmentUrl('https://atlantic.st/edge-7a3e91d0/a11/seg_v720_000.ts'), true);
t('edge- hex on foreign host caught', isPlaceholderSegmentUrl('https://cdn.example.com/edge-7a3e91d0/seg.ts'), true);
t('test-video caught', isPlaceholderSegmentUrl('https://atlantic.st/test-video/seg_001.ts'), true);
t('atlantic.st origin caught', isPlaceholderSegmentUrl('https://atlantic.st/anything/seg.ts'), true);
t('subdomain atlantic.st caught', isPlaceholderSegmentUrl('https://www.atlantic.st/x.ts'), true);
t('real transcode.cfd passes', isPlaceholderSegmentUrl('https://iad-01.transcode.cfd/m3u8-proxy.m3u8?data=abc'), false);
t('real multicdn passes', isPlaceholderSegmentUrl('https://totallyacdn.org/multicdn/sp-06/s?data=x&exp=1&sig=a'), false);
t('real zenoak passes', isPlaceholderSegmentUrl('https://moon.zenoak.top/vdb/czN/index-s1080p-v1-a1.m3u8'), false);
t('edge- non-hex NOT caught (false-positive guard)', isPlaceholderSegmentUrl('https://cdn.example.com/edge-abcxyz/seg.ts'), false);
t('edge- short-hex NOT caught (6+ required)', isPlaceholderSegmentUrl('https://cdn.example.com/edge-abc12/seg.ts'), false);
t('null caught', isPlaceholderSegmentUrl(null), true);
t('relative resolves against base', (() => {
  try { return isPlaceholderSegmentUrl(new URL('/edge-7a3e91d0/a.ts', 'https://atlantic.st/').href); } catch { return 'throw'; }
})(), true);

// ── treeHasPlaceholderSegments ──
t('real tree clean', treeHasPlaceholderSegments('#EXTM3U\n#EXTINF:4.0,\nhttps://totallyacdn.org/multicdn/sp-06/s?data=x\n#EXT-X-ENDLIST', 'https://totallyacdn.org/cdn-m3u8?payload=p'), false);
t('splash first line', treeHasPlaceholderSegments('#EXTM3U\nhttps://atlantic.st/edge-7a3e91d0/a11/seg.ts\n', 'https://x/'), true);
t('splash LATER line (the Task 287 gap)', treeHasPlaceholderSegments('#EXTM3U\nhttps://totallyacdn.org/multicdn/sp-06/s?data=a\nhttps://atlantic.st/edge-7a3e91d0/a11/seg_001.ts\n', 'https://x/'), true);
t('splash later via test-video', treeHasPlaceholderSegments('#EXTM3U\nhttps://totallyacdn.org/multicdn/sp-06/s?data=a\nhttps://atlantic.st/test-video/seg_010.ts\n', 'https://x/'), true);
t('relative splash line with base', treeHasPlaceholderSegments('#EXTM3U\n/edge-7a3e91d0/a11/seg_000.ts\n', 'https://atlantic.st/cdn/child.m3u8'), true);
t('empty body → clean=false', treeHasPlaceholderSegments('', 'https://x/'), false);
t('comment-only lines ignored', treeHasPlaceholderSegments('#EXTM3U\n# a comment mentioning atlantic.st/edge-123456/ does not count\n', 'https://x/'), false);

// ── live-upstream behavioral: real resolve still ships real trees ──
const { Fetcher } = await import('/home/z/my-project/phoenix-analysis/src/utils/Fetcher.js');
const fetcher = new Fetcher({ logger: console });
const streams = await atl.getStreams(693134, 'movie', null, null, {
  title: 'Dune: Part Two', year: '2024', imdbId: 'tt15239678', hostUrl: 'http://example.com', fetcher, ctx: {},
});
console.log(`live Dune2 resolve: ${streams.length} cards`);
if (streams.length > 0) {
  let clean = true;
  for (const s of streams) {
    const raw = new URL(s.url).searchParams.get('url');
    if (!raw) continue;
    const body = atl.takeValidatedBody(raw);
    if (body && /atlantic\.st\/(edge-|test-video)/i.test(body)) clean = false;
  }
  t('live stash bodies clean of splash', clean, true);
}

console.log(`\n${fail === 0 ? 'ALL GREEN' : 'REDS'}: ${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
