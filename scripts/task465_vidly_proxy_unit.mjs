#!/usr/bin/env node
// Task 465 — vidly proxy pre-rung unit suite.
// A) static pins: env wiring, rung placement (page+API ride the proxy,
//    stream hosts stay direct), exports, EgressWatch vidly canary wiring.
// B) LIVE transport proof: a local HTTP CONNECT proxy; a CHILD process with
//    VIDLY_PROXY_URL set must deliver REAL streams AND the proxy log must
//    show CONNECT vidly.pro:443 (the rung actually carried the traffic) and
//    NO CONNECT to any stream host (validateMaster stays direct).
// C) regression: a child WITHOUT the env delivers through the legacy direct
//    rungs and the (still-running) proxy log must stay untouched.
import { spawn } from 'child_process';
import net from 'net';
import fs from 'fs';

const ROOT = '/home/z/my-project/phoenix-analysis';
const ENGINE = `${ROOT}/src/nuvio/vidly.cjs`;
const EW = `${ROOT}/src/utils/EgressWatch.js`;
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`); };

// ── A) static pins ──────────────────────────────────────────────────────────
const src = fs.readFileSync(ENGINE, 'utf8');
t('A1 env wiring VIDLY_PROXY_URL || STREAMS_OUTBOUND_PROXY', src.includes("process.env.VIDLY_PROXY_URL || process.env.STREAMS_OUTBOUND_PROXY"));
t('A2 guardedText carries proxy=false default', /guardedText\(url, \{ headers = \{\}, timeout = REQUEST_TIMEOUT_MS, plainFirst = true, proxy = false \}/.test(src));
t('A3 proxy rung gates on `proxy && PROXY_URL`', src.includes('if (proxy && PROXY_URL) {'));
t('A4 fetchPage dials proxy:true', /await guardedText\(url, \{ headers: BROWSER_HEADERS, proxy: true \}\)/.test(src));
t('A5 fetchProviderSources dials proxy:true', /await guardedText\(url, \{ headers: API_HEADERS, proxy: true \}\)/.test(src));
// validateMaster must NOT pass proxy (stream hosts direct — the measured posture)
const vmBody = src.slice(src.indexOf('async function validateMaster'), src.indexOf('async function validateMaster') + 700);
t('A6 validateMaster stays direct (no proxy:true)', !vmBody.includes('proxy: true'));
t('A7 proxy agent degrades on broken URL (.catch(() => null))', src.includes('.then(({ ProxyAgent }) => new ProxyAgent(PROXY_URL))') && src.includes('.catch(() => null)'));
const gpfBody = src.slice(src.indexOf('async function guardedProxyFetch'), src.indexOf('async function guardedProxyFetch') + 900);
t('A8 entry-assert precedes the proxy dial and final-hop follows it', gpfBody.indexOf('assertPublicProbeEntry') !== -1 && gpfBody.indexOf('assertPublicFinalHopUrl') > gpfBody.indexOf("import('undici')"), `entry@${gpfBody.indexOf('assertPublicProbeEntry')} final@${gpfBody.indexOf('assertPublicFinalHopUrl')}`);
const ew = fs.readFileSync(EW, 'utf8');
t('A9 EgressWatch vidly canary registered', ew.includes("sources?.find?.(s => s.id === 'vidly')") && ew.includes('VL_CANARY') && ew.includes('vidly: VL_CANARY'));
t('A10 EgressWatch summary row', ew.includes('vidly: lastVl ? { verdict: lastVl.verdict, ms: lastVl.ms } : null'));
// Task 465 signature-fix pin: Cineby must call the engine with the OBJECT
// signature (the Task-357 positional call destructured the id → /movie/undefined)
const cinebySrc = fs.readFileSync(`${ROOT}/src/source/Cineby.js`, 'utf8');
t('A11 Cineby provider call uses the object signature', /callProvider = \(\) => mod\.getStreams\(\{[\s\S]{0,300}tmdbId: String\(tmdbId\.id\)/.test(cinebySrc), 'object-shape call');
t('A12 no positional getStreams left in Cineby.js', !/mod\.getStreams\(tmdbId\.id/.test(cinebySrc), 'positional form absent');

// B/C) the live local CONNECT proxy
const CONNECT_LOG = [];
const proxy = net.createServer((sock) => {
  sock.once('data', (buf) => {
    const head = buf.toString('latin1');
    if (!/^CONNECT\s+\S+/.test(head)) { sock.destroy(); return; }
    const target = head.split('\r\n')[0].split(/\s+/)[1]; // host:port
    CONNECT_LOG.push(target);
    const idx = head.indexOf('\r\n\r\n');
    const rest = idx >= 0 ? buf.subarray(idx + 4) : Buffer.alloc(0);
    const colon = target.lastIndexOf(':');
    const host = target.slice(0, colon);
    const port = Number(target.slice(colon + 1)) || 443;
    const up = net.connect(port, host, () => {
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (rest.length) up.write(rest);
    });
    up.setTimeout(30000, () => { up.destroy(); sock.destroy(); });
    up.on('error', () => sock.destroy());
    sock.on('error', () => up.destroy());
    sock.pipe(up); up.pipe(sock);
  });
  sock.on('error', () => {});
});
await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
const proxyPort = proxy.address().port;
console.log(`local CONNECT proxy on 127.0.0.1:${proxyPort}`);

const CHILD = `const v = require('${ENGINE}');
  v.getStreams({ tmdbId: '27205', mediaType: 'movie', title: 'Inception', isAnime: false })
    .then((rows) => console.log('CHILD_JSON:' + JSON.stringify({ n: rows.length, q: rows[0] && rows[0].quality, name: rows[0] && rows[0].name, url0: rows[0] && String(rows[0].url).slice(0, 46) })))
    .catch((e) => console.log('CHILD_ERR:' + (e && e.message || e)));`;

function runChild(withProxy) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (withProxy) env.VIDLY_PROXY_URL = `http://127.0.0.1:${proxyPort}`;
    else delete env.VIDLY_PROXY_URL;
    const before = CONNECT_LOG.length;
    const p = spawn(process.execPath, ['-e', CHILD], { cwd: ROOT, env, timeout: 90000 });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', () => {
      const line = out.split('\n').find((l) => l.startsWith('CHILD_JSON:')) || out.split('\n').find((l) => l.startsWith('CHILD_ERR:')) || '';
      resolve({ line, dials: CONNECT_LOG.slice(before) });
    });
  });
}

