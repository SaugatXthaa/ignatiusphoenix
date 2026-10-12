#!/usr/bin/env node
// Task 255 — harvest a REAL gofile code from rogmovies.one via got-scraping
// (rogmovies is sandbox-reachable; only gofile bans us). Target: Dhamaal 4 —
// the 12.7GB 2160p post verified in Task 254.
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const OUT = '/home/z/my-project/scripts/task255_out';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, { method = 'GET', json = false, body = null, rt = 1 } = {}) {
  for (let i = 0; i < rt; i++) {
    try {
      const r = await gotScraping({
        url, method,
        json: json && body != null ? body : undefined,
        body: !json && body != null ? body : undefined,
        headers: { Referer: 'https://rogmovies.one/' },
        timeout: { request: 25000 },
        throwHttpErrors: false,
        followRedirect: true,
      });
      if (r.statusCode === 200) return r.body;
      console.log('[get]', url.slice(0, 80), '→', r.statusCode);
    } catch (e) {
      console.log('[get]', url.slice(0, 80), 'ERR', String(e.message).slice(0, 90));
    }
    await sleep(2000);
  }
  return null;
}

async function main() {
  // 1. Typesense search (Task 254: POST ts-search.php?q=)
  const text = await get('https://rogmovies.one/ts-search.php', {
    method: 'POST', json: true, body: { q: 'Dhamaal' }, rt: 2,
  });
  let postUrl = null;
  if (text) {
    try {
      const j = typeof text === 'string' ? JSON.parse(text) : text;
      const hits = j?.hits || j?.grouped_hits || [];
      const flat = [];
      const walk = (n) => {
        if (!n) return;
        if (Array.isArray(n)) return n.forEach(walk);
        if (n.document) { flat.push(n.document); return; }
        if (n.hits) return walk(n.hits);
        if (n.hits_ || n.found) { /* group shape */ }
        Object.values(n).forEach((v) => typeof v === 'object' && walk(v));
      };
      walk(j);
      for (const d of flat.slice(0, 12)) {
        const slug = d.slug || d.url || d.link || '';
        const title = d.title || d.name || d.post_title || '';
        console.log('[search hit]', String(title).slice(0, 60), '→', String(slug).slice(0, 90));
        if (!postUrl && /dhamaal/i.test(String(title)) && slug) postUrl = slug.startsWith('http') ? slug : `https://rogmovies.one/${String(slug).replace(/^\//, '')}`;
      }
    } catch (e) { console.log('[search] parse ERR', String(e.message).slice(0, 120), String(text).slice(0, 150)); }
  }
  if (!postUrl) postUrl = 'https://rogmovies.one/download-dhamaal-4-2025-hindi-2160p-1080p-web-dl-x264-hevc-dd5-1-ESub/';
  console.log('[post]', postUrl);

  // 2. post page → gofile codes
  const html = await get(postUrl, { rt: 2 });
  if (!html) { console.log('post fetch failed'); process.exit(1); }
  fs.writeFileSync(`${OUT}/rog_post.html`, html);
  const codes = [...new Set([...html.matchAll(/gofile\.io\/(?:d\/|.*?[?&]c=)([A-Za-z0-9]+)/gi)].map((m) => m[1]))];
  console.log('[post] gofile codes:', codes.join(', ') || '(none)');
  // also vegadrive bridge ids → /d/{id}/gofile
  const vega = [...new Set([...html.matchAll(/https?:\/\/[a-z0-9.]*vegadrive[^\s"'<>]*\/s\/([A-Za-z0-9]+)/gi)].map((m) => m[0]))];
  console.log('[post] vegadrive /s/ links:', vega.slice(0, 6).join(' | ') || '(none)');
  const nexdrive = [...new Set([...html.matchAll(/https?:\/\/nexdrive\.[a-z.]+\/[^\s"'<>]+/gi)].map((m) => m[0]))];
  console.log('[post] nexdrive links:', nexdrive.length, nexdrive.slice(0, 3).join(' | '));
  if (codes.length) fs.writeFileSync(`${OUT}/e2e_code.txt`, codes[0]);
}

main().catch((e) => { console.error('harvest crash:', e); process.exit(1); });
