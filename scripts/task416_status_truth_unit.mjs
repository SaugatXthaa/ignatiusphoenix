// Task 416 — status-vs-truth fixes, unit suite:
//   ① ASIAN probe pool: the 3 ids are exactly the ones delivery-proven on
//     prod asiantv through /debug/source this window (Squid Game S1E1/S3E1,
//     Business Proposal S1E1); the basketFor Asian branch routes 'Asian'-
//     tagged sources to it (structural fix: the general western basket
//     zeroed every sweep on an asian-only catalog and painted asiantv DOWN).
//   ② grace statusNote: the Task-174 grace branch now sets the visible
//     explainer field (statusNote "Basket came back empty — …") that the
//     /status page renders — 14 of 15 "up + 0 streams" rows re-measured
//     DELIVERING the same day; the dot was right, the silence was wrong.
//   ③ AsianTV declares the 'Asian' tag (instance tags are what basketFor
//     reads AND what /sources.json shows).
//   ④ status.html carries the distinct grace label branch.
//   ⑤ probeSource still honors the tmdb raw 'tmdb:<id>:<s>:<e>' shape the
//     ASIAN entries ride (fake-source behavioral, no network).
import { readFileSync } from 'node:fs';
import { probeSource } from '../src/utils/SourceMonitor.js';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
};

const MON = readFileSync(new URL('../src/utils/SourceMonitor.js', import.meta.url), 'utf8');
const ATVP = readFileSync(new URL('../src/source/AsianTV.js', import.meta.url), 'utf8');
const ST = readFileSync(new URL('../public/status.html', import.meta.url), 'utf8');

// ① Asian pool — measured ids only, all series-shaped tmdb raws
check('ASIAN_PROBES pool exists with the Task-416 record comment', /Task 416: ASIAN probes/.test(MON));
check('pool carries Squid Game S1E1 (delivery-proven 2026-10-31)', /raw: 'tmdb:93405:1:1', label: 'Squid Game S1E1'/.test(MON));
check('pool carries Squid Game S3E1 (delivery-proven 2026-10-31)', /raw: 'tmdb:93405:3:1', label: 'Squid Game S3E1'/.test(MON));
check('pool carries Business Proposal S1E1 (delivery-proven 2026-10-31)', /raw: 'tmdb:154825:1:1', label: 'Business Proposal S1E1'/.test(MON));
check('Alchemy/Vincenzo NOT pinned (measured honest-zero — Task-174 doctrine)', !/tmdb:135157|tmdb:117376/.test(MON));
check('basketFor routes Asian-tagged sources to the asian pool', /if \(tags\.includes\('Asian'\)\) \{\s*return \[\.\.\.pick\(ASIAN_PROBES, 3, sweepN\)\];/.test(MON));
check('asian branch sits beside the anime-only branch (before the general basket)', MON.indexOf("tags.includes('Asian')") > -1 && MON.indexOf("tags.includes('Asian')") < MON.indexOf('const basket = ['));
check('every ASIAN entry is type series with a tmdb handle', (MON.match(/\{ raw: 'tmdb:\d+:\d+:\d+', label: '[^']+', type: 'series', tmdb: \d+ \},?\n/g) || []).length >= 3);

// ② grace statusNote — the visible explainer
check('grace branch sets statusNote (Basket came back empty — …)', /rec\.statusNote = prevEvidence\.streams > 0\s*\n\s*\? `Basket came back empty — the previous full check delivered \$\{prevEvidence\.streams\} streams; re-checking next sweep`\s*\n\s*: 'Basket came back empty — re-checking next sweep';/.test(MON));
check('success branch still clears the note', /rec\.status = 'up';\s*\n\s*rec\.upStreak\+\+;[\s\S]{0,400}?rec\.statusNote = null;/.test(MON));
check('down branch still clears the note', /rec\.statusNote = null;\s*\n\s*rec\.downStreak\+\+; rec\.upStreak = 0;/.test(MON));

// ③ AsianTV tag — instance-declared (what basketFor + /sources.json read)
check("AsianTV declares the 'Asian' tag first", /this\.tags = \['Asian', 'HLS', '1080p', 'Direct', 'Series', 'Subtitles'\];/.test(ATVP));

// ④ status.html — distinct grace label on the existing note em
check('status.html renders the grace note as "basket empty · re-checking"', /"basket empty · re-checking"/.test(ST));
check('status.html keeps the probeZero + forced-cap labels', ST.includes('probe empty · real ok') && ST.includes('quick-check note'));

// ⑤ behavioral: probeSource honors the tmdb series raw shape (no network);
// the exported verdict is a BOOLEAN (the tested row's success flag).
{
  let seen = null;
  const cards = [{ url: 'https://cdn.example/s1.m3u8', name: 'card' }];
  const fakeSource = {
    id: 'fake-asian', label: 'Fake Asian',
    tags: ['Asian'],
    async handleInternal(_ctx, type, parsedId) {
      seen = { type, ...parsedId };
      return cards;
    },
  };
  const ok = await probeSource(fakeSource, { raw: 'tmdb:93405:1:1', label: 'Squid Game S1E1', type: 'series', tmdb: 93405 }, { timeoutMs: 5000 });
  check('probeSource passes type=series + season 1 + episode 1 from the asian raw', seen && seen.type === 'series' && seen.id === 93405 && seen.season === 1 && seen.episode === 1, JSON.stringify(seen));
  check('probeSource verdict true on a 1-card delivery', ok === true);
  const collide = await probeSource(fakeSource, { raw: 'tmdb:93405:3:1', label: 'Squid Game S3E1', type: 'series', tmdb: 93405 }, { timeoutMs: 5000 });
  check('r24 static-content gate: same result set under a different title fails', collide === false);
  const emptyFake = { id: 'fake-asian-empty', label: 'Fake Empty', tags: ['Asian'], async handleInternal() { return []; } };
  const zero = await probeSource(emptyFake, { raw: 'tmdb:154825:1:1', label: 'Business Proposal S1E1', type: 'series', tmdb: 154825 }, { timeoutMs: 5000 });
  check('probeSource verdict false on a zero-card probe', zero === false);
}

console.log(`\n═══ task416 status-truth unit: ${pass} pass / ${fail} fail ══`);
process.exit(fail ? 1 : 0);
