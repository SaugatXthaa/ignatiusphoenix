// Task 458 — collect fresh 4khdhub drive links (read-only). Walk the site's
// latest-posts pages, extract post links, then post pages → hubcloud/drive hrefs.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchText(url, timeoutMs = 15000) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://4khdhub.one/' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  let text = '';
  try {
    if (res.body) {
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf-8');
      while (text.length < 600000) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        if (text.length > 600000 + 8192) break;
      }
      try { await reader.cancel(); } catch {}
    }
  } catch {}
  return { status: res.status, text: text.slice(0, 600000) };
}

const listing = await fetchText('https://4khdhub.one/');
if (listing.status !== 200) { console.log('listing status', listing.status); process.exit(1); }
const postHrefs = [...new Set([...listing.text.matchAll(/href=["']((?:https?:\/\/4khdhub\.one)?\/[a-z0-9][a-z0-9-]*-(?:movie|series)-\d+)\/?["']/gi)].map(m => m[1]))]
  .map(h => h.startsWith('http') ? h : `https://4khdhub.one${h}`).slice(0, 14);
console.log('posts found:', postHrefs.length);
const drives = [];
for (const post of postHrefs.slice(0, 12)) {
  const page = await fetchText(post);
  const hits = [...new Set([...page.text.matchAll(/https:\/\/hubcloud\.[a-z.]+\/drive\/[a-z0-9]+/gi)].map(m => m[0]))];
  const title = (page.text.match(/<title>([^<]*)</) || [])[1] || post;
  if (hits.length) console.log(`  ${title.slice(0, 70)} → ${hits.length} drive link(s)`);
  for (const h of hits.slice(0, 3)) drives.push({ title: title.slice(0, 60), url: h });
}
console.log('\nDRIVE LINKS:');
const seen = new Set();
for (const d of drives) {
  if (seen.has(d.url)) continue;
  seen.add(d.url);
  console.log(JSON.stringify(d));
}
