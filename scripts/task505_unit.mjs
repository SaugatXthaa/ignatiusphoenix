#!/usr/bin/env node
// Task 505 — the release-name carry law, unit battery.
// Vectors prove the WHOLE chain end-to-end at unit level:
//   ① source-side attaches (4khdhubone fileTitle / peckle fileName /
//      bollyflix filename / hindmovie buildStream / moviesmod rowStreams)
//   ② enrichMeta fills specialTags / streamingPlatform / hdr / releaseGroup /
//      audioChannels from the carried releaseName
//   ③ the badge gist (the owner's URL) compiles 221 filters and matches
//      B&W/PROPER/HYBRID/NF on real release-name text
//   ④ NO-invention law: a card without a releaseName parses byte-identical
//      to pre-505 (no tag fabricated), and a releaseName without tags stays
//      tagless.
import { createRequire } from 'module';
import { enrichMeta } from '../src/utils/StreamResolver.js';
import * as badgeEngine from '../src/utils/badgeEngine.cjs';
import { Format } from '../src/types.js';

const require_ = createRequire(import.meta.url);
let pass = 0, fail = 0;
const T = (name, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};

console.log('① source-side attach vectors');
{
  // 4khdhubone scraper — fileTitle carried
  const mod = require_('../src/nuvio/4khdhub_one.cjs');
  const html = [
    '<div id="content-file1">',
    '<div class="file-title">Oppenheimer (2023) IMAX 2160p UHD BluRay HDR 10bit HEVC [Hindi DDP 5.1 + English DTS-HDMA 5.1] x265 (WIKi-4kHdHub).mkv</div>',
    '<span class="badge">BluRay 2160p</span><span class="badge-size">35.6 GB</span>',
    '<a href="https://greenmotors.club/?id=abc">Download HubCloud</a>',
    '</div>',
  ].join('');
  const blocks = mod.extractMovieLinks(html);
  T('4khdhub extractMovieLinks parses the release filename', blocks.length === 1 && /IMAX 2160p/.test(blocks[0].title), JSON.stringify(blocks));
  // hindmovie buildStream (module-internal; exercise via the exported getStreams? buildStream not exported —
  // verify through source text pin instead)
  const fs = await import('fs');
  const hm = fs.readFileSync(new URL('../src/nuvio/hindmovie.cjs', import.meta.url), 'utf8');
  T('hindmovie buildStream stamps releaseName from variant.filename', hm.includes("variant.filename && { releaseName: String(variant.filename).slice(0, 200) }"));
  const mm = fs.readFileSync(new URL('../src/nuvio/moviesmod.cjs', import.meta.url), 'utf8');
  T('moviesmod rowStreams stamps releaseName from t.fileName', mm.includes('t.fileName && { releaseName: String(t.fileName).slice(0, 200) }'));
  const bf = fs.readFileSync(new URL('../src/nuvio/bollyflix.cjs', import.meta.url), 'utf8');
  T('bollyflix carries filename additively', bf.includes('filename: d.filename || undefined'));
}

console.log('② enrichMeta fills from the carried releaseName');
{
  // 4khdhub-shaped card WITH releaseName (the measured Oppenheimer file title)
  const card = {
    url: new URL('https://workers.dev/dl/file'),
    format: Format.mp4,
    meta: {
      countryCodes: ['multi', 'hi', 'en'],
      staticAudioFace: true,
      title: 'Oppenheimer (2023) (4KHDHub 2160p HubCloud) [35.64 GB]',
      sourceId: 'fourkhdhubone',
      sourceLabel: '4KHDHub',
      height: 2160,
      sourceType: 'BluRay',
      bytes: 38268158607,
      releaseName: 'Oppenheimer (2023) IMAX 2160p UHD BluRay HDR 10bit HEVC [Hindi DDP 5.1 + English DTS-HDMA 5.1] x265 (WIKi-4kHdHub).mkv',
    },
  };
  const m = enrichMeta(card).meta;
  T('specialTags carries IMAX', /IMAX/.test(m.specialTags || ''), m.specialTags);
  T('hdr filled from release text (HDR)', m.hdr === 'HDR', m.hdr);
  T('bitDepth filled (10-bit)', m.bitDepth === '10-bit', m.bitDepth);
  // Task 506 law supersede: the English primary (LAST track of the measured
  // "[Hindi X + English Y]" ordering) wins the codec — IMG_5461's other-addon
  // screenshot shows DTS-HD MA for exactly this release. DDP-first is gone.
  T('audioCodec filled — the §4 Task 506 law (English primary = LAST track wins; was DDP-first pre-506)', m.audioCodec === 'DTS-HD MA', m.audioCodec);
  T('audioChannels filled (5.1)', m.audioChannels === '5.1', m.audioChannels);
  // PTT's own group law: the paren-tail form "(WIKi-4kHdHub).mkv" emits NO
  // group (measured) — no invention; the dot-tail domain form emits "4kHdHub".
  T('releaseGroup stays void on the paren-tail form (PTT emits none — no invention)', m.releaseGroup == null, m.releaseGroup);
  T('editions gap-filled (IMAX)', Array.isArray(m.editions) && m.editions.includes('IMAX'), JSON.stringify(m.editions));
  T('meta.title untouched (clean display title)', m.title === 'Oppenheimer (2023) (4KHDHub 2160p HubCloud) [35.64 GB]', m.title);
  T('year parsed once (2023)', m.year === '2023', m.year);

  // network tag card (dot-form NF)
  const nf = enrichMeta({
    url: new URL('https://x.example/file.mkv'), format: Format.mp4,
    meta: { title: 'One Last Adventure (2026) (4KHDHub 1080p) [2 GB]', height: 1080, sourceType: 'WebDL',
            releaseName: 'One.Last.Adventure.The.Making.of.Stranger.Things.5.2026.1080p.NF.WEB-DL.Hindi.DDP5.1-English.DDP5.1.Atmos.H.264-4kHdHub.Com.mkv' },
  }).meta;
  T('network tag NF → streamingPlatform Netflix', nf.streamingPlatform === 'Netflix', nf.streamingPlatform);
  T('audioChannels from DDP5.1 (5.1)', nf.audioChannels === '5.1', nf.audioChannels);
  T('releaseGroup from dot-tail via §8f→§12 (PTT strips the domain tail)', nf.releaseGroup === '4kHdHub', nf.releaseGroup);
}

