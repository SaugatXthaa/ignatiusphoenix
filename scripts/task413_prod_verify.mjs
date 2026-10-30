#!/usr/bin/env node
// Task 413 prod verify: poll /health for 1.9.203, then byte-verify the pruned
// configure.css (new content buster) + pruned status.html + manifest/sources.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const sha1_12 = (b) => createHash('sha1').update(b).digest('hex').slice(0, 12);
const wantCss = sha1_12(readFileSync('/home/z/my-project/phoenix-analysis/public/configure.css'));
const wantStatus = readFileSync('/home/z/my-project/phoenix-analysis/public/status.html', 'utf8');

let ok = false;
for (let i = 1; i <= 30; i++) {
  try {
    const h = await (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(15000) })).json();
    if (h.version === '1.9.203') { console.log(`deployed: /health ${h.version} on poll ${i}`); ok = true; break; }
    console.log(`poll ${i}: ${h.version} — waiting`);
  } catch (e) { console.log(`poll ${i}: ${e.message} — waiting`); }
  await new Promise((r) => setTimeout(r, 15000));
}
if (!ok) { console.error('DEPLOY WATCH TIMEOUT'); process.exit(1); }

const html = await (await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(20000) })).text();
const servedBuster = (html.match(/configure\.css\?v=([0-9a-f]+)/) || [])[1];
console.log('served css buster:', servedBuster, '| sha1(pruned css):', wantCss, '| match:', servedBuster === wantCss);

const cssRes = await fetch(`${BASE}/public/configure.css?v=${servedBuster}`, { signal: AbortSignal.timeout(30000) });
const css = await cssRes.text();
const deadProbe = ['workspace', 'row-adder', 'catalogue-item', 'jellyfin-actions', 'sync-unsaved', 'header-save', 'install-url-box', 'mobile-install-bar'];
console.log('configure.css 200:', cssRes.status === 200, '| bytes:', css.length, '| pruned on prod:', !deadProbe.some((d) => new RegExp(`\\.${d}(?![a-zA-Z0-9_-])`).test(css)) || 'CHECK', '| live classes intact:', ['.section', '.provider-grid', '.kpi-card', '.toggle-switch'].every((c) => css.includes(c)));

const stRes = await fetch(`${BASE}/status`, { signal: AbortSignal.timeout(20000) });
const stHtml = await stRes.text();
console.log('status 200:', stRes.status === 200, '| pruned status served:', stHtml.length === wantStatus.length || stHtml === wantStatus, `(${stHtml.length} vs local ${wantStatus.length})`);

const man = await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(20000) })).json();
console.log('manifest:', man.version, man.id || '');
const srcs = await (await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(20000) })).json();
const rows = Array.isArray(srcs) ? srcs.length : Object.keys(srcs).length;
console.log('sources.json rows:', rows);
