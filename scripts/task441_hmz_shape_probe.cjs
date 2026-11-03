#!/usr/bin/env node
// Task 441: discover hindmoviez's link-accept shapes empirically.
// Serves a synthetic wp-json post (via global.fetch hook) with planted link
// variants, then runs the obfuscated module and logs which URLs it follows.
process.env.HMZ_TEST_BASE = '1';
const REAL_FETCH = globalThis.fetch;
const POST_URL_RE = /hindmovie\.icu\/wp-json\/wp\/v2\/posts/;

const VARIANTS = [
  'https://mvlink.blog/66463',
  'https://mvlink.blog/?id=66463',
  'https://mvlink.blog/jawan-66463',
  'https://hshare.lol/?id=jawantest1',
  'https://hshare.ink/?id=jawantest2',
  'https://hcloud.shop/?url=aHR0cDovL3Rlc3Qud29ya2Vycy5kZXYvZmlsZS5tS3Y=',
  'https://boldb.site/?id=Jawan.Extended.Cut.2023.720p.h264.Web-DL.Hindi.mkv',
  'https://links.joshapp.blog/66463',
];
const REAL_POST = JSON.parse(require('fs').readFileSync('/home/z/my-project/tmp/hmz_post.json', 'utf8'))[0];
const imdbHtml = '<p><a href="https://www.imdb.com/title/tt15354916/">IMDb</a></p>';
const content = VARIANTS.map((u, i) => `<p><a href="${u}">Download Link ${i + 1}</a></p>`).join('\n');
const post = [{ ...REAL_POST, content: { rendered: `${imdbHtml}${content}` } }];

globalThis.fetch = async function (input, init) {
  const url = typeof input === 'string' ? input : (input && input.url) || String(input);
  if (/mvlink\.blog\/66463/.test(url)) {
    const down = [
      'https://hshare.lol/?id=testA',
      'https://hshare.ink/?id=testB',
      'https://hcloud.shop/?url=aHR0cDovL3Rlc3Qud29ya2Vycy5kZXYvZmlsZS5tS3Y=',
      'https://hcloud.shop/redirect.php?url=aHR0cDovL3Rlc3Qud29ya2Vycy5kZXYvZmlsZS5tS3Y=',
      'https://share.raziyajpl13next.workers.dev/1793663504/Jawan.Extended.Cut.2023.720p.h264.Web-DL.Hindi.mkv',
      'https://gdshine.org/s/AdYC26lE6f',
    ].map((u, i) => `<p><a href="${u}">Server ${i + 1}</a></p>`).join('\n');
    console.log('[test] SERVED synthetic mvlink page (planted: hshare.lol/.ink, hcloud.shop ?url= + redirect.php, workers.dev, gdshine)');
    return new Response(`<html><body><div class="download-links">${down}</div></body></html>`, { status: 200, headers: { 'Content-Type': 'text/html' } });
  }
  if (POST_URL_RE.test(url)) {
    console.log('[test] SERVED synthetic post for:', url.slice(0, 90));
    return new Response(JSON.stringify(post), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  console.log('[test] module fetched:', url.slice(0, 150));
  return REAL_FETCH.call(this, input, init);
};

const mod = require('/home/z/my-project/phoenix-analysis/src/nuvio/hindmoviez.cjs');
(async () => {
  const t0 = Date.now();
  const streams = await mod.getStreams(872906, 'movie', null, null);
  console.log(`\n[result] ${Array.isArray(streams) ? streams.length : '?'} streams in ${Date.now() - t0}ms`);
  process.exit(0);
})();
