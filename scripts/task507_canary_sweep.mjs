#!/usr/bin/env node
// Task 507 — Phase 2: THE CANARY BATTERY SWEEP. Every release form collected
// from production (task507_collect_forms.mjs) runs through the same layers the
// Task-506 canaries ran:
//   A1 channels: text carries a channel token → meta.audioChannels non-void
//      and equals a token present in the text (no fabrication);
//   A2 codec:    text carries a codec token → meta.audioCodec non-void and
//      its family appears in the text;
//   A3 english-primary: multi-track '+' forms — codec family must equal the
//      last-mention family (Task-506 law) with the TrueHD/Atmos exception;
//   B badges:    gist engine matchBadges on title+releaseName (report);
//   C face:      the DEPLOYED nativeCardBuilders render via live
//      /api/formatter-preview — face non-empty, report the 📌 segment.
import { enrichMeta } from '../src/utils/StreamResolver.js';
import * as badgeEngine from '../src/utils/badgeEngine.cjs';
import { Format } from '../src/types.js';
import fs from 'fs';

const PROD = 'https://ignatiusphoenix-7u20.onrender.com';

// lookbehind allows '.' — real release grammar puts channels after dots ('HDR.7.1.mkv');
// digits still excluded so '2021.1080p' can never read '1.1'
const CHANNEL_RE = /(?:^|[^0-9])(7\.1|6\.1|5\.1|5\.0|4\.1|4\.0|3\.1|3\.0|2\.1|2\.0|1\.1|1\.0)(?=$|[^0-9])/g;
// codec families, most-specific first (family key → regex)
const CODEC_FAMILIES = [
  ['TrueHD',   /true[-.\s]?hd/i],
  ['DDP',      /ddp(?:a)?(?=[.\s\d]|$)/i],
  ['DD+',      /dd\+/i],
  ['E-AC-3',   /e-?ac-?3(?=[.\s\d]|$)/i],
  ['DTS-HD MA', /dts[-.\s]?hd[-.\s]?(?:ma|master)/i],
  ['DTS-ES',   /dts[-.\s]?es/i],
  ['DTS-X',    /dts[-.\s]?x/i],
  ['Atmos',    /atmos/i],
  // hyphen allowed in the boundary lookahead — real forms carry 'AAC-RARBG',
  // 'FLAC-GRP' etc. (the sweep's first pass false-flagged AAC-RARBG as fabricated)
  ['FLAC',     /flac(?=[.\s\-]|$)/i],
  ['PCM',      /l?pcm(?=[.\s\-\d]|$)/i],
  ['Opus',     /opus(?=[.\s\-]|$)/i],
  ['AAC',      /aac(?:\d|(?=[.\s\-]|$))/i],
  ['AC3',      /(?<![a-z])ac-?3(?=[.\s\-\d]|$)/i],
  ['DD',       /\bdd(?=[.\s\d]|$)/i],
  ['DTS',      /\bdts\b/i],
  ['MP3',      /mp3/i],
];
// faces render these normalized labels for the codec families (nativeCardBuilders map)
const FACE_LABELS = {
  TrueHD: 'TrueHD', DDP: 'DD+', 'DD+': 'DD+', 'E-AC-3': 'DD+', 'DTS-HD MA': 'DTS',
  'DTS-ES': 'DTS', 'DTS-X': 'DTS', Atmos: 'Atmos', FLAC: 'FLAC', PCM: 'PCM',
  Opus: 'Opus', AAC: 'AAC', AC3: 'AC3', DD: 'DD', DTS: 'DTS', MP3: 'MP3',
};
// a family is satisfied by an equivalent face label (E-AC-3 family ≡ DD+ face)
const FACE_EQUIV = { 'DD+': ['DD+'], 'E-AC-3': ['DD+'], DDP: ['DD+'], DD: ['DD'],
  'DTS-HD MA': ['DTS'], 'DTS-ES': ['DTS'], 'DTS-X': ['DTS'], DTS: ['DTS'], TrueHD: ['TrueHD'] };

