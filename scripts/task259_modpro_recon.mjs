#!/usr/bin/env node
// Task 259 — moviesmod locker RE recon: fresh walk of the modpro → naukriadda chain
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE_HDRS = {
  'user-agent': UA,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};

async function grab(url, opts = {}) {
  try {
    const r = await gotScraping({
      url,
      headers: { ...BASE_HDRS, ...(opts.headers || {}) },
      timeout: { request: opts.timeoutMs || 25000 },
      throwHttpErrors: false,
      followRedirect: opts.followRedirect !== false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      method: opts.method || 'GET',
      form: opts.form,
      body: opts.body,
    });
    return { status: r.statusCode, body: String(r.body || ''), url: r.url || url, headers: r.headers };
  } catch (e) {
    return { status: 0, body: '', url, error: String(e.message || e).slice(0, 120) };
  }
}

// 1. domain resolve
let domain = 'https://moviesmod.ai.in';
try {
  const r = await fetch('https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json', { signal: AbortSignal.timeout(12000) });
  const d = await r.json();
  if (d && d.moviesmod) domain = d.moviesmod.replace(/\/+$/, '');
} catch { /* fallback */ }
console.log('DOMAIN:', domain);

// 2. discovery via sitemap shards (the site search is dead — Task 257)
const idx = await grab(`${domain}/sitemap.xml`);
console.log('SITEMAP IDX:', idx.status, 'len=', idx.body.length);
const shards = [...idx.body.matchAll(/<loc>([^<]*post-sitemap\d*\.xml)<\/loc>/g)].map(m => m[1]);
console.log('SHARDS:', shards.length, shards.slice(0, 10));
const posts = [];
for (const s of shards) {
  const sx = await grab(s);
  for (const mm of sx.body.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const u = mm[1];
    if (/\/download-/.test(u)) posts.push({ href: u, title: u.split('/').filter(Boolean).pop() });
  }
}
console.log('SHARD POSTS:', posts.length, '(sample:', posts.slice(0, 3).map(p => p.href.split('/').filter(Boolean).pop()).join(', '), ')');

// 3. pick a FRESH post (last shard's newest), fetch it, list lockers
const best = posts[posts.length - 1] || null;
if (!best) { console.log('NO POSTS'); process.exit(0); }
console.log('\nPOST:', best.href);
const post = await grab(best.href, { headers: { referer: domain + '/' } });
console.log('POST:', post.status, 'len=', post.body.length);

const h4Re = /<h4[^>]*>([\s\S]*?)<\/h4>[\s\S]*?(?=<h[234]|$)/g;
let m;
const lockers = [];
while ((m = h4Re.exec(post.body)) !== null) {
  const headerText = m[1].replace(/<[^>]+>/g, '').trim();
  const block = m[0].substring(m[0].indexOf('</h4>') + 5);
  const links = [...block.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(x => x[1])
    .filter(u => /modrefer|modpro|naukri|urlflix|driveseed|unblockedgames|gdrivepro|tech\.|gofile|hubcloud|hubdrive|gdflix/i.test(u));
  if (links.length) {
    lockers.push({ header: headerText.slice(0, 80), links: [...new Set(links)] });
  }
}
console.log('\nLOCKER ROWS:', lockers.length);
lockers.forEach(l => {
  console.log('  [', l.header, ']');
  l.links.forEach(u => console.log('     ', u));
});

// 4. walk the FIRST modpro locker fully
const modpro = lockers.flatMap(l => l.links).find(u => /modpro\.blog/.test(u));
if (modpro) {
  console.log('\n=== WALK modpro locker:', modpro);
  const l1 = await grab(modpro, { headers: { referer: best.href } });
  console.log('L1:', l1.status, 'final=', l1.url.slice(0, 90), 'len=', l1.body.length);
  console.log('L1 title:', (l1.body.match(/<title>([^<]*)<\/title>/i) || [])[1]);
  // find form actions + targets
  const forms = [...l1.body.matchAll(/<form[^>]*action=["']([^"']*)["'][^>]*>([\s\S]*?)<\/form>/gi)];
  forms.slice(0, 5).forEach((f, i) => {
    const inputs = [...f[2].matchAll(/<input[^>]*(?:type=["']hidden["'][^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']|name=["']([^"']+)["'][^>]*type=["']hidden["'][^>]*value=["']([^"']*)["'])[^>]*>/gi)];
    console.log(`  form${i}: action=${f[1].slice(0, 90)} hidden=${inputs.length}`);
  });
  // any js redirect / location.replace / link exchanges
  const loc = l1.body.match(/(?:window\.location(?:\.replace\(|\.href\s*=\s*)|location\.href\s*=\s*)["']([^"']+)["']/);
  console.log('  js-redirect:', loc ? loc[1].slice(0, 100) : 'none');
  const fam = l1.body.match(/(hubcloud|hubdrive|gdflix|driveseed|gofile|pixeldrain|hubcdn|gdrive|1fichier|vikingfile|karfile|ranoz|krakenfiles|urlflix|naukriadda)[^\s"'<>]{0,60}/i);
  console.log('  family marker:', fam ? fam[0].slice(0, 80) : 'none');
  const allLinks = [...new Set([...l1.body.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(x => x[1]))]
    .filter(u => !/modpro|moviesmod|wp-content|wp-json|wordpress|gravity|facebook|twitter|whatsapp|telegram\.me|t\.me/i.test(u));
  console.log('  outbound links:', allLinks.length);
  allLinks.slice(0, 15).forEach(u => console.log('     ', u.slice(0, 110)));
}
process.exit(0);
