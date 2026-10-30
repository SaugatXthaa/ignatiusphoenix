import('got-scraping').then(async ({ gotScraping }) => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const path = require('node:path');
  process.chdir('/home/z/my-project/phoenix-analysis');
  const kat = require(path.join(process.cwd(), 'src/nuvio/katdrama.cjs'));
  const post = 'https://rogmovies.one/download-25-kille-2016-hindi-org-dubbed-480p-720p-1080p-web-dl/';
  const p = await gotScraping({ url: post, headers: { Referer: 'https://rogmovies.one/' }, timeout: { request: 25000 }, throwHttpErrors: false });
  const html = String(p.body || '');
  const nex = [...new Set([...html.matchAll(/https?:\/\/nexdrive\.[a-z.]+\/[^\s"'<>]+/gi)].map(m => m[0]))];
  console.log('nexdrive links:', nex.length);
  for (const u of nex.slice(0, 4)) {
    try {
      const np = await gotScraping({ url: u, headers: { Referer: 'https://rogmovies.one/' }, timeout: { request: 25000 }, throwHttpErrors: false, followRedirect: true });
      const nh = String(np.body || '');
      const vega = (nh.match(/https?:\/\/[a-z0-9.]*vegadrive[^\s"'<>]*\/s\/[A-Za-z0-9]+/i) || [])[0];
      const gcode = (nh.match(/gofile\.io\/(?:d\/|.*?[?&]c=)([A-Za-z0-9]+)/i) || [])[1];
      console.log(' -', u.slice(0, 80), '| vega:', vega ? vega.slice(0, 60) : '-', '| gofile:', gcode || '-');
      if (gcode) {
        const t0 = Date.now();
        const wrapped = await kat.resolveGofile(gcode, 'http://127.0.0.1:7161');
        console.log('   RESOLVED in', ((Date.now() - t0) / 1000).toFixed(1) + 's →', wrapped ? String(wrapped).slice(0, 150) : '(null)');
        if (wrapped) {
          const { execFileSync } = require('node:child_process');
          const h = execFileSync('curl', ['-sS', '-m', '30', '-o', '/dev/null', '-w', 'HTTP:%{http_code} CT:%{content_type} got:%{size_download}B', '-r', '0-262143', wrapped], { encoding: 'utf8', timeout: 45000 });
          console.log('   BYTES:', h.slice(-80));
          return;
        }
      }
      if (vega) {
        // walk the bridge manually: /s/{id} page → /d/{id}/gofile → 302 → code
        const vid = (vega.match(/\/s\/([A-Za-z0-9]+)/) || [])[1];
        const vdBase = new URL(vega).origin;
        const dp = await gotScraping({ url: `${vdBase}/d/${vid}/gofile`, headers: { Referer: vega }, timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: false });
        const loc = dp.headers.location || '';
        const c2 = (String(loc).match(/gofile\.io\/(?:d\/|.*?[?&]c=)([A-Za-z0-9]+)/i) || [])[1];
        console.log('   bridge 302 →', String(loc).slice(0, 70), '| code:', c2 || '-');
        if (c2) {
          const t0 = Date.now();
          const wrapped = await kat.resolveGofile(c2, 'http://127.0.0.1:7161');
          console.log('   RESOLVED in', ((Date.now() - t0) / 1000).toFixed(1) + 's →', wrapped ? String(wrapped).slice(0, 150) : '(null)');
          if (wrapped) {
            const { execFileSync } = require('node:child_process');
            const h = execFileSync('curl', ['-sS', '-m', '30', '-o', '/dev/null', '-w', 'HTTP:%{http_code} CT:%{content_type} got:%{size_download}B', '-r', '0-262143', wrapped], { encoding: 'utf8', timeout: 45000 });
            console.log('   BYTES:', h.slice(-80));
            return;
          }
        }
      }
    } catch (e) { console.log(' -', u.slice(0, 70), 'ERR', String(e.message).slice(0, 70)); }
  }
  console.log('(no live gofile leg found on this post)');
});
