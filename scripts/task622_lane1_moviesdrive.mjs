// Task 622 — LANE 1 probe: moviesdrivev2 (new2→new4.moviesdrive.cyou move + hubcloud.cx DNS-dead)
// Research-only. Sequential, polite (10-15s timeouts). Evidence for every claim.
//
// Steps:
//  A. DNS census: hubcloud family TLDs + moviesdrive subdomains + the egress view
//  B. Site root on new2/new4 (redirect capture, desktop+mobile UA)
//  C. wp-json search "Oppenheimer" (the code's search contract)
//  D. Post page → DUMP download-button hosts (hubcloud.??? / mdrive.??? / anything else)
//  E. providers.json 'drive' key cross-check
//  F. NEW hubcloud host: /drive/<id> page shape the code expects (FROM_AC_TOKEN? anchors?)
import { createRequire } from 'module';
import dns from 'node:dns/promises';
const require_ = createRequire(import.meta.url);

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const gs = (await import('got-scraping')).gotScraping;

function log(...a) { console.log(...a); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── A. DNS census ─────────────────────────────────────────────────────────────
async function dnsCheck(host) {
  try {
    const a = await dns.lookup(host, { all: true });
    return `OK ${a.map(x => x.address).slice(0, 3).join(',')}`;
  } catch (e) {
    return `FAIL ${e.code || e.message}`;
  }
}
log('══ A. DNS census ══');
const hosts = [
  'hubcloud.cx', 'hubcloud.art', 'hubcloud.site', 'hubcloud.to', 'hubcloud.ist',
  'hubcloud.lol', 'hubcloud.us', 'hubcloud.pro', 'hubcloud.cc', 'hubcloud.co',
  'new2.moviesdrive.cyou', 'new4.moviesdrive.cyou', 'new3.moviesdrive.christmas',
  'pixel.hubcloud.cx',
];
for (const h of hosts) { log(`  ${h.padEnd(34)} ${await dnsCheck(h)}`); await sleep(150); }

// ── fetch helper (got-scraping, sequential) ───────────────────────────────────
async function grab(url, { ua = DESKTOP, referer = '', redirect = false, timeoutMs = 15000, headers = {} } = {}) {
  try {
    const res = await gs(url, {
      headers: {
        'user-agent': ua,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
        ...(referer ? { referer } : {}),
        ...headers,
      },
      timeout: { request: timeoutMs },
      throwHttpErrors: false,
      followRedirect: redirect,
      http2: false,
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '', loc: res.headers['location'] || '', finalUrl: res.url || '' };
  } catch (e) {
    return { status: 0, error: String(e?.code || e?.message || e).slice(0, 120) };
  }
}

// ── B. Site roots ─────────────────────────────────────────────────────────────
log('\n══ B. Site root redirect capture (no-follow) ══');
for (const base of ['https://new2.moviesdrive.cyou', 'https://new4.moviesdrive.cyou']) {
  for (const [tag, ua] of [['desktop', DESKTOP], ['mobile', MOBILE]]) {
    const r = await grab(base + '/', { ua });
    log(`  ${base} [${tag}] → status=${r.status}${r.loc ? ' Location=' + r.loc : ''}${r.error ? ' ERR:' + r.error : ''}`);
    await sleep(1200);
  }
}

// ── C. wp-json search on new4 (the code's contract) ───────────────────────────
log('\n══ C. wp-json search "Oppenheimer" on new4.moviesdrive.cyou ══');
const SRCH = 'https://new4.moviesdrive.cyou/wp-json/wp/v2/search?search=Oppenheimer&per_page=10';
const s1 = await grab(SRCH, { ua: DESKTOP, referer: 'https://new4.moviesdrive.cyou/' });
let posts = [];
if (s1.status === 200 && s1.body.startsWith('[')) {
  try {
    const j = JSON.parse(s1.body);
    posts = j.filter(x => x.url).slice(0, 5);
    log(`  status=200 hits=${j.length}`);
    for (const p of posts) log(`    - ${p.title?.slice(0, 70)} | ${p.url}`);
  } catch { log(`  status=200 but non-JSON (${s1.body.length}b): ${s1.body.slice(0, 120)}`); }
} else {
  log(`  status=${s1.status} err=${s1.error || ''} body[:160]=${s1.body.slice(0, 160)}`);
}
await sleep(1500);

// fallback: also try the old new2 base in case new4 differs
if (!posts.length) {
  const s2 = await grab('https://new2.moviesdrive.cyou/wp-json/wp/v2/search?search=Oppenheimer&per_page=10', { ua: DESKTOP, referer: 'https://new2.moviesdrive.cyou/' });
  log(`  [fallback new2] status=${s2.status} body[:200]=${s2.body.slice(0, 200).replace(/\n/g, ' ')}`);
  if (s2.status === 200 && s2.body.startsWith('[')) {
    try { posts = JSON.parse(s2.body).filter(x => x.url).slice(0, 5); for (const p of posts) log(`    - ${p.title?.slice(0, 70)} | ${p.url}`); } catch {}
  }
}

// ── D. Post page download-button host census ─────────────────────────────────
log('\n══ D. Post page → download-button hosts ══');
const postUrl = posts[0]?.url;
if (postUrl) {
  const p1 = await grab(postUrl, { ua: DESKTOP, referer: 'https://new4.moviesdrive.cyou/' });
  log(`  GET ${postUrl} → ${p1.status} (${p1.body.length}b)${p1.error ? ' ERR:' + p1.error : ''}`);
  if (p1.status === 200 && p1.body) {
    const hrefs = [...p1.body.matchAll(/href="(https?:\/\/[^"']+)"/g)].map(m => m[1]);
    const hostHist = {};
    for (const h of hrefs) {
      try { const u = new URL(h); hostHist[u.hostname] = (hostHist[u.hostname] || 0) + 1; } catch {}
    }
    log('  host histogram (all hrefs):');
    for (const [h, c] of Object.entries(hostHist).sort((a, b) => b[1] - a[1])) log(`    ${h.padEnd(36)} x${c}`);
    const hubLinks = hrefs.filter(h => /hubcloud\./i.test(h));
    const mdriveLinks = hrefs.filter(h => /mdrive\./i.test(h));
    log(`  hubcloud.* links (${hubLinks.length}):`);
    for (const h of [...new Set(hubLinks)].slice(0, 12)) log(`    ${h.slice(0, 130)}`);
    log(`  mdrive.* links (${mdriveLinks.length}):`);
    for (const h of [...new Set(mdriveLinks)].slice(0, 8)) log(`    ${h.slice(0, 130)}`);
    // quality rows context (h5/h3 pattern the code parses)
    const rows = [...p1.body.matchAll(/<h[35][^>]*>([\s\S]{0,220}?)<\/h[35]>/g)].map(m => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(t => /480p|720p|1080p|2160p|4K/i.test(t));
    log(`  quality headers (${rows.length}):`);
    rows.slice(0, 8).forEach(t => log(`    h-row: ${t.slice(0, 110)}`));
  }
}

// ── E. providers.json drive key ───────────────────────────────────────────────
log('\n══ E. providers.json (Anshu78780) drive key ══');
const pj = await grab('https://raw.githubusercontent.com/Anshu78780/json/main/providers.json', { ua: DESKTOP, timeoutMs: 12000 });
if (pj.status === 200) {
  try {
    const j = JSON.parse(pj.body);
    const drive = j.drive ?? j.Drive ?? null;
    log(`  raw 'drive' key: ${JSON.stringify(drive).slice(0, 300)}`);
    const keys = Object.keys(j);
    log(`  top-level keys: ${keys.slice(0, 20).join(', ')}`);
  } catch { log(`  200 but non-JSON ${pj.body.length}b: ${pj.body.slice(0, 150)}`); }
} else log(`  status=${pj.status} err=${pj.error || ''}`);

// ── F. NEW hubcloud host drive-page shape ─────────────────────────────────────
log('\n══ F. hubcloud family: which TLD is live + drive page shape ══');
// find the hubcloud TLD the post page actually links; else probe candidates
let hubBase = '';
if (postUrl) {
  const p1b = await grab(postUrl, { ua: DESKTOP, referer: 'https://new4.moviesdrive.cyou/' });
  const m = (p1b.body || '').match(/https:\/\/hubcloud\.([a-z]+)\//i);
  if (m) { hubBase = `https://hubcloud.${m[1]}`; log(`  post page links hubcloud TLD: .${m[1]}`); }
}
if (!hubBase) {
  for (const tld of ['cx', 'art', 'site', 'to', 'ist', 'lol']) {
    const r = await grab(`https://hubcloud.${tld}/`, { ua: DESKTOP, timeoutMs: 10000 });
    log(`  hubcloud.${tld} → ${r.status}${r.error ? ' ERR:' + r.error : ''}${r.loc ? ' →' + r.loc.slice(0, 60) : ''}`);
    if (r.status >= 200 && r.status < 400) { hubBase = `https://hubcloud.${tld}`; break; }
    await sleep(1000);
  }
}
log(`  chosen hubcloud base: ${hubBase || '(none live)'}`);
// drive page shape: the code expects /drive/<id> with FROM_AC_TOKEN + instant/download anchors.
// We validate the SHAPE via a search-recover entry if we can find a real /drive/<id> from the post census.
if (hubBase && postUrl) {
  const p1c = await grab(postUrl, { ua: DESKTOP, referer: 'https://new4.moviesdrive.cyou/' });
  const driveId = (p1c.body || '').match(/https:\/\/hubcloud\.[a-z]+\/drive\/([A-Za-z0-9_]+)/i);
  if (driveId) {
    const driveUrl = `${hubBase}/drive/${driveId[1]}`;
    log(`  GET ${driveUrl}`);
    const d1 = await grab(driveUrl, { ua: DESKTOP, referer: 'https://new4.moviesdrive.cyou/' });
    log(`    → ${d1.status} (${d1.body.length}b)${d1.error ? ' ERR:' + d1.error : ''}`);
    const tok = (d1.body || '').match(/FROM_AC_TOKEN\s*=\s*"([^"]+)"/);
    log(`    FROM_AC_TOKEN: ${tok ? 'YES ' + tok[1].slice(0, 24) + '…' : 'NO'}`);
    log(`    anchors: ${['instant download', 'download', 'gamerxyt', 'pixel.hubcloud', 'gpdl', 'pixeldrain', 'workers.dev', 'googleusercontent']
      .map(k => `${k}=${(d1.body.match(new RegExp(k.replace('.', '\\.'), 'gi')) || []).length}`).join(' ')}`);
    if (tok) {
      // the code's API contract: /drive/search-recover.php?api=search&q=...&from_ac=TOKEN
      const api = `${hubBase}/drive/search-recover.php?api=search&q=${encodeURIComponent('Oppenheimer 2160p')}&page=1&from_ac=${tok[1]}`;
      const a1 = await grab(api, { ua: DESKTOP, referer: hubBase + '/' });
      log(`    api search "Oppenheimer 2160p" → ${a1.status} (${a1.body.length}b) ${a1.body.slice(0, 220).replace(/\n/g, '')}`);
    }
  } else log(`  no /drive/<id> link found on post page to shape-check`);
}
log('\nLANE1 PROBE DONE');
