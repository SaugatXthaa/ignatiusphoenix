#!/usr/bin/env node
// Task 255 — harvest gofile code from katdrama (money heist post carries
// per-episode gofile links — the exact katdrama use case being restored).
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const OUT = '/home/z/my-project/scripts/task255_out';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  for (const base of ['https://new.katmoviehd.top', 'https://new.katdrama.my']) {
    try {
      const r = await gotScraping({ url: `${base}/__data.json?x-sveltekit-invalidated=01&q=money%20heist&page=1`, headers: { Referer: `${base}/` }, timeout: { request: 25000 }, throwHttpErrors: false });
      console.log(base, '→', r.statusCode, 'len', String(r.body || '').length);
      if (r.statusCode !== 200) continue;
      const slugs = [...new Set([...String(r.body).matchAll(/"slug":"([^"]+)"/g)].map((m) => m[1]))].slice(0, 8);
      console.log('  slugs:', slugs.join(' | ').slice(0, 300));
      for (const slug of slugs.slice(0, 3)) {
        const post = `${base}/${slug.replace(/^\//, '')}`;
        const p = await gotScraping({ url: post, headers: { Referer: `${base}/` }, timeout: { request: 25000 }, throwHttpErrors: false });
        console.log('  post', post.slice(0, 80), '→', p.statusCode, 'len', String(p.body || '').length);
        if (p.statusCode !== 200) continue;
        const codes = [...new Set([...String(p.body).matchAll(/gofile\.io\/(?:d\/|.*?[?&]c=)([A-Za-z0-9]+)/gi)].map((m) => m[1]))];
        console.log('  CODES:', codes.join(', ') || '(none)');
        if (codes.length) {
          fs.writeFileSync(`${OUT}/e2e_code.txt`, codes[0]);
          console.log('  SAVED:', codes[0]);
          return;
        }
      }
    } catch (e) { console.log(base, 'ERR', String(e.message).slice(0, 90)); }
    await sleep(1500);
  }
  console.log('no code harvested');
}

main().catch((e) => { console.error('crash:', e); process.exit(1); });
