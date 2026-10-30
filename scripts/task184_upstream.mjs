#!/usr/bin/env node
// Task 184 phase 3: upstream ground-truth checks (sandbox egress)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function show(label, url, opts = {}, pick = null) {
  try {
    const r = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'text/html,*/*', ...(opts.headers || {}) },
      redirect: opts.redirect || 'follow',
      signal: AbortSignal.timeout(20000),
    });
    const body = await r.text();
    console.log(`\n### ${label} -> ${r.status} ${r.headers.get('content-type') || ''} len=${body.length}`);
    if (pick) pick(body, r);
    return { r, body };
  } catch (e) {
    console.log(`\n### ${label} -> ERR ${e.message} ${e.cause?.code || ''}`);
    return null;
  }
}

// 1. 4khdhub search — what does the single result look like?
await show('4khdhub search', 'https://4khdhub.one/?s=Spider-Man%3A%20Brand%20New%20Day', {}, (b) => {
  const items = [...b.matchAll(/<a[^>]*class="[^"]*result[^"]*"[^>]*>([\s\S]{0,200}?)<\/a>/gi)];
  const titles = [...b.matchAll(/<h\d[^>]*>([\s\S]{0,160}?)<\/h\d>/gi)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
  console.log('h-titles:', JSON.stringify(titles.slice(0, 8)));
  const hrefs = [...b.matchAll(/href="(\/[^"]*(?:movie|film|post|title|detail)[^"]*)"/gi)].map(m => m[1]);
  console.log('hrefs:', JSON.stringify([...new Set(hrefs)].slice(0, 10)));
  const plain = b.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const idx = plain.toLowerCase().indexOf('spider');
  console.log('context:', idx >= 0 ? plain.slice(Math.max(0, idx - 200), idx + 300) : '(no spider in body)');
});

// 2. fastdl.zip DNS + HTTP from sandbox
const dns = await import('dns').then(m => m.promises);
for (const h of ['fastdl.zip', 'nexdrive.fit']) {
  try { console.log(`\n### DNS ${h}:`, JSON.stringify(await dns.lookup(h, { all: true }))); }
  catch (e) { console.log(`\n### DNS ${h}: ${e.code || e.message}`); }
}

// 3. movieshunt lookup API with different query forms
for (const q of ['Spider-Man: Brand New Day', 'Spider-Man Brand New Day', 'spider man brand new day', 'Brand New Day']) {
  await show(`movieshunt lookup q=${q}`, `https://movieshunt.casa/lookup.php?q=${encodeURIComponent(q)}`, { headers: { accept: 'application/json' } }, (b) => {
    console.log('body[:300]:', b.slice(0, 300).replace(/\s+/g, ' '));
  });
}

// 4. moviesdrive: post page + mdrive.lol archive (grab via the discovery path pieces)
await show('moviesdrive post', 'https://new5.moviesdrive.christmas/spider-man-brand-new-day-2026-web-dl-english-dd5-1-480p-720p-1080p-2160p-4k-sdr-x264-esubs-full-movie/', {}, (b) => {
  const links = [...b.matchAll(/href="(https?:\/\/[^"]*(?:mdrive|gamerxyt|pixeldrive|pixeldrain)[^"]*)"/gi)].map(m => m[1]);
  console.log('chain links:', JSON.stringify([...new Set(links)].slice(0, 8)));
});