// B) with proxy: real delivery + vidly traffic rides the tunnel + stream hosts direct
const withP = await runChild(true);
const jsonLine = withP.line.startsWith('CHILD_JSON:') ? JSON.parse(withP.line.slice(11)) : null;
t('B1 child delivers REAL streams through the proxy', !!jsonLine && jsonLine.n > 0, withP.line.slice(0, 110));
const vidlyDials = withP.dials.filter((d) => /(^|\.)vidly\.pro:443$/.test(d));
const streamDials = withP.dials.filter((d) => !/(^|\.)vidly\.pro:443$/.test(d));
t('B2 proxy log shows CONNECT vidly.pro:443 (rung carried the traffic)', vidlyDials.length >= 1, `dials=${withP.dials.length} vidly=${vidlyDials.length} other=${streamDials.length}`);
t('B3 stream hosts stay DIRECT (no rousav/streamrip/workers.dev through the tunnel)', !streamDials.some((d) => /rousav|streamrip|workers\.dev/i.test(d)), streamDials.slice(0, 3).join(','));

// C) regression without env: legacy direct path delivers; proxy untouched
const noP = await runChild(false);
const json2 = noP.line.startsWith('CHILD_JSON:') ? JSON.parse(noP.line.slice(11)) : null;
t('C1 legacy direct rungs still deliver (env absent)', !!json2 && json2.n > 0, noP.line.slice(0, 110));
t('C2 proxy received ZERO dials from the env-absent run', noP.dials.length === 0, `newdials=${noP.dials.length}`);

proxy.close();
console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
