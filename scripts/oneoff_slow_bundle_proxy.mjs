// Task 629 — one-off walk proxy: serves the 7363 app with configure.js DELAYED
// by N seconds (SLOW_MS) to emulate a slow bundle behind a warm server.
//  - delay 3000ms  → early-lift path (handoff < DONE_T): eyes ~3s then dashboard
//  - delay 9500ms  → natural path (handoff > DONE_T 7.55s): reveal plays, no early cut
// Everything else pipes through untouched. Usage: node scripts/oneoff_slow_bundle_proxy.mjs <ms>
import http from 'http';

const UP = { host: '127.0.0.1', port: 7363 };
const SLOW_MS = parseInt(process.argv[2] || '3000', 10);
const PORT = 7364;

const srv = http.createServer((req, res) => {
  const isBundle = /^\/public\/configure\.js(\?|$)/.test(req.url || '');
  const isHtml = /^\/configure(\?|$)/.test(req.url || '');
  console.log(`[proxy-t630] t=${Math.round(process.uptime() * 1000)}ms ${req.method} ${req.url}`);
  // Task 630 walk harness: the HTML path rewrites bytes, so it must receive
  // IDENTITY encoding (a gzipped body would defeat the nonce rewrite and the
  // browser would fail content-decoding — measured as a stalled load).
  const upHeaders = { ...req.headers, host: `${UP.host}:${UP.port}` };
  if (isHtml) upHeaders['accept-encoding'] = 'identity';
  const upstream = http.request({ ...UP, path: req.url, method: req.method, headers: upHeaders }, (ur) => {
    if (isHtml && (ur.headers['content-type'] || '').includes('text/html')) {
      // Task 630 walk harness: nonce the bundle URL so the browser's 7-day
      // immutable ?v= cache can never serve it — the 9.5s hold then applies
      // on EVERY walk (the app rewrites the ?v= by file bytes at serve time).
      const chunks = [];
      ur.on('data', (c) => chunks.push(c));
      ur.on('end', () => {
        let html = Buffer.concat(chunks).toString('utf8');
        const nonce = Date.now().toString(16);
        html = html.replace(/configure\.js\?v=[0-9a-f]*/gi, `configure.js?v=${nonce}`);
        res.writeHead(ur.statusCode, { ...ur.headers, 'content-length': Buffer.byteLength(html) });
        res.end(html);
      });
      ur.on('error', () => { try { res.destroy(); } catch {} });
      return;
    }
    const finish = () => {
      res.writeHead(ur.statusCode, ur.headers);
      ur.pipe(res);
    };
    if (isBundle) {
      const chunks = [];
      ur.on('data', (c) => chunks.push(c));
      ur.on('end', () => {
        const buf = Buffer.concat(chunks);
        setTimeout(() => {
          res.writeHead(ur.statusCode, ur.headers);
          res.end(buf);
        }, SLOW_MS);
      });
      ur.on('error', () => { try { res.destroy(); } catch {} });
    } else finish();
  });
  upstream.on('error', () => { try { res.writeHead(502); res.end('proxy up fail'); } catch {} });
  req.pipe(upstream);
});
srv.listen(PORT, () => console.log(`PROXY_UP port=${PORT} slowMs=${SLOW_MS}`));
