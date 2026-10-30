#!/usr/bin/env node
// Task 257 — measure the sandbox egress IP pool behavior (per-connection)
import { gotScraping } from 'got-scraping';
const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };

const ips = [];
for (let i = 0; i < 8; i++) {
  const r = await gotScraping('https://api.ipify.org?format=json', { headers: H, timeout: { request: 10000 }, throwHttpErrors: false }).catch(() => null);
  ips.push(r ? JSON.parse(r.body).ip : 'ERR');
}
console.log('8 sequential egress IPs:', ips.join(' '), '| unique:', [...new Set(ips)].length);
process.exit(0);
