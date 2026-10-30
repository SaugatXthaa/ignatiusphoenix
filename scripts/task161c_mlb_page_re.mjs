#!/usr/bin/env node
// Task 161c — movielinkbd content-page RE: does mlbdInlinePlayerData still exist?
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://we3rmb.movielinkbd.pw';

async function get(url) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const body = res.status === 200 ? await res.text() : '';
    return { status: res.status, body, ms: Date.now() - t0 };
  } catch (e) { return { status: null, body: '', ms: Date.now() - t0, error: String(e?.cause?.code || e?.message || e).slice(0, 80) }; }
}

// 1. search page → first movie path
const s = await get(`${BASE}/search?q=Inception`);
console.log(`search: HTTP ${s.status} bytes=${s.body.length} (${s.ms}ms)`);
const paths = [...s.body.matchAll(/href="(\/(?:movie|series|anime|drama)\/mKs_[^"#?]+)"/g)].map(m => m[1]);
console.log('result paths:', [...new Set(paths)].slice(0, 5));

// 2. content page → check for the inline player JSON + any script ids
if (paths.length) {
  const c = await get(BASE + paths[0]);
  console.log(`\ncontent ${paths[0]}: HTTP ${c.status} bytes=${c.body.length} (${c.ms}ms)`);
  const has = c.body.includes('mlbdInlinePlayerData');
  console.log('has mlbdInlinePlayerData:', has);
  const ids = [...c.body.matchAll(/<script[^>]*id="([^"]+)"[^>]*>/g)].map(m => m[1]);
  console.log('script ids on page:', [...new Set(ids)].slice(0, 12));
  const types = [...c.body.matchAll(/<script[^>]*type="application\/json"[^>]*>/g)].map(m => m[0].slice(0, 120));
  console.log('application/json script tags:', types.length ? types : 'NONE');
  if (has) {
    const m = c.body.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/);
    try {
      const d = JSON.parse(m[1]);
      console.log('JSON keys:', Object.keys(d));
      console.log('title:', d.title, '| content_type:', d.content_type, '| episodes:', Array.isArray(d.episodes) ? d.episodes.length : typeof d.episodes);
      const ep0 = d.episodes?.[0];
      if (ep0) {
        console.log('ep0 keys:', Object.keys(ep0), '| sources:', ep0.sources?.length);
        if (ep0.sources?.[0]) {
          const s0 = ep0.sources[0];
          console.log('src0:', JSON.stringify({ name: s0.name, quality: s0.quality, is_best: s0.is_best, url: String(s0.url).slice(0, 90) }));
          const hosts = {};
          for (const ep of d.episodes) for (const src of ep.sources || []) {
            try { const h = new URL(src.url).host; hosts[h] = (hosts[h] || 0) + 1; } catch {}
          }
          console.log('source hosts:', hosts);
        }
      }
    } catch (e) { console.log('JSON parse fail:', String(e).slice(0, 100)); }
  } else {
    // look for what replaced it — dump any large inline JSON or player markers
    const markers = ['playerData', 'videoSources', 'download', 'player', 'mKs_'].map(k => [k, c.body.split(k).length - 1]);
    console.log('marker counts:', markers);
    const scripts = [...c.body.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map(m => m[1]);
    console.log('external scripts:', [...new Set(scripts)].slice(0, 10));
  }
}