function channelTokens(text) {
  const s = new Set();
  for (const m of text.matchAll(CHANNEL_RE)) s.add(m[1]);
  return [...s];
}
function codecMentions(text) {
  const out = [];
  for (const [fam, re] of CODEC_FAMILIES) {
    for (const m of text.matchAll(new RegExp(re.source, 'gi'))) out.push({ fam, pos: m.index });
  }
  return out.sort((a, b) => a.pos - b.pos);
}

await badgeEngine.ensureBadgeConfig();

const files = fs.existsSync('/tmp/task507_forms2.json')
  ? ['/tmp/task507_forms.json', '/tmp/task507_forms2.json']
  : ['/tmp/task507_forms.json'];
const raw = files.flatMap((f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []));

// unique releaseName per source; keep a neutral clean title per title-id
const forms = [];
const seen = new Set();
for (const r of raw) {
  for (const c of (r.cards || [])) {
    const m = c.meta || {};
    const rn = (m.releaseName || c.releaseName || '').trim();
    if (!rn) continue;
    const key = r.source + '|' + rn;
    if (seen.has(key)) continue;
    seen.add(key);
    forms.push({ source: r.source, titleId: r.tid, title: r.label, releaseName: rn });
  }
}
console.log(`forms to sweep: ${forms.length} (from ${new Set(forms.map((f) => f.source)).size} sources)`);

// ---- local layers: enrichMeta + badge engine (canary laws A1/A2/A3/B) ----
const results = [];
for (const f of forms) {
  const text = `${f.title} ${f.releaseName}`; // neutral clean title + verbatim release
  const m = enrichMeta({ url: new URL('https://x.example/f.mkv'), format: Format.mp4,
    meta: { title: f.title, releaseName: f.releaseName } }).meta;
  const textCh = channelTokens(text);
  const mentions = codecMentions(text);
  const textFams = [...new Set(mentions.map((x) => x.fam))];

  const gaps = [];
  const notes = [];
  // A1 — the §8a anchor law: channels require an adjacent codec token (or an
  // explicit ch/CHANNEL word). A bare '5.1' with NO codec family in the text
  // is a DESIGNED void (no-invention — a bare rule would fabricate channels
  // from '[2.2GB]'-class size tokens). Only assert when the text carries a
  // codec anchor, exactly like the Task-506 canaries did.
  if (textCh.length && !textFams.length && !/\d\s*(?:ch|channels?)\b/i.test(text))
    notes.push(`bare-channel ${textCh.join('/')} — designed §8a void (no codec anchor); gist Channels badge fires (gist patterns are bare: [^0-9]5[. ][01](?![0-9]))`);
  if (textFams.length && !m.audioChannels && textCh.length)
    gaps.push(`A1: channels void (text has codec ${textFams.join('/')} + channels ${textCh.join('/')})`);
  else if (m.audioChannels && textCh.length && !textCh.includes(m.audioChannels))
    gaps.push(`A1: channels ${m.audioChannels} not in text tokens [${textCh.join('/')}] (fabricated?)`);
  // A2
  if (textFams.length && !m.audioCodec) gaps.push(`A2: codec void (text has ${textFams.join('/')})`);
  else if (m.audioCodec) {
    const fam = textFams.find((x) => x === m.audioCodec) || textFams.find((x) => FACE_LABELS[x] === FACE_LABELS[m.audioCodec]);
    if (!fam) gaps.push(`A2: codec ${m.audioCodec} family not in text families [${textFams.join('/')}] (fabricated?)`);
  }
  // A3 english-primary — only multi-track '+' forms with an English track
  if (/\+\s*English|English[^+]*\+/i.test(f.releaseName) && mentions.length >= 2 && m.audioCodec) {
    const last = mentions[mentions.length - 1];
    let expected = last.fam;
    // standing exception: a TrueHD anywhere outranks a later Atmos
    const truehd = mentions.find((x) => x.fam === 'TrueHD');
    const atmos = mentions.reverse().find((x) => x.fam === 'Atmos');
    if (truehd && atmos && atmos.pos > truehd.pos) expected = 'TrueHD';
    if (FACE_LABELS[expected] !== FACE_LABELS[m.audioCodec])
      gaps.push(`A3: primary ${m.audioCodec} vs last-mention ${expected} (multi-track form)`);
  }
  // B badges
  const badges = badgeEngine.matchBadges(text.slice(0, 600)) || [];
  // keep the FULL enriched meta — the face layer must render the enriched card
  // (the deployed products layer receives enrichMeta output in real flow)
  const { title: _t, ...enriched } = m;
  results.push({ ...f, audioChannels: m.audioChannels ?? null, audioCodec: m.audioCodec ?? null,
    specialTags: m.specialTags ?? null, streamingPlatform: m.streamingPlatform ?? null,
    hdr: m.hdr ?? null, badges, gaps, notes, textCh, textFams, enriched });
}

