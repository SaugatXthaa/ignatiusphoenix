// Task 458 — full-chain probe: 4khdhub posts → greenmotors decode (the addon's
// own algorithm) → hubcloud drive pages → links pages → Range-probe EVERY
// server class final (FSL / FSLv2 / Download / 10Gbps / PixelServer / PDL).
// Evidence-only: no addon behavior touched.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchText(url, headers = {}, timeoutMs = 15000) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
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

function rot13(s) {
  return String(s).replace(/[a-zA-Z]/g, c => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}
function b64d(s) { return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('binary'); }

async function decodeGreenmotors(href) {
  const html = await fetchText(href, { Referer: 'https://4khdhub.one/' }, 12000);
  const m = html.text.match(/s\(\s*['"]o['"]\s*,\s*['"]([A-Za-z0-9+/=]+)['"]/);
  if (!m) return null;
  let s = b64d(m[1]); s = b64d(s); s = rot13(s); s = b64d(s);
  const json = JSON.parse(s);
  return json?.o ? b64d(json.o) : null;
}

async function rangeProbe(url, range, timeoutMs = 20000) {
  const out = { range, status: -1 };
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Range: range }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    out.status = res.status;
    out.ar = res.headers.get('accept-ranges') || '';
    out.cr = res.headers.get('content-range') || '';
    out.cl = res.headers.get('content-length') || '';
    out.ct = res.headers.get('content-type') || '';
    out.host = res.url ? new URL(res.url).host : '';
    try {
      if (res.body) {
        const reader = res.body.getReader();
        const { value, done } = await reader.read();
        if (!done && value) out.magic = Buffer.from(value.slice(0, 6)).toString('latin1');
        await reader.cancel();
      }
    } catch {}
  } catch (e) { out.err = (e?.message || String(e)).slice(0, 70); }
  return out;
}

const REDIRECT_STRATEGIES = [
  html => html.match(/var url\s*=\s*['"](.*?)['"]/)?.[1] ?? null,
  html => html.match(/window\.location(?:\.href)?\s*=\s*['"](.*?)['"]/)?.[1] ?? null,
  html => html.match(/location\.replace\(['"](.*?)['"]\)/)?.[1] ?? null,
  html => html.match(/<meta[^>]*http-equiv=["']?refresh["']?[^>]*content=["']?\d+;\s*url=(.*?)["']/i)?.[1] ?? null,
  html => html.match(/location\.href\s*=\s*['"](.*?)['"]/)?.[1] ?? null,
];
function applyJsHrefOverrides(html) {
  if (!html || !html.includes('getElementById')) return html;
  const varMap = new Map();
  for (const m of html.matchAll(/var\s+(\w+)\s*=\s*(["'])([^"'"<>]{8,}?)\2/g)) varMap.set(m[1], m[3]);
  const idToUrl = new Map();
  for (const m of html.matchAll(/document\.getElementById\((["'])([^"']+)\1\)\.href\s*=\s*(?:["']([^"'"<>]+)["']|([\w$]+))/g)) {
    const value = m[3] ?? varMap.get(m[4]);
    if (value && /^https?:\/\/|^\//.test(value)) idToUrl.set(m[2], value);
  }
  let out = html;
  for (const [id, url] of idToUrl) {
    const anchorMatch = out.match(new RegExp(`<a\\b[^>]*\\bid=["']${id}["'][^>]*>`));
    if (!anchorMatch) continue;
    const patched = anchorMatch[0].replace(/(\shref=)(["'])[^"']*\2/i, `$1$2${url}$2`);
    if (patched !== anchorMatch[0]) out = out.replace(anchorMatch[0], patched);
  }
  return out;
}

const cls = (t) => /FSLv2/i.test(t) ? 'FSLv2'
  : /\bFSL\b|\bFSL v2\b/i.test(t) && !/FSLv2/i.test(t) ? 'FSL'
  : /10Gbps/i.test(t) ? '10Gbps'
  : /PixelServer : 2/i.test(t) ? 'PixelServer2'
  : /PixelServer/i.test(t) ? 'PixelServer'
  : /PDL/i.test(t) ? 'PDL'
  : /Download File/i.test(t) ? 'DownloadFile'
  : /Stream/i.test(t) ? 'Stream'
  : null;

async function walkDrive(driveUrl) {
  const headers = { Referer: 'https://4khdhub.one/' };
  let hop1 = await fetchText(driveUrl, headers);
  let raw = null;
  for (const s of REDIRECT_STRATEGIES) { raw = s(hop1.text); if (raw) break; }
  if (!raw) {
    await new Promise(r => setTimeout(r, 1200));
    hop1 = await fetchText(driveUrl, headers);
    for (const s of REDIRECT_STRATEGIES) { raw = s(hop1.text); if (raw) break; }
  }
  if (!raw) return { error: 'no redirect target' };
  const linksUrl = raw.startsWith('http') ? raw : new URL(raw, driveUrl).href;
  let linksHtml = await fetchText(linksUrl, { Referer: driveUrl }).then(r => r.text);
  linksHtml = applyJsHrefOverrides(linksHtml);
  const buttons = [];
  for (const m of linksHtml.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1];
    const text = m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!href.startsWith('http') || href.includes('.zip')) continue;
    const c = cls(text);
    if (c) buttons.push({ cls: c, href });
  }
  return { linksUrl, buttons };
}

// ── main ──
const listing = await fetchText('https://4khdhub.one/');
const postHrefs = [...new Set([...listing.text.matchAll(/href=["']((?:https?:\/\/4khdhub\.one)?\/[a-z0-9][a-z0-9-]*-(?:movie|series)-\d+)\/?["']/gi)].map(m => m[1]))]
  .map(h => h.startsWith('http') ? h : `https://4khdhub.one${h}`).slice(0, 14);
console.log('posts:', postHrefs.length);

const drives = new Map(); // driveUrl → postTitle
for (const post of postHrefs) {
  try {
    const page = await fetchText(post);
    const gmLinks = [...new Set([...page.text.matchAll(/https:\/\/greenmotors\.[a-z]{2,}\/?\?id=[A-Za-z0-9+/=]+/g)].map(m => m[0]))].slice(0, 4);
    const title = (page.text.match(/<title>([^<]*)</) || [])[1] || post;
    for (const g of gmLinks) {
      const real = await decodeGreenmotors(g);
      if (real && /hubcloud\.[a-z.]+\/drive\//i.test(real)) drives.set(real, title.slice(0, 55));
    }
  } catch {}
  if (drives.size >= 8) break;
}
console.log('hubcloud drive links decoded:', drives.size);

const want = process.argv.slice(2);
for (const [driveUrl, title] of drives) {
  if (want.length && !want.some(w => driveUrl.includes(w))) continue;
  console.log(`\n########## ${title}\n  ${driveUrl}`);
  const w = await walkDrive(driveUrl);
  if (w.error) { console.log('  walk failed:', w.error); continue; }
  if (!w.buttons.length) { console.log('  no server buttons'); continue; }
  for (const b of w.buttons) {
    console.log(`  == ${b.cls}`);
    console.log('     shallow:', JSON.stringify(await rangeProbe(b.href, 'bytes=0-1023')));
    console.log('     mid1GB :', JSON.stringify(await rangeProbe(b.href, 'bytes=1000000000-1000000999')));
  }
}
console.log('\nPROBE DONE');
