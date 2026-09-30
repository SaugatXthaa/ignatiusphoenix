#!/usr/bin/env node
// Task 141 — SELF-HOST PLAYABLE WRAPPER RESCUE unit suite.
//
// Root cause (user-reported): every source result URL goes through
// ExtractorRegistry.handle; self-host /proxy (and /range-proxy,
// /reanime-proxy) URLs matched NO extractor → silently dropped on the
// default config, and mislabeled isExternal (then filtered by
// disableDirect) when `includeExternalUrls` was configured. Only
// nuvio-routed sourceIds (raflix/imdbplay/…) survived via NuvioExtractor's
// passthrough. This suite pins the registry-level rescue AND the
// byte-identical behavior of every pre-existing path.
import { ExtractorRegistry, createExtractors } from '../src/extractor/index.js';
import { Format } from '../src/types.js';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
const silent = { info() {}, warn() {}, error() {}, log() {} };

const HOST = 'https://ignatiusphoenix-5zrn.onrender.com';
const buildRegistry = () => new ExtractorRegistry(silent, createExtractors(fetch, silent));
const ctx = (config = {}) => ({ hostUrl: new URL(HOST), config, id: 't141' });
const DEFAULT = {};                                   // no includeExternalUrls key
const EXT = { includeExternalUrls: 'on', en: 'on' };  // external-urls config

const selfProxy = (q = 'url=https%3A%2F%2Fup.stream%2Fmaster.m3u8&hls=1') =>
  new URL(`${HOST}/proxy?${q}`);
const selfRange = () => new URL(`${HOST}/range-proxy?url=https%3A%2F%2Fdrive.google.com%2Ffile%2Fx`);
const selfReanime = () => new URL(`${HOST}/reanime-proxy/playlist.m3u8?data=abc`);
const foreign = () => new URL('https://some-unknown-host.example/page/list');

console.log('── rescue: default config (the silent-drop class) ──');
{
  const r = await buildRegistry().handle(ctx(DEFAULT), selfProxy(), { sourceId: 'futureSrc', sourceLabel: 'Future' }, true);
  ok('/proxy rescued, exactly 1 result', r.length === 1);
  ok('no error flag', !r[0]?.error);
  ok('url passed through UNCHANGED', r[0]?.url?.href === selfProxy().href);
  ok('format hls', r[0]?.format === Format.hls);
  ok('NOT isExternal', !r[0]?.isExternal);
  ok('meta.sourceId preserved', r[0]?.meta?.sourceId === 'futureSrc');
  ok('extractorLabel=Proxy', r[0]?.meta?.extractorLabel === 'Proxy');
}
{
  const r = await buildRegistry().handle(ctx(DEFAULT), selfRange(), { sourceId: 'futureSrc' }, true);
  ok('/range-proxy rescued (format mp4)', r.length === 1 && r[0].format === Format.mp4 && !r[0].isExternal);
}
{
  const r = await buildRegistry().handle(ctx(DEFAULT), selfReanime(), { sourceId: 'somesrc' }, true);
  ok('/reanime-proxy rescued (format hls, label ReAnime)',
    r.length === 1 && r[0].format === Format.hls && r[0].label === 'ReAnime' && !r[0].isExternal);
}

console.log('── rescue: includeExternalUrls config (the isExternal-mislabel class) ──');
{
  const r = await buildRegistry().handle(ctx(EXT), selfProxy(), { sourceId: 'futureSrc' }, true);
  ok('still rescued, not externalized', r.length === 1 && r[0].format === Format.hls && !r[0].isExternal);
}

console.log('── meta passthrough on rescued cards ──');
{
  const meta = { sourceId: 'futureSrc', sourceLabel: 'Future', priority: 3, requestHeaders: { Referer: 'https://up.stream/' } };
  const r = await buildRegistry().handle(ctx(DEFAULT), selfProxy(), meta, true);
  ok('requestHeaders survive inside meta', r[0]?.meta?.requestHeaders?.Referer === 'https://up.stream/');
  ok('sourceLabel survives', r[0]?.meta?.sourceLabel === 'Future');
  ok('priority survives', r[0]?.meta?.priority === 3);
}

console.log('── byte-identical: dedicated-extractor paths untouched ──');
{
  const r = await buildRegistry().handle(ctx(DEFAULT), selfProxy(), { sourceId: 'imdbplay', sourceLabel: 'IMDBPlay' }, true);
  ok('imdbplay /proxy still routes via NuvioExtractor', r.length === 1 && r[0]?.meta?.extractorLabel === 'Nuvio');
  ok('…and stays a plain playable url card', !r[0]?.isExternal && r[0]?.url?.href === selfProxy().href);
}
{
  const r = await buildRegistry().handle(ctx(DEFAULT), selfReanime(), { sourceId: 'reanime' }, true);
  ok('reanime sourceId still routes via ReAnime extractor', r.length === 1 && r[0]?.meta?.extractorLabel === 'ReAnime' && r[0].label === 'ReAnime');
}

console.log('── hardening: nuvio extractor disabled → rescue still covers ──');
{
  process.env.DISABLED_EXTRACTORS = 'nuvio';
  const r = await buildRegistry().handle(ctx(DEFAULT), selfProxy(), { sourceId: 'imdbplay' }, true);
  delete process.env.DISABLED_EXTRACTORS;
  ok('imdbplay /proxy rescued with nuvio extractor removed',
    r.length === 1 && r[0].format === Format.hls && !r[0].isExternal && r[0].meta.extractorLabel === 'Proxy');
}

console.log('── no over-claiming: foreign URLs keep old behavior ──');
{
  const r = await buildRegistry().handle(ctx(DEFAULT), foreign(), {}, true);
  ok('foreign unknown URL + default config → still []', r.length === 0);
}
{
  const r = await buildRegistry().handle(ctx(EXT), foreign(), {}, true);
  ok('foreign unknown URL + includeExternalUrls → still ExternalUrl card',
    r.length === 1 && r[0].isExternal === true);
}
{
  const evil = new URL('https://evil-host.example/proxy?url=x');
  const r = await buildRegistry().handle(ctx(DEFAULT), evil, {}, true);
  ok('/proxy path on a FOREIGN host is NOT rescued', r.length === 0);
}
{
  const nonWrapper = new URL(`${HOST}/manifest.json`);
  const r = await buildRegistry().handle(ctx(DEFAULT), nonWrapper, {}, true);
  ok('self-host NON-wrapper path is NOT rescued', r.length === 0);
}

console.log('── precedence: rescue fires before vidking fallback ──');
{
  const r = await buildRegistry().handle(ctx(DEFAULT), selfProxy(), { sourceId: 'futureSrc', vidking: { tmdbId: 27205 } }, true);
  ok('self-host wrapper + vidking meta → wrapper passthrough wins',
    r.length === 1 && r[0].meta.extractorLabel === 'Proxy' && r[0].url.href === selfProxy().href);
}

console.log('── ctx guards ──');
{
  const r = await buildRegistry().handle({}, selfProxy(), {}, true);
  ok('missing ctx.hostUrl → no crash, old behavior ([] here)', Array.isArray(r) && r.length === 0);
}
{
  const devCtx = { hostUrl: new URL('http://localhost:7000'), config: DEFAULT, id: 't141' };
  const devUrl = new URL('http://localhost:7000/proxy?url=https%3A%2F%2Fup%2Fa.m3u8');
  const r = await buildRegistry().handle(devCtx, devUrl, { sourceId: 'futureSrc' }, true);
  ok('hostUrl WITH PORT matches (dev localhost:7000)', r.length === 1 && r[0].format === Format.hls);
}

console.log(`\ntask141_unit: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
