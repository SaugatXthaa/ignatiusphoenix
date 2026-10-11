#!/usr/bin/env node
// Task 254 — unit checks for the re-keyed xffClientKey (extraction harness).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(REPO, 'src', 'index.js'), 'utf8');
const start = src.indexOf('const xffClientKey = (req) => {');
const end = src.indexOf('const mkTier', start);
if (start < 0 || end < 0) { console.error('function not found'); process.exit(1); }
const fnSrc = src.slice(start, end);
const { isPrivateHost, canonicalizeHost } = await import(path.join(REPO, 'src', 'utils', 'egress-guard.cjs'));
const xffClientKey = new Function('isPrivateHost', 'canonicalizeHost', fnSrc + '; return xffClientKey;')(isPrivateHost, canonicalizeHost);

let pass = 0, fail = 0;
const t = (name, cond) => { cond ? pass++ : (fail++, console.log('  FAIL:', name)); };

// measured prod shape: spoof leftmost, real client, CF edge, internal hop
t('measured prod chain → CF edge node (not spoofed)',
  xffClientKey({ headers: { 'x-forwarded-for': '6.6.6.6,47.57.242.119, 172.68.175.47, 10.24.242.28' }, ip: '127.0.0.1' }) === '172.68.175.47');
t('no-CF chain → real client',
  xffClientKey({ headers: { 'x-forwarded-for': '6.6.6.6, 8.8.4.4, 10.1.2.3' }, ip: '127.0.0.1' }) === '8.8.4.4');
t('plain single entry (edge overwrite class) → that IP',
  xffClientKey({ headers: { 'x-forwarded-for': '8.8.8.8' }, ip: '127.0.0.1' }) === '8.8.8.8');
t('all-private chain → socket peer fallback',
  xffClientKey({ headers: { 'x-forwarded-for': '10.0.0.1, 192.168.1.1' }, ip: '127.0.0.1' }) === '127.0.0.1');
t('name-shaped attacker entries skipped',
  xffClientKey({ headers: { 'x-forwarded-for': 'evil.example.com, 10.0.0.9, 8.8.8.8' }, ip: '127.0.0.1' }) === '8.8.8.8');
t('v4:port handled',
  xffClientKey({ headers: { 'x-forwarded-for': '1.2.3.4:56789' }, ip: '127.0.0.1' }) === '1.2.3.4');
t('[v6]:port handled (public v6)',
  xffClientKey({ headers: { 'x-forwarded-for': 'fake.local, [2606:4700::6810:84e5]:443' }, ip: '127.0.0.1' }) === '2606:4700::6810:84e5');
t('[::1] loopback skipped → next public',
  xffClientKey({ headers: { 'x-forwarded-for': '[::1], 9.9.9.9' }, ip: '127.0.0.1' }) === '9.9.9.9');
t('header rotation cannot move the key (rotation-proof)',
  xffClientKey({ headers: { 'x-forwarded-for': '7.7.7.7, 6.6.6.6, 5.5.5.5, 47.57.242.119, 172.68.175.47, 10.24.242.28' }, ip: 'x' })
  === xffClientKey({ headers: { 'x-forwarded-for': '9.9.9.9, 8.8.4.4, 47.57.242.119, 172.68.175.47, 10.24.242.28' }, ip: 'y' }));
t('no header → req.ip fallback',
  xffClientKey({ headers: {}, ip: '198.51.100.7' }) === '198.51.100.7');
t('TEST-NET entry skipped (reserved)',
  xffClientKey({ headers: { 'x-forwarded-for': '203.0.113.5, 8.8.8.8' }, ip: 'x' }) === '8.8.8.8');

console.log(`xffClientKey checks: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