// ---- deployed face layer (C) — batched POSTs ----
const faces = {};
// the endpoint caps samples.slice(0, 8) per request (src/index.js:8316) — batch 7
for (let i = 0; i < results.length; i += 7) {
  const batch = results.slice(i, i + 7).map((r) => ({
    label: `${r.source}|${r.releaseName.slice(0, 40)}`,
    meta: { ...r.enriched, title: r.title, releaseName: r.releaseName },
    stream: { name: '🐦‍🔥 Sweep', title: r.title },
    url: 'https://card.example/stream',
  }));
  try {
    const res = await fetch(`${PROD}/api/formatter-preview`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '', description: '', samples: batch }),
      signal: AbortSignal.timeout(60000),
    });
    const j = await res.json();
    for (const s of (j.samples || [])) faces[s.label] = s.description ?? '';
  } catch (e) {
    console.log('face batch error:', e?.message || e);
  }
}

// ---- report ----
let missA = 0;
const perSource = {};
for (const r of results) {
  const face = faces[`${r.source}|${r.releaseName.slice(0, 40)}`] ?? null;
  r.face = face;
  const row = perSource[r.source] ||= { forms: 0, gaps: [], faceOk: 0 };
  row.forms++;
  if (r.gaps.length) missA++;
  if (face && face.length > 20) row.faceOk++;
  const src = r.source;
  const status = r.gaps.length ? '✗' : '✓';
  const faceLines = face ? face.split('\n').filter(Boolean) : [];
  const pin = faceLines.length ? (faceLines.find((l) => l.includes('📌')) || faceLines[1] || faceLines[0]).trim() : '(no face)';
  console.log(`${status} [${r.source}] ${r.releaseName.slice(0, 96)}`);
  console.log(`   ch=${r.audioChannels ?? 'void'} codec=${r.audioCodec ?? 'void'} hdr=${r.hdr ?? '-'} sp=${r.specialTags ? r.specialTags.length : 0} badges=${r.badges.length ? r.badges.join(',') : '-'} face=${pin.slice(0, 80) || '(empty)'}`);
  for (const g of r.gaps) console.log('   GAP: ' + g);
  for (const n of (r.notes || [])) console.log('   NOTE: ' + n);
}
console.log(`\n==== SWEEP SUMMARY ====`);
for (const [src, row] of Object.entries(perSource))
  console.log(`${src}: ${row.forms} forms, gapForms=${row.gaps.length}, faceOk=${row.faceOk}/${row.forms}`);
console.log(`total forms ${results.length}, with gaps ${missA}`);
fs.writeFileSync('/tmp/task507_sweep_results.json', JSON.stringify(results, null, 1));
console.log('saved /tmp/task507_sweep_results.json');
