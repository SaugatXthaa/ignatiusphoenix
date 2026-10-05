// Task 185 — focused unit check for the two duplicate-card fixes:
//
// FIX A (subSource self-route leak): enrichMeta's URL→subSource derivation
//   skipped `/proxy?` URLs by substring but never matched `/range-proxy?`
//   (the literal substring '/proxy?' is absent from '/range-proxy?'), so every
//   card routed through the addon's own range-proxy wrapper derived its
//   subSource from the ADDON'S OWN HOST — on production the Render subdomain
//   ("Ignatiusphoenix-5zrn"), which the custom formatter's Source line
//   rendered as "MoviesDrive Ignatiusphoenix-5zrn" / "4KHDHub.one
//   Ignatiusphoenix-5zrn" — the exact user complaint (same source looking
//   like a different provider with identical size/quality).
//   The fix uses the same pathname predicate as the resolver's own
//   isAlreadyProxied check (pathname === '/proxy' || '/range-proxy'),
//   host-agnostic.
//
// FIX B (duplicate source registration): the `4khdhub` source (a wrapper that
//   resolves through the SAME shared scraper as `fourkhdhubone` since
//   4khdhub.link 301'd to 4khdhub.one) is removed — the registry must no
//   longer list it and its wave-0 slot must only hold fourkhdhubone.
//
// Run: node scripts/task185_subsource_check.mjs

import { enrichMeta } from '../src/utils/StreamResolver.js';
import { createSources } from '../src/source/index.js';

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`  ok  - ${label}${extra ? `  [${extra}]` : ''}`); }
  else { fail++; console.log(`  FAIL - ${label}${extra ? `  [${extra}]` : ''}`); }
};

// ─── FIX A: self-routed cards never derive a subSource ──────────────────────
console.log('── A. enrichMeta subSource derivation ──');

// The exact production shape that produced the user's screenshot label:
const rangeProxyProd = 'https://ignatiusphoenix-5zrn.onrender.com/range-proxy?url=' +
  encodeURIComponent('https://video-downloads.googleusercontent.com/ADGPM2kjEezuBxpU7VmPNRHxR9SaknRvWp/x.mkv');
{
  const r = { url: new URL(rangeProxyProd), meta: { sourceLabel: 'MoviesDrive', title: 'Spider-Man: Brand New Day 2160p' } };
  enrichMeta(r);
  ok(!r.meta.subSource, 'range-proxy on RENDER host → no subSource (was "Ignatiusphoenix-5zrn")', `got ${JSON.stringify(r.meta.subSource)}`);
}
{
  // Host-agnostic: any host with the self-route path is skipped
  const r = { url: new URL('https://totally-custom-domain.example/range-proxy?url=' + encodeURIComponent('https://x.example/f.mkv')), meta: { sourceLabel: 'MoviesDrive', title: 'x 1080p' } };
  enrichMeta(r);
  ok(!r.meta.subSource, 'range-proxy on CUSTOM domain → no subSource', `got ${JSON.stringify(r.meta.subSource)}`);
}
{
  // Regression guard: plain /proxy skip still works (old behavior)
  const r = { url: new URL('https://ignatiusphoenix-5zrn.onrender.com/proxy?url=' + encodeURIComponent('https://cdn.valentine.guru/f.mkv')), meta: { sourceLabel: '4KHDHub.one', title: 'x 1080p' } };
  enrichMeta(r);
  ok(!r.meta.subSource, 'plain /proxy wrapper → no subSource (old behavior kept)', `got ${JSON.stringify(r.meta.subSource)}`);
}
{
  // Positive control: derivation still works for real upstream hosts
  const r = { url: new URL('https://pixeldrain.dev/api/file/xfDh6R9k'), meta: { sourceLabel: 'MoviesDrive', title: 'x 1080p' } };
  enrichMeta(r);
  ok(r.meta.subSource === 'Pixeldrain', 'upstream host still derives (pixeldrain → Pixeldrain)', `got ${JSON.stringify(r.meta.subSource)}`);
}
{
  // Hash-class R2 bucket host stays skipped
  const r = { url: new URL('https://4dad9ad3e94138b7447532d7884e3068.r2.cloudflarestorage.com/hub/a734996e14e9f1519d53'), meta: { sourceLabel: '4KHDHub.one', title: 'x 2160p' } };
  enrichMeta(r);
  ok(!r.meta.subSource, 'R2 hash bucket host → no subSource', `got ${JSON.stringify(r.meta.subSource)}`);
}
{
  // serverName present → derivation skipped entirely (old behavior)
  const r = { url: new URL('https://pixeldrain.dev/api/file/xfDh6R9k'), meta: { sourceLabel: 'MoviesDrive', serverName: 'Orbit', title: 'x 1080p' } };
  enrichMeta(r);
  ok(r.meta.subSource === undefined, 'serverName set → URL derivation skipped', `got ${JSON.stringify(r.meta.subSource)}`);
}
{
  // localhost skip preserved
  const r = { url: new URL('http://localhost:7100/range-proxy?url=' + encodeURIComponent('https://x.example/f.mkv')), meta: { sourceLabel: 'MoviesDrive', title: 'x 1080p' } };
  enrichMeta(r);
  ok(!r.meta.subSource, 'localhost range-proxy → no subSource', `got ${JSON.stringify(r.meta.subSource)}`);
}

// ─── FIX B: the duplicate registration is gone ──────────────────────────────
console.log('── B. source registry composition ──');
{
  const sources = createSources(() => ({ text: async () => { throw new Error('no network in unit check'); } }, {}));
  const ids = sources.map((s) => s.id);
  ok(!ids.includes('4khdhub'), '4khdhub no longer instantiated', `${ids.length} sources`);
  ok(ids.includes('fourkhdhubone'), 'fourkhdhubone still instantiated (scraper owner)');
  ok(!ids.includes('vidking') && !ids.includes('raflix'), 'earlier removals still absent (no resurrection)');
}

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
