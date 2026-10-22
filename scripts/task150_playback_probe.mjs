// Task 150: playback-error evidence probe.
// User report: 4khdhub/hubcloud + stellar streams → 403 at play; videasy stuck loading.
// This script measures the three failing URL classes with a header matrix.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function probe(label, url, headers, { timeout = 8000, range = true } = {}) {
  const h = { 'User-Agent': UA, ...(headers || {}) };
  if (range) h.Range = 'bytes=0-1';
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers: h, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    let bodyHead = '';
    try {
      if (res.body) {
        const reader = res.body.getReader();
        const { value, done } = await reader.read();
        if (!done && value) bodyHead = Buffer.from(value.slice(0, 32)).toString('latin1');
        await reader.cancel();
      }
    } catch { }
    const ct = res.headers.get('content-type') || '';
    const cl = res.headers.get('content-length') || '';
    const cr = res.headers.get('content-range') || '';
    console.log(`  [${label}] ${res.status} ct=${ct.slice(0, 40)} len=${cl.slice(0, 12)} cr=${cr.slice(0, 28)} magic=${JSON.stringify(bodyHead.slice(0, 16))} ${Date.now() - t0}ms`);
    return res.status;
  } catch (e) {
    console.log(`  [${label}] ERR ${e?.message || e} ${Date.now() - t0}ms`);
    return -1;
  }
}

async function matrix(label, url, referers) {
  console.log(`\n=== ${label} ===`);
  console.log(`  url: ${url.slice(0, 130)}`);
  await probe('no-hdr ', url, {});
  await probe('ua-only', url, { 'User-Agent': UA });
  for (const ref of referers) await probe(`ref=${ref.slice(0, 28)}`, url, { Referer: ref });
  await probe('origin=stellar.gdn', url, { Referer: 'https://stellar.gdn/', Origin: 'https://stellar.gdn' });
}

// ── 1. STELLAR: the exact card URLs from the fresh prod debug run ──
import { readFileSync } from 'fs';
try {
  const dbg = JSON.parse(readFileSync('/tmp/dbg_stellar.json', 'utf8'));
  const urls = [...new Set((dbg.results || []).map(r => r.url).filter(Boolean))];
  const u = urls[0];
  if (u) await matrix('STELLAR h.plumbingservice.cc (dl class)', u, ['https://stellar.gdn/', 'https://stellar.gdn', 'https://api.stellar.gdn/']);
} catch (e) { console.log('stellar probe skip:', e.message); }

// ── 2. HUBCLOUD: resolve fresh drive pages, enumerate ALL button classes ──
import * as cheerio from 'cheerio';
const DRIVE_LINKS = ['https://hubcloud.ist/drive/1vt1mfxu6h6c1uy', 'https://hubcloud.ist/drive/a4mii14iu79373a', 'https://hubcloud.ist/drive/a9ia5v0dj0drnas'];
const seenFinals = new Set();
for (const drive of DRIVE_LINKS) {
  try {
    // hop 1: drive page → redirect (var url=)
    const r1 = await fetch(drive, { headers: { 'User-Agent': UA, Referer: 'https://4khdhub.one/' }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    const html1 = await r1.text();
    const m = html1.match(/var url\s*=\s*['"](.*?)['"]/)?.[1] || html1.match(/window\.location(?:\.href)?\s*=\s*['"](.*?)['"]/)?.[1];
    if (!m) { console.log(`\n[drive ${drive.slice(-16)}] no redirect found (status ${r1.status})`); continue; }
    // hop 2: links page with all buttons
    const r2 = await fetch(m, { headers: { 'User-Agent': UA, Referer: drive }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    const html2 = await r2.text();
    const $ = cheerio.load(html2);
    console.log(`\n=== HUBCLOUD drive ${drive.slice(-16)} → ${new URL(m).host} ===`);
    for (const el of $('a').toArray()) {
      const text = $(el).text().replace(/\s+/g, ' ').trim().slice(0, 40);
      const href = $(el).attr('href') || '';
      if (!href || href.includes('.zip') || href.startsWith('#')) continue;
      if (/hubcloud|gamerxyt|t\.me|telegram|supervideo|download/i.test(text) && !/FSL|Pixel|10Gbps|Stream|Download|Suggest/i.test(text)) continue;
      console.log(`  btn [${text}] → ${href.slice(0, 120)}`);
      if (/workers\.dev/.test(href)) seenFinals.add(href);
    }
  } catch (e) { console.log(`drive ${drive.slice(-16)} ERR: ${e.message}`); }
}

// ── 3. A/B every distinct workers.dev final found ──
for (const f of seenFinals) {
  await matrix('HUBCLOUD final', f, ['https://hubcloud.ist/', 'https://hubcloud.cx/', 'https://4khdhub.one/']);
}

// ── 4. VIDEASY: sun.paleoak.top direct + via our /proxy (the merged card shape) ──
try {
  const dbgV = JSON.parse(readFileSync('/tmp/dbg_videasy.json', 'utf8'));
  const vUrls = (dbgV.results || []).map(r => r.url).filter(u => u.includes('paleoak'));
  const proxyCard = 'https://ignatiusphoenix-r82q.onrender.com/proxy?url=' + encodeURIComponent(vUrls[0]);
  if (vUrls[0]) {
    await matrix('VIDEASY direct (sun.paleoak.top)', vUrls[0], ['https://www.vidking.net/', 'https://player.videasy.net/']);
    console.log('\n=== VIDEASY via our /proxy (the card shape users play) ===');
    const t0 = Date.now();
    try {
      const r = await fetch(proxyCard, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
      let head = '';
      try { if (r.body) { const rd = r.body.getReader(); const { value, done } = await rd.read(); if (!done && value) head = Buffer.from(value.slice(0, 64)).toString('latin1'); await rd.cancel(); } } catch { }
      console.log(`  /proxy → ${r.status} ct=${r.headers.get('content-type')} magic=${JSON.stringify(head.slice(0, 24))} ${Date.now() - t0}ms`);
    } catch (e) { console.log(`  /proxy ERR ${e?.message} after ${Date.now() - t0}ms`); }
  }
} catch (e) { console.log('videasy probe skip:', e.message); }

console.log('\nDONE');
