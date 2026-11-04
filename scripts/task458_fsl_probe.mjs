// Task 458 — 4khdhub FSL seekability evidence probe (read-only, production upstreams).
// Walks a hubcloud drive page's links page, enumerates every server button,
// and Range-probes EACH final the way a player would (bytes=0- / mid-file / deep),
// recording: status, content-range, accept-ranges, content-disposition, magic bytes.
// No addon code changes — evidence only.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchText(url, headers = {}, timeoutMs = 12000) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  let text = '';
  try {
    if (res.body) {
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf-8');
      while (text.length < 400000) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        if (text.length > 400000 + 8192) break;
      }
      try { await reader.cancel(); } catch {}
    }
  } catch {}
  return { status: res.status, text: text.slice(0, 400000), finalUrl: res.url };
}

async function rangeProbe(url, range, timeoutMs = 20000) {
  const out = { url: url.slice(0, 120), range, status: -1 };
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Range: range }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    out.status = res.status;
    out.acceptRanges = res.headers.get('accept-ranges') || '';
    out.contentRange = res.headers.get('content-range') || '';
    out.contentLength = res.headers.get('content-length') || '';
    out.disposition = (res.headers.get('content-disposition') || '').slice(0, 60);
    out.ct = res.headers.get('content-type') || '';
    try {
      if (res.body) {
        const reader = res.body.getReader();
        const { value, done } = await reader.read();
        if (!done && value) out.magic = Buffer.from(value.slice(0, 8)).toString('latin1');
        await reader.cancel();
      }
    } catch {}
  } catch (e) { out.err = (e?.message || String(e)).slice(0, 80); }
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

async function walkDrive(driveUrl) {
  const headers = { Referer: 'https://4khdhub.one/' };
  let hop1 = await fetchText(driveUrl, headers);
  let raw = null;
  for (const s of REDIRECT_STRATEGIES) { raw = s(hop1.text); if (raw) break; }
  if (!raw) {
    await new Promise(r => setTimeout(r, 1500));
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
    buttons.push({ text, href });
  }
  return { linksUrl, buttons };
}

// ── main ──
const driveUrls = process.argv.slice(2);
for (const driveUrl of driveUrls) {
  console.log(`\n########## DRIVE ${driveUrl}`);
  const w = await walkDrive(driveUrl);
  if (w.error) { console.log('  walk failed:', w.error); continue; }
  console.log(`  links page: ${w.linksUrl.slice(0, 90)}`);
  console.log(`  buttons (${w.buttons.length}):`);
  for (const b of w.buttons) console.log(`    [${b.text.slice(0, 45)}] ${b.href.slice(0, 110)}`);
  // classify like the addon does
  const cls = (t) => /FSLv2/i.test(t) ? 'FSLv2'
    : /\bFSL\b/i.test(t) ? 'FSL'
    : /10Gbps/i.test(t) ? '10Gbps'
    : /PixelServer : 2/i.test(t) ? 'PixelServer2'
    : /PixelServer/i.test(t) ? 'PixelServer'
    : /PDL/i.test(t) ? 'PDL'
    : /Download File/i.test(t) ? 'DownloadFile'
    : /Stream/i.test(t) ? 'Stream'
    : null;
  for (const b of w.buttons) {
    const c = cls(b.text);
    if (!c) continue;
    console.log(`\n  == ${c} :: ${b.href.slice(0, 100)}`);
    console.log('     shallow  :', JSON.stringify(await rangeProbe(b.href, 'bytes=0-1023')));
    console.log('     mid 1GB  :', JSON.stringify(await rangeProbe(b.href, 'bytes=1000000000-1000000999')));
  }
}
console.log('\nPROBE DONE');
