#!/usr/bin/env node
// Task 220 — direct upstream liveness for the 9 still-dead sources.
'use strict';

const HOSTS = [
  ['animecube', 'https://animecube.live', 'anime site'],
  ['cineby', 'https://cineby.by', 'catalog'],
  ['cinebyrocks', 'https://cineby.rocks', 'catalog'],
  ['movielinkbd', 'https://movielinkbd.one', 'bd movies'],
  ['multishows', 'https://multishows.top', 'catalog'],
  ['nikastream', 'https://nikastream.blog', 'anime'],
  ['stellar', 'https://stellar.gdn', 'stremio-ish'],
  ['videasy', 'https://player.videasy.net', 'player'],
  ['videasyto', 'https://player.videasy.to', 'player'],
  ['speedracelight-upstream', 'https://api.speedracelight.com', 'shared edge for cineby/videasy'],
];

async function check(name, base, note) {
  const out = { name, base, note };
  try {
    const u = new URL(base);
    const r = await fetch(base, {
      signal: AbortSignal.timeout(20000),
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', Accept: 'text/html,*/*' },
      redirect: 'manual',
    });
    out.status = r.status;
    out.loc = r.headers.get('location') || '';
    const t = await r.text().catch(() => '');
    out.snip = t.slice(0, 160).replace(/\s+/g, ' ');
  } catch (e) {
    out.status = 0;
    out.err = String(e?.cause?.code || e?.message || e).slice(0, 120);
  }
  console.log(`${String(out.status).padStart(4)} ${out.name.padEnd(22)} ${out.base.padEnd(32)} ${out.err || out.loc || out.snip || ''}`.slice(0, 200));
  return out;
}

(async () => {
  for (const [n, b, note] of HOSTS) await check(n, b, note);
})();
