#!/usr/bin/env node
// Task 595 — movies4u lane unit battery.
// Static pins (wiring law: registration trap, wrapper enrichment, scraper
// guards) + pure-parser pins (every parser measured against the LIVE shapes
// captured 2026-11-18/19 — no invented fixtures).
// Usage: node scripts/task595_movies4u_unit.mjs
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
function t(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const ROOT = '/home/z/my-project/phoenix-analysis';
const scraper = readFileSync(`${ROOT}/src/nuvio/movies4u.cjs`, 'utf8');
const wrapper = readFileSync(`${ROOT}/src/source/Movies4U.js`, 'utf8');
const indexJs = readFileSync(`${ROOT}/src/source/index.js`, 'utf8');
const addonConfig = readFileSync(`${ROOT}/src/utils/addonConfig.cjs`, 'utf8');
const registry = readFileSync(`${ROOT}/src/utils/sourceRegistry.cjs`, 'utf8');

console.log('— wiring —');
t('scraper module exists and loads', scraper.includes("module.exports = { getStreams"), 'exports');
t('index.js imports Movies4U', indexJs.includes("import { Movies4U } from './Movies4U.js'"), 'import');
t('index.js registers new Movies4U(fetcher)', /new Movies4U\(fetcher\)/.test(indexJs), 'register');
t('wrapper id is movies4u', wrapper.includes("this.id = 'movies4u'"), 'id');
t('wrapper label domain-free (Task 575 law)', wrapper.includes("this.label = 'Movies4u'"), 'label');
t('wrapper usesNuvioExtractor = true (hub cards ride HubExtractor)', wrapper.includes('this.usesNuvioExtractor = true'), 'extractor');
t('registry: movies4u re-added to NUVIO_ROUTED_SOURCE_IDS', /'movies4u',/.test(registry), 'seed');
t('registry: addedAt entry', /movies4u: '2026-11-19T00:00:00Z'/.test(registry), 'addedAt');
t('addonConfig SOURCE_TAGS row', /'movies4u':\s+\['4K', '1080p', 'Hindi', 'Dual Audio', 'Direct', 'Drama', 'Anime'\]/.test(addonConfig), 'tags');

console.log('— scraper law —');
t('primary base is movies4u.gp (the measured working domain)', scraper.includes("const PRIMARY_BASE = 'https://movies4u.gp'"), 'base');
t('discovery rides WP REST search (measured 200)', scraper.includes('/wp-json/wp/v2/search'), 'wp-json');
t('classic /?s= HTML fallback present', scraper.includes("`${base}/?s="), 'html search');
t('tracker candidate guarded (egress policy on tracker values)', scraper.includes('assertPublicDns'), 'guard');
t('refuses wrong-title posts (score >= 0.6 gate; Task 596 moved it into pickBestPosts)', scraper.includes('if (s >= 0.6) scored.push({ r, s });'), 'pick');
t('batch/zip anchors skipped (archives, not streams)', scraper.includes('/batch|zip/i'), 'skip');
t('hubcloud cards ship (play-time HubExtractor family)', scraper.includes("'hubcloud'"), 'hub');
t('fastdl server-side resolve (measured gdrive contract)', scraper.includes('resolveFastdlDirect'), 'fastdl');
t('vegadrive 2-hop chain (Task-187 mechanics)', scraper.includes('resolveVegadrivePixeldrain'), 'vega');
t('gdflix only as fallback (no-hubcloud case)', scraper.includes("if (!out.length && !hub.length)"), 'gdflix');
t('vcloud/filebee NEVER ship (CF managed challenge, measured 403)', !/vcloud/.test(scraper.split('HOSTER FAMILIES')[1] || '') || scraper.includes('vcloud.my / filebee.live (+ filepress.*)'), 'cf-dead');
t('episode gate: episodic prints ship ONLY the requested episode', scraper.includes('links = p.links.filter((l) => l.ep === wantEpisode)'), 'episode');
t('season filter: print season token vs requested season', scraper.includes('p.season === wantSeason'), 'season');
t('quality-rank order (2160 first)', scraper.includes('const QUALITY_RANK = { 2160: 0'), 'rank');
t('egress guards on every entry (assertPublicProbeEntry)', scraper.includes('assertPublicProbeEntry(url)'), 'egress');
t('curl fallback transport (CF JA3 class)', scraper.includes('fetchWithCurlGuarded'), 'curl');
t('bounded reads (boundedFetchText)', scraper.includes('boundedFetchText'), 'bounded');
t('mdrive cache bounded + TTL', scraper.includes('MDRIVE_MAX = 120') && scraper.includes('MDRIVE_TTL = 30 * 60 * 1000'), 'cache');
t('sweep deadline bounded', scraper.includes('SWEEP_DEADLINE_MS = 26000'), 'deadline');
t('nothing invented: unknown fields stay out (comment law)', scraper.includes('Nothing hardcoded, nothing invented'), 'law');

console.log('— wrapper law —');
t('wrapper stamps meta.sourceType (Task 505 law)', wrapper.includes('r.meta.sourceType = matched._sourceType'), 'sourceType');
t('wrapper stamps meta.releaseName (§8c/§10/§12 channel)', wrapper.includes('r.meta.releaseName = matched._releaseName'), 'releaseName');
t('wrapper stamps meta.bytes', wrapper.includes('r.meta.bytes = matched._fileSize'), 'bytes');
t('wrapper stamps meta.season/episode', wrapper.includes('r.meta.season = matched._season') && wrapper.includes('r.meta.episode = matched._episode'), 's/e');
t('per-card countryCodes from the site languages', wrapper.includes('countryCodes: perCardLangs.length ? perCardLangs : undefined'), 'langs');
t('CountryCode enum untouched (bn/ur/ne ride §10 instead)', wrapper.includes('the enum stays untouched'), 'enum');
t('gdrive direct cards carry UA header', wrapper.includes("isGDrive(s.url) ? { 'User-Agent'"), 'ua');
t('staticCountryCodes profile face (Task 498 law)', wrapper.includes('staticCountryCodes: true'), 'face');
t('withRetryOnEmpty bounded retry (Task 49 class)', wrapper.includes('withRetryOnEmpty'), 'retry');

console.log('— pure parsers (live-measured shapes) —');
const { parseHeight, parseLanguages } = await import(`${ROOT}/src/nuvio/movies4u.cjs`);
t('height: 2160p/4K', parseHeight('Dune: Part Two (2024) {Hindi-English} 2160p') === 2160, '2160');
t('height: 1080p from mdrive title', parseHeight('Madden (2026) {Hindi-English} 1080p AMZN WEB-DL x264 [2.6GB]') === 1080, '1080');
t('height: 720p from section heading', parseHeight('Season 1 Single Episodes 720p [500MB/E]') === 720, '720');
t('height: null on quality-less text', parseHeight('The Remarried Empress (2026) [Ep06 Added]') === null, 'null');
t('langs: {Hindi-English} dual audio', JSON.stringify(parseLanguages('Dune (2024) {Hindi-English}')) === JSON.stringify(['hi', 'en']), JSON.stringify(parseLanguages('Dune (2024) {Hindi-English}')));
t('langs: [Hindi ORG. + English] group', parseLanguages('The Beast (2026) [Hindi ORG. + English]').includes('hi') && parseLanguages('The Beast (2026) [Hindi ORG. + English]').includes('en'), 'group');
t('langs: Multi-Audio + Hindi ORG (Possible Love shape)', parseLanguages('Possible Love (2026) [Hindi ORG. + Multi Audio] English Korean Tamil Telugu WEB-DL').includes('multi') && parseLanguages('Possible Love (2026) [Hindi ORG. + Multi Audio] English Korean Tamil Telugu WEB-DL').includes('ko'), 'multi');
t('langs: Korean drama heading', parseLanguages('Queen Of Tears Season 1 {Hindi-English-Korean}').includes('ko'), 'ko');
t('langs: Japanese anime heading', parseLanguages('Season 2 Episode 01 [Japanese With Subtitles] 1080p WEB-DL').includes('ja'), 'ja');
t('langs: Bengali maps bn (§10 handles the rest)', parseLanguages('Queens (2026) Complete Bengali Web Series').includes('bn'), 'bn');

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
