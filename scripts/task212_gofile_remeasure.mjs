#!/usr/bin/env node
// Task 212 — gofile API re-measure (KatDrama TV delivery).
// The guest mint works (POST /accounts) but /contents/<id> answers
// error-notPremium for bare guest tokens. Probe the known alternate gates:
//   1. websiteToken (wt) — public param embedded in gofile's frontend JS
//   2. contents with ?wt=<token> + Bearer guest
//   3. legacy download path shapes
import { fetchWithCurl } from '../src/utils/cf-fetch.cjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TEST_ID = '0WZ7wy';

async function main() {
  // 0. guest token
  const acc = JSON.parse((await fetchWithCurl('https://api.gofile.io/accounts', {
    extraArgs: ['-X', 'POST', '--data', '{}'],
    headers: { 'Content-Type': 'application/json' },
    maxTimeSec: 8,
  })).toString());
  const token = acc.data.token;
  console.log('[0] guest token:', token.slice(0, 8) + '...');

  // 1. hunt websiteToken in frontend bundles
  let wt = null;
  for (const u of [
    'https://gofile.io/dist/js/global.js',
    'https://gofile.io/dist/js/scripts.js',
    'https://gofile.io/',
  ]) {
    try {
      const b = (await fetchWithCurl(u, { headers: { 'User-Agent': UA }, maxTimeSec: 12 })).toString();
      const m = b.match(/(?:websiteToken|wt)\s*[:=]\s*["']([A-Za-z0-9]{8,64})["']/i)
        || b.match(/["']([A-Za-z0-9]{40,64})["']\s*[,;]?\s*["']?websiteToken/i)
        || b.match(/wt=([A-Za-z0-9]{20,64})/);
      if (m) { wt = m[1]; console.log(`[1] websiteToken FOUND in ${u} → ${wt.slice(0, 12)}...`); break; }
      console.log(`[1] ${u} → ${b.length}B, no wt pattern`);
    } catch (e) { console.log(`[1] ${u} → ERR ${String(e.message).slice(0, 60)}`); }
  }

  // 1b. homepage → script bundles → websiteToken
  try {
    const home = (await fetchWithCurl('https://gofile.io/', { headers: { 'User-Agent': UA }, maxTimeSec: 12 })).toString();
    const refs = [...home.matchAll(/(?:src|href)=["']([^"']+\.js[^"']*)["']/gi)].map((m) => m[1]);
    console.log('[1b] homepage bundles:', refs.join(', ') || '(none)');
    for (const r of refs.slice(0, 8)) {
      const u = r.startsWith('http') ? r : 'https://gofile.io' + (r.startsWith('/') ? '' : '/') + r;
      try {
        const b = (await fetchWithCurl(u, { headers: { 'User-Agent': UA }, maxTimeSec: 12 })).toString();
        const m = b.match(/websiteToken["'\s=:]{1,4}["']([A-Za-z0-9]{8,64})["']/i)
          || b.match(/["']([A-Za-z0-9]{40,64})["'][,;]\s*["']websiteToken["']/i)
          || b.match(/wt=([A-Za-z0-9]{20,64})/);
        console.log(`[1b] ${u.slice(0, 70)} → ${b.length}B ${m ? 'WT=' + m[1].slice(0, 16) + '...' : 'no-wt'}`);
        if (m) { wt = m[1]; break; }
      } catch (e) { console.log(`[1b] ${u.slice(0, 70)} → ERR ${String(e.message).slice(0, 50)}`); }
    }
  } catch (e) { console.log('[1b] homepage ERR', String(e.message).slice(0, 60)); }

  // 2. contents with wt + Bearer guest
  const attempts = [
    `https://api.gofile.io/contents/${TEST_ID}${wt ? `?wt=${wt}` : ''}`,
    `https://api.gofile.io/contents/${TEST_ID}?wt=websiteToken`,
  ];
  for (const u of attempts) {
    try {
      const c = JSON.parse((await fetchWithCurl(u, { headers: { 'User-Agent': UA, Authorization: `Bearer ${token}` }, maxTimeSec: 12 })).toString());
      const d = c.data || {};
      const children = d.children ? Object.values(d.children) : [d];
      const vids = children.filter((x) => /\.(mkv|mp4|avi)$/i.test(x.name || ''));
      console.log(`[2] ${u.slice(0, 70)} → status:${c.status} type:${d.type} children:${children.length} videos:${vids.length}`);
      if (vids.length) {
        console.log('    →', vids.map((v) => `${v.name} → ${v.link}`).join('\n    → '));
        return; // playable direct links found — done
      }
      if (d.link) { console.log('    → direct link:', d.link); return; }
    } catch (e) { console.log(`[2] ${u.slice(0, 70)} → ERR ${String(e.message).slice(0, 80)}`); }
  }

  // 3. legacy download shapes (page-level)
  try {
    const page = (await fetchWithCurl(`https://gofile.io/d/${TEST_ID}`, { headers: { 'User-Agent': UA }, maxTimeSec: 12 })).toString();
    const dl = page.match(/https?:\/\/[a-z0-9-]+\.gofile\.io\/download[^"'\s]*/i);
    const srv = page.match(/"server"\s*:\s*"?([a-z0-9-]+)/i);
    const store = page.match(/downloadPage["':\s]+["']([^"']+)/i);
    console.log(`[3] /d/ page → ${page.length}B | dl:${dl ? dl[0].slice(0, 70) : 'none'} | server:${srv ? srv[1] : 'none'} | store:${store ? store[1].slice(0, 60) : 'none'}`);
  } catch (e) { console.log(`[3] /d/ page ERR ${String(e.message).slice(0, 80)}`); }
}

main().catch((e) => { console.error('probe crash:', e.message); process.exit(1); });