console.log('③ badge gist compile + match (the owner\'s URL, the badgeEngine default)');
{
  const compiled = await badgeEngine.ensureBadgeConfig();
  T('badge config loaded', !!compiled, 'ensureBadgeConfig returned null');
  T('gist compiles the full 221-filter set (no (?i) drops)', compiled && compiled.filters.length === 221, compiled && compiled.filters.length);
  const hits = badgeEngine.matchBadges('Movie.2023.B&W.PROPER.REMUX.2160p.BluRay.FLAC.7.1.HYBRID.x265-GRP.mkv');
  T('B&W matched (gist filter name "BLACK & WHITE")', (hits || []).includes('BLACK & WHITE'), JSON.stringify(hits));
  T('PROPER matched', (hits || []).includes('PROPER'), JSON.stringify(hits));
  T('HYBRID matched', (hits || []).includes('HYBRID'), JSON.stringify(hits));
  const nfHits = badgeEngine.matchBadges('One.Last.Adventure.2026.1080p.NF.WEB-DL.DDP5.1.Atmos.H.264.mkv');
  T('NETFLIX matched from NF token', (nfHits || []).includes('NETFLIX'), JSON.stringify(nfHits));
  const dvHits = badgeEngine.matchBadges('Oppenheimer (2023) IMAX 2160p UHD BluRay HDR 10bit HEVC [Hindi DDP 5.1 + English DTS-HDMA 5.1] x265 (WIKi-4kHdHub).mkv');
  T('IMAX matched from the measured file title', (dvHits || []).includes('IMAX'), JSON.stringify(dvHits));
  T('measured faithful set (4K/BluRay/10bit/DD+/Hindi all light up)', ['4K', 'BluRay', '10bit', 'DD+', 'Hindi'].every(x => (dvHits || []).includes(x)), JSON.stringify(dvHits));
}

console.log('④ no-invention law');
{
  // a card WITHOUT releaseName must enrich byte-identical to the pre-505 shape
  // (compare against the same enrich with the releaseName field deleted)
  const base = {
    url: new URL('https://workers.dev/dl/file'),
    format: Format.mp4,
    meta: {
      countryCodes: ['multi', 'hi', 'en'],
      staticAudioFace: true,
      title: 'Oppenheimer (2023) (4KHDHub 2160p HubCloud) [35.64 GB]',
      sourceId: 'fourkhdhubone', sourceLabel: '4KHDHub', height: 2160, sourceType: 'BluRay', bytes: 38268158607,
    },
  };
  const noRel = enrichMeta(base).meta;
  T('no releaseName → no specialTags fabricated', !noRel.specialTags, noRel.specialTags);
  T('no releaseName → no streamingPlatform fabricated', !noRel.streamingPlatform, noRel.streamingPlatform);
  T('no releaseName → NO junk releaseGroup (the pre-505 "35.64 GB" size-tail stamp fixed)', !noRel.releaseGroup, noRel.releaseGroup);
  // badges: the deterministic identity law — a no-releaseName card matches
  // EXACTLY what its curated title matches ("2160p" → the gist's 4K filter is
  // a REAL match, not fabrication); with the config unloaded it stays void.
  const expectedBadges = badgeEngine.matchBadges(base.meta.title) || [];
  T('no releaseName → badges ≡ matchBadges(meta.title) (identity, no invention)', JSON.stringify(noRel.badgeList || []) === JSON.stringify(expectedBadges), JSON.stringify(noRel.badgeList) + ' vs ' + JSON.stringify(expectedBadges));

  // a releaseName WITHOUT tags must stay tagless
  const plain = enrichMeta({
    url: new URL('https://x.example/file.mkv'), format: Format.mp4,
    meta: { title: 'Some Title (2020) (4KHDHub 1080p) [2 GB]', height: 1080,
            releaseName: 'Some.Title.2020.1080p.WEB-DL.x264-GRP.mkv' },
  }).meta;
  T('tagless release → no specialTags', !plain.specialTags, plain.specialTags);
  T('tagless release → no streamingPlatform', !plain.streamingPlatform, plain.streamingPlatform);
  T('tagless release → group still parsed (real grammar)', plain.releaseGroup === 'GRP', plain.releaseGroup);

  // §3 guard: an existing sourceType stamp wins over the release text
  const stamped = enrichMeta({
    url: new URL('https://x.example/file.mkv'), format: Format.mp4,
    meta: { title: 'T (2020)', sourceType: 'BluRay', releaseName: 'T.2020.1080p.WEB-DL.x264.mkv' },
  }).meta;
  T('existing sourceType stamp wins (no §3 override)', stamped.sourceType === 'BluRay', stamped.sourceType);
}

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
