// Task 403 — re-probe the 2 Task-380 terminal-class drops (serienstream, filmo)
// to verify whether either healed since the drop decision. Read-only probes,
// bounded, datacenter-egress class check only. Verdict per source:
//   HEALED   → worth porting (would complete the zip TS integration 8/8)
//   TERMINAL → drop stands (evidence re-confirmed)
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function curl(url, args = []) {
  return run('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}|%{redirect_url}', '--max-time', '15',
    '--proto', '=http,https', '-A', UA, ...args, '--', url], { timeout: 20000, maxBuffer: 1 << 20 })
    .then(r => r.stdout).catch(e => `ERR:${e.message.slice(0, 80)}`);
}
function curlBody(url, maxBytes = 40000) {
  return run('curl', ['-s', '--max-time', '15', '--proto', '=http,https', '-A', UA, '--', url],
    { timeout: 20000, maxBuffer: 1 << 20 })
    .then(r => r.stdout.slice(0, maxBytes)).catch(e => `ERR:${e.message.slice(0, 80)}`);
}

console.log('=== 1. serienstream.to (Task-380 terminal: Turnstile+Altcha player-prepare gate) ===');
const ssCode = await curl('https://serienstream.to/serie/black-clover/staffel-1/episode-1');
console.log('episode page status:', ssCode);
const ssHtml = await curlBody('https://serienstream.to/serie/black-clover/staffel-1/episode-1');
const gate = /data-redirect-gate-tier="([^"]+)"/.exec(ssHtml);
const tokens = [...ssHtml.matchAll(/data-play-url="([^"]+)"/g)].map(m => m[1]);
console.log('gate tier:', gate ? gate[1] : 'NONE');
console.log('link-box count:', tokens.length, tokens.length ? `| first token shape: ${tokens[0].slice(0, 60)}` : '');
console.log('verdict:', (gate && /turnstile|altcha/i.test(gate[1])) || tokens.every(t => /^\/r\?t=/.test(t))
  ? 'STILL TERMINAL (browser-attestation gate + encrypted frameBridge tokens intact)'
  : tokens.length ? 'SHAPE CHANGED — inspect' : 'no link boxes (page may have moved)');

console.log('\n=== 2. filmo.to (Task-380 terminal: IP-class 403 on datacenter egress) ===');
for (const u of ['https://filmo.to/', 'https://www.filmo.to/', 'https://filmo.to/movies']) {
  const r = await curl(u);
  console.log(`${u} → ${r}`);
}
const fBody = await curlBody('https://filmo.to/', 2000);
console.log('body head:', JSON.stringify(fBody.slice(0, 160)));
console.log('verdict:', /^403/.test(await curl('https://filmo.to/')) || /403/.test(String(fBody).slice(0, 40))
  ? 'checking…' : 'status changed — inspect');
